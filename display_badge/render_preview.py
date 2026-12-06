"""Render the actual badge playback as an animated GIF for visual review.

Purely a preview/export artifact (the formal deliverable remains the single
frame base GIF plus the instruction sheet). Re-simulates from instructions
and writes one full-canvas opaque frame per segment at 20 ms each, looping.
"""
from __future__ import annotations

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from gifio import write_animated_gif  # noqa: E402


def render_preview(delivery_dir: str, w: int, h: int, t: int,
                   dwell_ticks: int, tick_ms: int) -> None:
    with open(os.path.join(delivery_dir, "base.gif"), "rb"):
        pass
    # Reuse read_back's on-disk parsing to avoid any shared solver state.
    from gifio import read_gif
    with open(os.path.join(delivery_dir, "instructions.json")) as f:
        instr = json.load(f)
    base = read_gif(os.path.join(delivery_dir, "base.gif"))
    palette = list(base["palette"])
    n_slots = len(palette)
    indices = base["frames"][0]["indices"]

    slot_rgb = {int(s): tuple(v) for s, v in
                instr["initial_slot_rgb"].items()}
    # Palette index per slot per frame, over a shared global GIF table.
    rgb_table = sorted({tuple(v) for v in slot_rgb.values()}
                       | {tuple(c["rgb"]) for c in instr["commands"]})
    rgb_index = {rgb: i for i, rgb in enumerate(rgb_table)}

    slot_palette_idx = {s: rgb_index[rgb] for s, rgb in slot_rgb.items()}
    frames = []
    frame0 = [rgb_index[slot_rgb[indices[i]]] for i in range(w * h)]
    frames.append(frame0)
    by_boundary: dict[int, list] = {}
    step = dwell_ticks * tick_ms
    for cmd in instr["commands"]:
        b = cmd["at_ms"] // step
        by_boundary.setdefault(b, []).append(cmd)
    for b in range(1, t + 1):
        for cmd in by_boundary.get(b, []):
            s = cmd["slot"]
            slot_rgb[s] = tuple(cmd["rgb"])
            slot_palette_idx[s] = rgb_index[slot_rgb[s]]
        frames.append([slot_palette_idx[indices[i]] for i in range(w * h)])
    # frames[0..t-1] are the cycle; last appended is frame 0 again (wrap).
    frames = frames[:t]
    out = os.path.join(delivery_dir, "preview_animation.gif")
    write_animated_gif(out, w, h, rgb_table, frames, dwell_ticks)


if __name__ == "__main__":
    from deliver import T, W, H, DWELL, OUT
    for name in ("A_free", "D_locked", "B_modified_port2"):
        render_preview(os.path.join(OUT, name), W, H, T, DWELL, 10)
        print("wrote", os.path.join(OUT, name, "preview_animation.gif"))
