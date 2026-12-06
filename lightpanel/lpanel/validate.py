"""回读实际码流：先验容器，再逐拍逐行严格解码，最后用实际亮灭核约束。"""

from dataclasses import dataclass, field
from fractions import Fraction

from .gifio import BLACK, WHITE, parse_gif, GifError
from .lzw import panel_decode, CodeReject
from .model import BEAT_MS, Problem
from .solver import check_schedule, total_deviation


@dataclass
class Report:
    legal: bool
    reject_beat: int | None = None
    reject_row: int | None = None
    reject_reason: str | None = None
    structural_error: str | None = None
    violations: list[str] = field(default_factory=list)
    total_deviation: Fraction | None = None
    schedules: list[tuple[int, ...]] | None = None
    frame_count: int = 0


def _structural_checks(problem: Problem, parsed) -> str | None:
    if (parsed.width, parsed.height) != (problem.width, problem.height):
        return f"画幅 {parsed.width}x{parsed.height} 与灯板 {problem.width}x{problem.height} 不符"
    if len(parsed.gct) != 2 or tuple(parsed.gct[0]) != BLACK or tuple(parsed.gct[1]) != WHITE:
        return "全局色表必须恰为黑(0)白(1)两色"
    if parsed.loop_count != 0:
        return "循环计数必须为 0（无限循环）"
    if not parsed.trailer_seen:
        return "缺少 GIF 结束块 0x3B"
    if len(parsed.frames) != problem.total_beats:
        return f"拍数 {len(parsed.frames)}，应为 {problem.total_beats}"
    for i, frame in enumerate(parsed.frames, 1):
        if frame.delay_cs != BEAT_MS:
            return f"第 {i} 拍延时 {frame.delay_cs} 厘秒，应为 {BEAT_MS}"
        if frame.interlace:
            return f"第 {i} 拍使用了交错存储"
        if (frame.left, frame.top, frame.width, frame.height) != (
            0,
            0,
            problem.width,
            problem.height,
        ):
            return f"第 {i} 拍不是全幅图像"
        if frame.lzw_min != 2:
            return f"第 {i} 拍 LZW 最小码宽 {frame.lzw_min}，应为 2"
    return None


def readback(problem: Problem, gif_bytes: bytes) -> Report:
    try:
        parsed = parse_gif(gif_bytes)
    except GifError as exc:
        return Report(legal=False, structural_error=str(exc))

    structural = _structural_checks(problem, parsed)
    if structural is not None:
        return Report(legal=False, structural_error=structural, frame_count=len(parsed.frames))

    # 逐拍回读实际码流；任何一行违规即定位首个拒播拍与行
    decoded_frames: list[list[int]] = []
    for beat, frame in enumerate(parsed.frames, 1):
        try:
            rows = panel_decode(frame.data, problem.width, problem.height, minimum=2, beat=beat)
        except CodeReject as exc:
            return Report(
                legal=False,
                reject_beat=exc.beat,
                reject_row=exc.row,
                reject_reason=exc.reason,
                frame_count=len(parsed.frames),
            )
        flat = [pixel for row in rows for pixel in row]
        if any(p not in (0, 1) for p in flat):
            return Report(
                legal=False,
                reject_beat=beat,
                reject_row=1,
                reject_reason="出现黑白两色之外的索引",
                frame_count=len(parsed.frames),
            )
        decoded_frames.append(flat)

    # 转成逐灯拍序列，用实际亮灭核对硬约束
    schedules = [
        tuple(decoded_frames[t][li] for t in range(problem.total_beats))
        for li in range(problem.width * problem.height)
    ]
    violations = check_schedule(problem, schedules)
    deviation = total_deviation(problem, schedules)
    return Report(
        legal=not violations,
        violations=violations,
        total_deviation=deviation,
        schedules=schedules,
        frame_count=len(parsed.frames),
    )
