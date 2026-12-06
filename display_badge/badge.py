"""Display-badge slot scheduler, solver and delivery verifier.

Model
-----
* Grid H x W, T frames (T <= 8), each frame dwells `dwell` ticks; one tick is
  10 ms. Boundary k (entering frame k, k in 1..T-1) sits at k*dwell*10 ms;
  boundary T is the wrap-back-to-frame-0 boundary at T*dwell*10 ms.
* S slots (1..3), zero-based slot numbers. Each cell is bound to one slot;
  a slot's gray is constant within a segment (one frame dwell).
* Writable RGBs are grayscale triples drawn from a fixed table (<= 6 entries).
  Per channel absolute tolerance `tol` against each target pixel.
* At each boundary at most `write_port` slots may be rewritten. The initial
  load (frame 0 values) costs no writes; wrap boundary counts like any other.
* Objective: minimum total slot rewrites over the full cycle.

Optional old GIF
----------------
Same size, full-canvas, opaque, single frame, one global color table whose
entries are the slot RGBs (equal RGBs stay distinct entries -> distinct slot
numbers). Locked cells must keep their exact index; an index outside the slot
range or any malformed old GIF aborts delivery.
"""
from __future__ import annotations

import itertools
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gifio import read_gif, write_static_gif  # noqa: E402


class DeliveryError(Exception):
    """Raised when delivery must be aborted (no solution / illegal input)."""


# --------------------------------------------------------------------------
# Core model
# --------------------------------------------------------------------------
def acceptable_grays(target: int, rgb_table: list[tuple[int, int, int]],
                     tol: int) -> set[int]:
    """Indices into rgb_table whose RGB is within per-channel tolerance."""
    out = set()
    for i, (r, g, b) in enumerate(rgb_table):
        if abs(r - target) <= tol and abs(g - target) <= tol \
                and abs(b - target) <= tol:
            out.add(i)
    return out


def frame_acceptance(targets: list[list[list[int]]],
                     rgb_table: list[tuple[int, int, int]], tol: int
                     ) -> list[list[list[set[int]]]]:
    """accept[f][r][c] = writable-RGB indices acceptable for that cell/frame."""
    return [[[acceptable_grays(v, rgb_table, tol) for v in row]
             for row in frame] for frame in targets]


def solve(targets: list[list[list[int]]],
          rgb_table: list[tuple[int, int, int]],
          n_slots: int, write_port: int, tol: int,
          fixed_assignment: list[list[int]] | None = None,
          fixed_init: list[int] | None = None) -> dict:
    """Find the minimum-total-write slot schedule (exact, exhaustive).

    Two reductions keep this fast even at the maximum stated size:
      * Cells with the identical across-frame acceptance signature are an
        indivisible binding unit (they can always share a slot); we assign one
        slot per unit instead of per cell. A fixed/pinned assignment is used
        verbatim.
      * For a fixed assignment, each slot's per-frame allowable RGB set is the
        intersection of its bound cells' sets. Slot-gray sequences are then
        chosen with a frame-by-frame dynamic program that enforces the write
        port on every boundary and counts the closing wrap boundary.
    Raises DeliveryError when no feasible schedule exists.
    """
    t = len(targets)
    h = len(targets[0])
    w = len(targets[0][0])
    k = len(rgb_table)
    accept = frame_acceptance(targets, rgb_table, tol)

    def signature(r: int, c: int) -> tuple:
        return tuple(tuple(sorted(accept[f][r][c])) for f in range(t))

    # ---- build the list of assignment layouts to consider --------------
    if fixed_assignment is not None:
        layouts = [[fixed_assignment[r][c] for c in range(w)]
                   for r in range(h)]
        layout_iter = [layouts]
    else:
        # Group equivalent columns/cells by signature. Rows that share a
        # signature are bound together; enumerate one slot per distinct unit.
        units: list[list[tuple[int, int]]] = []
        sig_of: dict[tuple[int, int], int] = {}
        for r in range(h):
            for c in range(w):
                sig = signature(r, c)
                for ui, unit in enumerate(units):
                    if signature(*unit[0]) == sig:
                        unit.append((r, c))
                        sig_of[(r, c)] = ui
                        break
                else:
                    units.append([(r, c)])
                    sig_of[(r, c)] = len(units) - 1
        n_units = len(units)
        layout_iter = []
        for unit_slots in itertools.product(range(n_slots),
                                            repeat=n_units):
            grid = [[0] * w for _ in range(h)]
            for ui, cells in enumerate(units):
                for r, c in cells:
                    grid[r][c] = unit_slots[ui]
            layout_iter.append(grid)

    best = None
    for grid in layout_iter:
        assignment = [row[:] for row in grid]
        # Per-frame allowable RGB index set per slot (intersection of cells).
        allowed: list[list[set[int]]] = [
            [set(range(k)) for _ in range(n_slots)] for _ in range(t)]
        feasible = True
        for r in range(h):
            for c in range(w):
                s = assignment[r][c]
                for f in range(t):
                    allowed[f][s] &= accept[f][r][c]
        for f in range(t):
            for s in range(n_slots):
                if not allowed[f][s]:
                    feasible = False
        if not feasible:
            continue
        used_slots = {assignment[r][c] for r in range(h) for c in range(w)}

        # ---- DP over frame states -------------------------------------
        # State = tuple of slot rgb indices for one frame. Start states are
        # the frame-0 combinations (optionally pinned by fixed_init). Every
        # transition is one boundary and must obey the write port. The closing
        # wrap boundary (frame T-1 -> frame 0) is checked and counted too.
        def states_for_frame(f: int) -> list[tuple[int, ...]]:
            domains = [sorted(allowed[f][s]) if s in used_slots else [0]
                       for s in range(n_slots)]
            return list(itertools.product(*domains))

        start_states = states_for_frame(0)
        if fixed_init is not None:
            start_states = [st for st in start_states
                            if all(st[s] == fixed_init[s]
                                   for s in used_slots)]

        # history[start] = list of layers, one per frame;
        # layer f maps state -> (best cost reaching it, predecessor state).
        history: dict[tuple, list[dict]] = {}
        for start in start_states:
            history[start] = [{start: (0, None)}]
        for f in range(1, t):
            candidates = states_for_frame(f)
            for start in start_states:
                prev_layer = history[start][f - 1]
                layer: dict[tuple, tuple] = {}
                for cur in candidates:
                    best_prev = None
                    for prev, (pcost, _p) in prev_layer.items():
                        nwrite = sum(1 for s in range(n_slots)
                                     if cur[s] != prev[s])
                        if nwrite > write_port:
                            continue
                        cand = pcost + nwrite
                        if best_prev is None or cand < best_prev[0]:
                            best_prev = (cand, prev)
                    if best_prev is not None:
                        layer[cur] = best_prev
                history[start].append(layer)

        for start in start_states:
            last_layer = history[start][t - 1]
            for end, (mid_cost, _p) in last_layer.items():
                nwrite = sum(1 for s in range(n_slots)
                             if end[s] != start[s])
                if nwrite > write_port:
                    continue
                total = mid_cost + nwrite
                if best is not None and total >= best["cost"]:
                    continue
                # Reconstruct frame states by walking predecessors.
                path = [None] * t
                path[t - 1] = end
                cur = end
                for f in range(t - 1, 0, -1):
                    cur = history[start][f][cur][1]
                    path[f - 1] = cur
                assert path[0] == start
                writes = []
                per_boundary = []
                for f in range(1, t + 1):
                    prev_f, cur_f = (f - 1) % t, f % t
                    changed = [(s, path[cur_f][s])
                               for s in range(n_slots)
                               if path[cur_f][s] != path[prev_f][s]]
                    per_boundary.append(len(changed))
                    for s, g in changed:
                        writes.append((f, s, g))
                best = {
                    "cost": total,
                    "assignment": assignment,
                    "slot_rgb_index": [[path[f][s] for f in range(t)]
                                       for s in range(n_slots)],
                    "writes": writes,
                    "per_boundary_count": per_boundary,
                }
    if best is None:
        raise DeliveryError("no feasible slot schedule")
    return best


# --------------------------------------------------------------------------
# Old GIF handling
# --------------------------------------------------------------------------
def load_old_gif(path: str, w: int, h: int, n_slots: int) -> dict:
    """Validate the optional old GIF and extract index map + initial RGBs."""
    g = read_gif(path)
    if g["w"] != w or g["h"] != h:
        raise DeliveryError(f"old GIF size {g['w']}x{g['h']} != {w}x{h}")
    if not g["palette"]:
        raise DeliveryError("old GIF has no global color table")
    if len(g["frames"]) != 1:
        raise DeliveryError("old GIF must be a single full-frame image")
    frame = g["frames"][0]
    if frame["transparent"] is not None \
            or frame["left"] != 0 or frame["top"] != 0 \
            or frame["w"] != w or frame["h"] != h:
        raise DeliveryError("old GIF must be full-canvas and opaque")
    indices = frame["indices"]
    if any(i < 0 or i >= n_slots for i in indices):
        raise DeliveryError("locked index outside slot range")
    if len(g["palette"]) < n_slots:
        raise DeliveryError("global table has fewer entries than slots; "
                            "equal RGBs must not be merged")
    init_rgb = [g["palette"][s] for s in range(n_slots)]
    return {
        "indices": [indices[r * w:(r + 1) * w] for r in range(h)],
        "init_rgb": init_rgb,
        "palette": list(g["palette"][:n_slots]),
    }


def check_locks(old: dict, base_indices: list[list[int]],
                locked: list[tuple[int, int]]) -> None:
    for r, c in locked:
        if old["indices"][r][c] != base_indices[r][c]:
            raise DeliveryError(
                f"lock mismatch at cell ({r},{c}): old index "
                f"{old['indices'][r][c]} != delivered {base_indices[r][c]}")


# --------------------------------------------------------------------------
# Rendering / full verification of a finished schedule
# --------------------------------------------------------------------------
def render_frames(solution: dict, h: int, w: int, t: int,
                  rgb_table: list[tuple[int, int, int]]
                  ) -> list[list[list[tuple[int, int, int]]]]:
    assignment = solution["assignment"]
    seq = solution["slot_rgb_index"]
    frames = []
    for f in range(t):
        row = []
        for r in range(h):
            row.append([rgb_table[seq[assignment[r][c]][f]] for c in range(w)])
        frames.append(row)
    return frames


def verify_against_targets(solution: dict,
                           targets: list[list[list[int]]],
                           rgb_table: list[tuple[int, int, int]],
                           tol: int, write_port: int, dwell: int) -> None:
    t = len(targets)
    h, w = len(targets[0]), len(targets[0][0])
    # 1. per-pixel per-channel tolerance on every frame
    rendered = render_frames(solution, h, w, t, rgb_table)
    for f in range(t):
        for r in range(h):
            for c in range(w):
                px = rendered[f][r][c]
                tgt = targets[f][r][c]
                if any(abs(ch - tgt) > tol for ch in px):
                    raise DeliveryError(
                        f"tolerance breach frame {f} cell ({r},{c})")
    # 2. write port on every boundary, wrap included
    counts = [0] * t
    for boundary, _s, _g in solution["writes"]:
        counts[boundary - 1] += 1
    if any(n > write_port for n in counts):
        raise DeliveryError("write port exceeded")
    # 3. writes actually reproduce the declared slot sequence both ways
    seq = solution["slot_rgb_index"]
    declared = {(b, s): g for b, s, g in solution["writes"]}
    for f in range(1, t + 1):
        for s in range(len(seq)):
            changed = seq[s][f % t] != seq[s][(f - 1) % t]
            if changed and declared.get((f, s)) != seq[s][f % t]:
                raise DeliveryError("instruction/sequence mismatch")
            if not changed and (f, s) in declared:
                raise DeliveryError("spurious write instruction")
    # 4. boundary schedule times
    times = [f * dwell * 10 for f in range(1, t + 1)]
    solution["boundary_times_ms"] = times


def build_instructions(solution: dict,
                       rgb_table: list[tuple[int, int, int]],
                       dwell: int) -> dict:
    t = len(solution["slot_rgb_index"][0])
    commands = []
    for boundary, slot, rgb_idx in solution["writes"]:
        at_ms = boundary * dwell * 10
        commands.append({
            "at_ms": at_ms,
            "entering_frame": boundary % t,
            "slot": slot,
            "rgb": list(rgb_table[rgb_idx]),
        })
    return {
        "tick_ms": 10,
        "dwell_ticks": dwell,
        "boundary_times_ms": [f * dwell * 10 for f in range(1, t + 1)],
        "initial_slot_rgb": {
            str(s): list(rgb_table[g[0]])
            for s, g in enumerate(solution["slot_rgb_index"])
        },
        "write_port": 1,
        "total_writes": solution["cost"],
        "commands": commands,
    }


def write_base_gif(path: str, w: int, h: int,
                   palette: list[tuple[int, int, int]],
                   indices: list[list[int]]) -> None:
    flat = [i for row in indices for i in row]
    write_static_gif(path, w, h, palette, flat)
