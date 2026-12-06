"""成品回读：解码 GIF，重建逐刻画面并核对工单语义。"""
from __future__ import annotations

from dataclasses import dataclass

from gifcodec import GifImage, decode_gif


@dataclass
class Readback:
    width: int
    height: int
    loop: int | None
    frame_count: int          # 物理块数（GIF 图像块）
    delays: list[int]
    duration: int             # 刻
    has_zero_delay: bool
    transparent_blocks: int
    independent: bool         # 每块是否全幅且从透明画布独立解出
    rgba_at: object           # callable(tick, x, y) -> (r,g,b,a)
    frame_intervals: list


def readback(gif_bytes: bytes) -> Readback:
    image: GifImage = decode_gif(gif_bytes)
    intervals = []
    t = 0
    for frame in image.frames:
        intervals.append((t, t + frame.delay, frame))
        t += frame.delay
    w, h = image.width, image.height

    def rgba_at(tick: int, x: int, y: int):
        if not (0 <= tick < t):
            raise IndexError(f"抽样时刻 {tick} 超出 [0,{t})")
        for begin, end, frame in intervals:
            if begin <= tick < end:
                k = (y * w + x) * 4
                return tuple(frame.rgba[k:k + 4])
        raise IndexError("未定位到画面块")

    transparent_blocks = sum(
        1 for f in image.frames if any(f.rgba[i + 3] == 0 for i in range(0, len(f.rgba), 4))
    )
    independent = all(len(f.rgba) == w * h * 4 for f in image.frames)
    return Readback(
        width=w,
        height=h,
        loop=image.loop,
        frame_count=len(image.frames),
        delays=[f.delay for f in image.frames],
        duration=t,
        has_zero_delay=any(f.delay == 0 for f in image.frames),
        transparent_blocks=transparent_blocks,
        independent=independent,
        rgba_at=rgba_at,
        frame_intervals=intervals,
    )


def assert_pixel_sequence(rb: Readback, points: dict[int, tuple], label: str) -> list[str]:
    """points: {tick: (x, y, expected_rgba)}。返回可读的核对行。"""
    lines = []
    for tick, (x, y, expected) in sorted(points.items()):
        actual = rb.rgba_at(tick, x, y)
        ok = actual == tuple(expected)
        lines.append(
            f"  [{'OK' if ok else 'FAIL'}] {label} t={tick:>3} 格({x},{y}) "
            f"实际 RGBA={actual} 期望={tuple(expected)}"
        )
    return lines
