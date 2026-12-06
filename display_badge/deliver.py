"""Scenario driver for the 4x2 / four-frame display-badge narrative.

Runs every case the statement describes:
  A  free problem, 1 write port  -> optimal 4-write delivery
  B  frame 2 changed to frame 1, write port 1 -> infeasible, stop
  B2 same change, write port 2 -> deliverable
  D  old GIF with locks on columns 1 and 3 -> 4-write delivery, indices kept
  E  old GIF with top-row col-3 index tampered to 1 -> rejected
  F  A/D delivery with slots swapped -> rejected (locks mismatch)
Outputs land in separate directories under out/.
"""
from __future__ import annotations

import json
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from badge import (DeliveryError, build_instructions, check_locks,  # noqa: E402
                   load_old_gif, solve, verify_against_targets,
                   write_base_gif)
from gifio import read_gif, write_animated_gif, write_static_gif  # noqa: E402
from readback import read_back  # noqa: E402

# ---------------------------------------------------------------- params
W, H, T = 4, 2, 4
DWELL = 2                 # ticks per frame; one tick = 10 ms -> 20 ms frames
GRAYS = [(1, 1, 1), (3, 3, 3), (9, 9, 9)]   # writable RGB table, <= 6
GRAY_OF = {1: 0, 3: 1, 9: 2}
TOL = 1
SLOTS = 2
PORT1, PORT2 = 1, 2

# frames f0..f3, each H rows of W target grays
TARGETS = [
    [[0, 2, 0, 2], [0, 2, 0, 2]],
    [[2, 2, 0, 2], [2, 2, 0, 2]],
    [[2, 4, 8, 10], [2, 4, 8, 10]],
    [[2, 2, 0, 2], [2, 2, 0, 2]],
]
TARGETS_B = [
    TARGETS[0],
    TARGETS[0],          # frame 2 changed to be identical to frame 1
    TARGETS[2],
    TARGETS[3],
]

LOCKED_CELLS = [(0, 0), (1, 0), (0, 2), (1, 2)]   # 1st and 3rd columns
# Old GIF indices, both rows [1,1,0,0]: left two columns -> slot 1,
# right two columns -> slot 0.
OLD_INDICES = [[1, 1, 0, 0], [1, 1, 0, 0]]
OLD_PALETTE = [GRAYS[0], GRAYS[0]]      # both slots start gray 1, not merged
FIXED_ASSIGNMENT = [[1, 1, 0, 0], [1, 1, 0, 0]]
FIXED_INIT_GRAY_IDX = [0, 0]            # each slot starts at RGB index 0 = gray1

OUT = os.path.join(HERE, "out")


def reset_dir(name: str) -> str:
    d = os.path.join(OUT, name)
    if os.path.exists(d):
        shutil.rmtree(d)
    os.makedirs(d)
    return d


def slot_palette(solution: dict) -> list[list[list[int]]]:
    """Cyclic palette table: palette[slot][frame] = RGB."""
    return [[list(GRAYS[g]) for g in seq]
            for seq in solution["slot_rgb_index"]]


def base_indices(solution: dict) -> list[list[int]]:
    """Frame-0 base image indices: slot number = palette entry, unmerged."""
    return [row[:] for row in solution["assignment"]]


def deliver(name: str, targets, port, fixed=None, init=None,
            old_gif_path: str | None = None) -> dict:
    d = reset_dir(name)
    solution = solve(targets, GRAYS, SLOTS, port, TOL, fixed, init)
    verify_against_targets(solution, targets, GRAYS, TOL, port, DWELL)

    base = base_indices(solution)
    # One palette entry per slot, colored with the slot's INITIAL rgb.
    # Equal initial RGBs stay distinct entries (never merged).
    palette = [GRAYS[solution["slot_rgb_index"][s][0]]
               for s in range(SLOTS)]

    # Old-GIF lock handling.
    if old_gif_path is not None:
        old = load_old_gif(old_gif_path, W, H, SLOTS)
        check_locks(old, base, LOCKED_CELLS)
        if [tuple(r) for r in old["palette"]] != [tuple(p) for p in palette]:
            raise DeliveryError("old GIF palette != slot initial RGBs")
        shutil.copy(old_gif_path, os.path.join(d, "old.gif"))

    base_path = os.path.join(d, "base.gif")
    write_base_gif(base_path, W, H, palette, base)

    instructions = build_instructions(solution, GRAYS, DWELL)
    instructions["write_port"] = port
    with open(os.path.join(d, "instructions.json"), "w") as f:
        json.dump(instructions, f, indent=2, ensure_ascii=False)
    with open(os.path.join(d, "cyclic_palette.json"), "w") as f:
        json.dump({"slots": slot_palette(solution)}, f,
                  indent=2, ensure_ascii=False)
    with open(os.path.join(d, "solution.json"), "w") as f:
        json.dump({
            "assignment": solution["assignment"],
            "slot_rgb_index": solution["slot_rgb_index"],
            "cost": solution["cost"],
            "writes": solution["writes"],
            "base_indices": base,
        }, f, indent=2, ensure_ascii=False)
    return {"dir": d, "solution": solution, "base": base, "palette": palette}


def expect_stop(name: str, fn, *args, **kwargs):
    d = reset_dir(name)
    try:
        fn(*args, **kwargs)
    except DeliveryError as e:
        with open(os.path.join(d, "STOP.txt"), "w") as f:
            f.write(f"delivery halted: {e}\n")
        return f"STOP ({e})"
    raise AssertionError(f"{name}: expected DeliveryError but delivery ran")


def main() -> None:
    results = {}

    # Fully free optimum (unpinned): proves 4 is the global minimum and that
    # every feasible layout splits the four columns into two two-column slots.
    free = solve(TARGETS, GRAYS, SLOTS, PORT1, TOL)
    assert free["cost"] == 4
    rows = free["assignment"]
    assert rows[0] == rows[1]
    left, right = rows[0][:2], rows[0][2:]
    assert left == [left[0], left[0]] and right == [right[0], right[0]]
    assert left[0] != right[0]

    # ---- A: free problem, single-slot write port ----------------------
    # Ties are arbitrary ("同分任选"); pin the narrative's zero-based slot
    # numbering (left two columns -> slot 1, right two -> slot 0).
    a = deliver("A_free", TARGETS, PORT1,
                fixed=FIXED_ASSIGNMENT, init=FIXED_INIT_GRAY_IDX)
    results["A"] = a
    assert a["solution"]["cost"] == 4, "A must use exactly four writes"
    assert a["base"] == FIXED_ASSIGNMENT, \
        "A uses left/right two-column distinct-slot layout"

    # ---- B: modified frame, port 1 -> no solution ---------------------
    results["B_port1"] = expect_stop(
        "B_modified_port1", deliver, "B_modified_port1",
        TARGETS_B, PORT1)

    # ---- B2: modified frame, port 2 -> deliverable --------------------
    b2 = deliver("B_modified_port2", TARGETS_B, PORT2)
    results["B2"] = b2

    # ---- old GIFs ------------------------------------------------------
    old_dir = reset_dir("_old_gifs")
    old_valid = os.path.join(old_dir, "old_valid.gif")
    write_static_gif(old_valid, W, H, OLD_PALETTE,
                     [i for row in OLD_INDICES for i in row])
    old_tampered = os.path.join(old_dir, "old_tampered.gif")
    tampered = [row[:] for row in OLD_INDICES]
    tampered[0][2] = 1          # top row, third column: 0 -> 1, same RGB
    write_static_gif(old_tampered, W, H, OLD_PALETTE,
                     [i for row in tampered for i in row])

    # ---- D: valid old GIF, locks, port 1 ------------------------------
    dcase = deliver("D_locked", TARGETS, PORT1,
                    fixed=FIXED_ASSIGNMENT, init=FIXED_INIT_GRAY_IDX,
                    old_gif_path=old_valid)
    results["D"] = dcase
    assert dcase["solution"]["cost"] == 4
    assert dcase["base"] == OLD_INDICES, "delivered indices must equal old GIF"

    # ---- E: tampered old GIF -> reject --------------------------------
    results["E"] = expect_stop(
        "E_tampered_old", deliver, "E_tampered_old",
        TARGETS, PORT1, fixed=FIXED_ASSIGNMENT, init=FIXED_INIT_GRAY_IDX,
        old_gif_path=old_tampered)

    # ---- F: swap slots -> same RGB/durations/write count, locks fail --
    swapped_dir = reset_dir("F_swapped")
    swapped_solution = {
        "assignment": [[0 if v == 1 else 1 for v in row]
                       for row in FIXED_ASSIGNMENT],
        "slot_rgb_index": [
            dcase["solution"]["slot_rgb_index"][1],
            dcase["solution"]["slot_rgb_index"][0],
        ],
        "per_boundary_count":
            dcase["solution"]["per_boundary_count"],
    }
    # Regenerate the write table from the swapped sequences (slot ids move).
    swapped_writes = []
    for f in range(1, T + 1):
        for s in range(SLOTS):
            cur = swapped_solution["slot_rgb_index"][s][f % T]
            prev = swapped_solution["slot_rgb_index"][s][(f - 1) % T]
            if cur != prev:
                swapped_writes.append((f, s, cur))
    swapped_solution["writes"] = swapped_writes
    swapped_solution["cost"] = len(swapped_writes)
    assert swapped_solution["cost"] == dcase["solution"]["cost"]
    verify_against_targets(swapped_solution, TARGETS, GRAYS, TOL,
                           PORT1, DWELL)
    swap_base = base_indices(swapped_solution)
    swap_palette = [GRAYS[swapped_solution["slot_rgb_index"][s][0]]
                    for s in range(SLOTS)]
    write_base_gif(os.path.join(swapped_dir, "base.gif"),
                   W, H, swap_palette, swap_base)
    old = load_old_gif(old_valid, W, H, SLOTS)
    try:
        check_locks(old, swap_base, LOCKED_CELLS)
        raise AssertionError("F must fail lock verification")
    except DeliveryError as e:
        with open(os.path.join(swapped_dir, "STOP.txt"), "w") as f:
            f.write(f"delivery halted: {e}\n")
        results["F"] = f"STOP ({e})"

    print(json.dumps({
        k: (v if isinstance(v, str) else
            {"cost": v["solution"]["cost"],
             "assignment": v["solution"]["assignment"],
             "base": v["base"]})
        for k, v in results.items()}, indent=2, ensure_ascii=False))

    # --------------------------------------------------------------
    # Independent read-back of every delivered artifact from disk.
    # --------------------------------------------------------------
    rb_a = read_back(os.path.join(OUT, "A_free"), TARGETS, GRAYS, SLOTS,
                     TOL, DWELL, 10,
                     fixed_assignment=FIXED_ASSIGNMENT,
                     fixed_init=FIXED_INIT_GRAY_IDX)
    rb_b2 = read_back(os.path.join(OUT, "B_modified_port2"), TARGETS_B,
                      GRAYS, SLOTS, TOL, DWELL, 10)
    rb_d = read_back(os.path.join(OUT, "D_locked"), TARGETS, GRAYS, SLOTS,
                     TOL, DWELL, 10,
                     old_gif=old_valid, locked_cells=LOCKED_CELLS,
                     fixed_assignment=FIXED_ASSIGNMENT,
                     fixed_init=FIXED_INIT_GRAY_IDX)
    for name, rb in (("A", rb_a), ("B2", rb_b2), ("D", rb_d)):
        assert rb["writes"] == 4
        assert all(n <= rb["port"] for n in rb["commands_per_boundary"].values())
        print(f"read-back {name}: OK {rb}")

    # ---- animated old GIF (global-table, full-canvas opaque) ---------
    # Same slot numbering as the static old GIF, every frame; legal input.
    anim_path = os.path.join(old_dir, "old_animated.gif")
    write_animated_gif(
        anim_path, W, H, OLD_PALETTE,
        [[i for row in OLD_INDICES for i in row] for _ in range(T)],
        DWELL)
    try:
        load_old_gif(anim_path, W, H, SLOTS)
        raise AssertionError("multi-frame old GIF must be rejected")
    except DeliveryError as e:
        print("animated old GIF rejected as required:", e)

    # Illegal old GIFs: wrong size, transparency-ish index, local tamper.
    tiny = os.path.join(old_dir, "old_wrongsize.gif")
    write_static_gif(tiny, 3, 3, OLD_PALETTE, [0] * 9)
    try:
        load_old_gif(tiny, W, H, SLOTS)
        raise AssertionError("wrong-size old GIF must be rejected")
    except DeliveryError as e:
        print("wrong-size old GIF rejected:", e)
    oob = os.path.join(old_dir, "old_oob.gif")
    write_static_gif(oob, W, H, OLD_PALETTE,
                     [2 if (r * W + c) == 0 else OLD_INDICES[r][c]
                      for r in range(H) for c in range(W)])
    try:
        load_old_gif(oob, W, H, SLOTS)
        raise AssertionError("out-of-range index old GIF must be rejected")
    except DeliveryError as e:
        print("out-of-range old GIF rejected:", e)

    # E must also fail through the independent read-back path.
    try:
        read_back(os.path.join(OUT, "D_locked"), TARGETS, GRAYS, SLOTS,
                  TOL, DWELL, 10, old_gif=old_tampered,
                  locked_cells=LOCKED_CELLS,
                  fixed_assignment=FIXED_ASSIGNMENT,
                  fixed_init=FIXED_INIT_GRAY_IDX)
        raise AssertionError("tampered GIF must fail read-back")
    except DeliveryError as e:
        print("tampered GIF fails read-back:", e)


if __name__ == "__main__":
    main()
