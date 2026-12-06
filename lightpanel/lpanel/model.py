"""数据模型与输入校验。

灯板布局只允许 2x2 或 3x2，每格一灯（即一个像素）。输入像素必须是
三通道相等的灰阶 RGBA；每画时长必须是整拍（20 ms 的整数倍），整圈
至多十二拍。
"""

from dataclasses import dataclass
from fractions import Fraction

BEAT_MS = 20
MAX_BEATS = 12
ALLOWED_LAYOUTS = {(2, 2), (3, 2)}


class PanelError(ValueError):
    """输入或灯板规则错误。"""


@dataclass(frozen=True)
class Light:
    """一支路上的一盏灯。

    max_run 为单灯连续亮拍上限（按回绕环形计）；None 表示常亮，上限无限。
    """

    name: str
    branch: str
    max_run: int | None


@dataclass(frozen=True)
class Frame:
    """一原画：duration_ms 为停留时长，rgba 为行优先扁平字节序列。"""

    duration_ms: int
    rgba: tuple[int, ...]


@dataclass
class Problem:
    width: int
    height: int
    lights: list[Light]
    frames: list[Frame]

    def __post_init__(self):
        if (self.width, self.height) not in ALLOWED_LAYOUTS:
            raise PanelError(
                f"布局仅支持 2x2 或 3x2，收到 {self.width}x{self.height}"
            )
        cells = self.width * self.height
        if len(self.lights) != cells:
            raise PanelError(f"灯数须等于格数 {cells}，收到 {len(self.lights)}")
        if not self.frames:
            raise PanelError("至少需要一原画")
        for li, light in enumerate(self.lights):
            if light.max_run is not None and light.max_run <= 0:
                raise PanelError(f"灯 {light.name} 的连亮上限须为正整数或无限")
        total_beats = 0
        for fi, frame in enumerate(self.frames):
            if len(frame.rgba) != 4 * cells:
                raise PanelError(
                    f"第 {fi + 1} 画 RGBA 长度 {len(frame.rgba)}，"
                    f"应为 {4 * cells}"
                )
            for p in range(cells):
                r, g, b, a = frame.rgba[4 * p : 4 * p + 4]
                if not (r == g == b):
                    raise PanelError(
                        f"第 {fi + 1} 画格 {p} 不是灰阶（RGB={r},{g},{b}）"
                    )
                if not (0 <= a <= 255):
                    raise PanelError(f"第 {fi + 1} 画格 {p} 透明度越界")
            if frame.duration_ms <= 0 or frame.duration_ms % BEAT_MS != 0:
                raise PanelError(
                    f"第 {fi + 1} 画时长 {frame.duration_ms}ms 不是整拍"
                )
            total_beats += frame.duration_ms // BEAT_MS
        if total_beats > MAX_BEATS:
            raise PanelError(f"整圈 {total_beats} 拍，超过 {MAX_BEATS} 拍上限")
        self.total_beats = total_beats

    def cell_rgba(self, frame_index: int, cell: int) -> tuple[int, int, int, int]:
        rgba = self.frames[frame_index].rgba
        return tuple(rgba[4 * cell : 4 * cell + 4])  # type: ignore[return-value]


def target_brightness(rgb_gray: int, alpha: int) -> Fraction:
    """目标亮度 = 灰值 * 透明度 / 65025，分数保留全部精度。"""
    return Fraction(rgb_gray * alpha, 65025)


def frame_beat_ranges(problem: Problem) -> list[tuple[int, int]]:
    """返回每画覆盖的拍区间 [start, end)。"""
    ranges = []
    start = 0
    for frame in problem.frames:
        beats = frame.duration_ms // BEAT_MS
        ranges.append((start, start + beats))
        start += beats
    return ranges
