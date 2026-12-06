"""总装：求解最优调度并生成灯板 GIF。"""

from dataclasses import dataclass

from .gifio import build_panel_gif
from .model import Problem
from .solver import solve, total_deviation


@dataclass
class BuildResult:
    schedules: list[tuple[int, ...]]
    total_deviation: object
    gif_bytes: bytes


def build(problem: Problem, schedules: list[tuple[int, ...]] | None = None) -> BuildResult:
    if schedules is None:
        schedules = solve(problem)
    frames_pixels = [
        [schedules[li][t] for li in range(problem.width * problem.height)]
        for t in range(problem.total_beats)
    ]
    gif_bytes = build_panel_gif(problem.width, problem.height, frames_pixels)
    return BuildResult(schedules, total_deviation(problem, schedules), gif_bytes)
