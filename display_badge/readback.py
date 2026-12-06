"""Independent read-back verification of a finished delivery.

Re-opens the two artifacts straight from disk (the base static GIF and the
instructions JSON), re-simulates the badge cycle from the initial load and
from every command, and checks:
  1. base GIF: same size, opaque, full canvas, palette entry per slot and
     equal RGBs NOT merged; every index is a valid slot number;
  2. per-pixel per-channel tolerance on every frame, including wrap-back;
  3. at most write_port writes at every boundary, wrap boundary included,
     and boundary times match dwell * tick;
  4. slot value constant within a segment;
  5. (optional) locked cells keep their exact old-GIF index;
  6. total rewrite count equals the claimed optimum (cross-checked against a
     fresh exhaustive solve).
This module deliberately re-parses files rather than trusting in-memory data.
"""
from __future__ import annotations

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from badge import DeliveryError, acceptable_grays, solve  # noqa: E402
from gifio import read_gif  # noqa: E402


def read_back(delivery_dir: str, targets, rgb_table, n_slots, tol,
              dwell_ticks, tick_ms, old_gif: str | None = None,
              locked_cells: list[tuple[int, int]] | None = None,
              fixed_assignment=None, fixed_init=None) -> dict:
    base_path = os.path.join(delivery_dir, "base.gif")
    instr_path = os.path.join(delivery_dir, "instructions.json")

    g = read_gif(base_path)
    h, w = len(targets[0]), len(targets[0][0])
    t = len(targets)
    if (g["w"], g["h"], len(g["frames"])) != (w, h, 1):
        raise DeliveryError("base GIF geometry/frame count wrong")
    frame = g["frames"][0]
    if frame["transparent"] is not None or (frame["left"], frame["top"]) != (0, 0):
        raise DeliveryError("base GIF must be full-canvas opaque")
    palette = g["palette"]
    if len(palette) < n_slots:
        raise DeliveryError("palette entries merged or fewer than slots")
    indices = [frame["indices"][r * w:(r + 1) * w] for r in range(h)]
    if any(i >= n_slots for row in indices for i in row):
        raise DeliveryError("index outside slot range -> halt")

    with open(instr_path) as f:
        instr = json.load(f)
    if instr["tick_ms"] != tick_ms or instr["dwell_ticks"] != dwell_ticks:
        raise DeliveryError("timing contract mismatch")

    # Simulate slot RGBs over frames, starting from the initial load.
    slot_rgb = {int(s): tuple(v) for s, v in
                instr["initial_slot_rgb"].items()}
    # Initial colors must equal palette colors of the used indices.
    used = {i for row in indices for i in row}
    for s in used:
        if tuple(slot_rgb[s]) != tuple(palette[s]):
            raise DeliveryError(f"initial slot {s} color != palette entry")

    boundary_times = {b: [] for b in range(1, t + 1)}
    for cmd in instr["commands"]:
        b = round(cmd["at_ms"] / (dwell_ticks * tick_ms))
        if b * dwell_ticks * tick_ms != cmd["at_ms"] or not (1 <= b <= t):
            raise DeliveryError("command not on a boundary tick")
        boundary_times[b].append((cmd["slot"], tuple(cmd["rgb"])))
    port = instr["write_port"]
    for b, cmds in boundary_times.items():
        if len(cmds) > port:
            raise DeliveryError(f"write port exceeded at boundary {b}")
        slots_written = [s for s, _ in cmds]
        if len(set(slots_written)) != len(slots_written):
            raise DeliveryError("a slot rewritten twice at one boundary")

    # Apply boundary by boundary; check tolerance on each entered frame.
    for b in range(1, t + 1):
        for s, rgb in boundary_times[b]:
            if rgb not in rgb_table:
                raise DeliveryError("command RGB is not a writable RGB")
            slot_rgb[s] = rgb
        f = b % t
        for r in range(h):
            for c in range(w):
                px = slot_rgb[indices[r][c]]
                tgt = targets[f][r][c]
                if any(abs(ch - tgt) > tol for ch in px):
                    raise DeliveryError(
                        f"tolerance breach frame {f} cell ({r},{c}): "
                        f"{px} vs target {tgt}")
        # Every target value must actually be representable for each cell.
        for r in range(h):
            for c in range(w):
                if not acceptable_grays(targets[f][r][c], rgb_table, tol):
                    raise DeliveryError("target has no acceptable writable RGB")

    # Wrap: after boundary T we are back at frame 0; verify tolerance again.
    for r in range(h):
        for c in range(w):
            px = slot_rgb[indices[r][c]]
            if any(abs(ch - targets[0][r][c]) > tol for ch in px):
                raise DeliveryError("wrap frame fails tolerance")

    # Locks.
    if old_gif is not None:
        og = read_gif(old_gif)
        if (og["w"], og["h"], len(og["frames"])) != (w, h, 1) \
                or og["frames"][0]["transparent"] is not None:
            raise DeliveryError("old GIF illegal -> halt")
        old_idx = [og["frames"][0]["indices"][r * w:(r + 1) * w]
                   for r in range(h)]
        if any(i >= n_slots for row in old_idx for i in row):
            raise DeliveryError("old GIF index outside slot range -> halt")
        for r, c in locked_cells:
            if old_idx[r][c] != indices[r][c]:
                raise DeliveryError(
                    f"lock breach ({r},{c}): old {old_idx[r][c]} "
                    f"!= delivered {indices[r][c]}")

    # Fresh exhaustive optimum for an independent minimality check.
    optimum = solve(targets, rgb_table, n_slots, port, tol,
                    fixed_assignment=fixed_assignment,
                    fixed_init=fixed_init)
    if instr["total_writes"] != optimum["cost"]:
        raise DeliveryError("write count is not the global minimum")
    if instr["total_writes"] != len(instr["commands"]):
        raise DeliveryError("declared write count != command count")

    return {
        "indices": indices,
        "palette": [tuple(p) for p in palette[:n_slots]],
        "commands_per_boundary": {b: len(v) for b, v in boundary_times.items()},
        "writes": instr["total_writes"],
        "port": port,
    }
