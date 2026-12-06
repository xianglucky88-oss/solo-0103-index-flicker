"""灯板 GIF 工具包：灰阶 RGBA 动图 -> 受支路/连亮约束的黑白灯板 GIF。"""

from .model import BEAT_MS, MAX_BEATS, Frame, Light, PanelError, Problem, frame_beat_ranges, target_brightness
from .solver import solve, check_schedule
from .lzw import panel_encode, panel_decode, standard_encode, standard_decode, CodeReject
from .gifio import build_panel_gif, build_standard_gif, parse_gif, GifError
from .validate import readback, Report
from .builder import build

__all__ = [
    "BEAT_MS",
    "MAX_BEATS",
    "Frame",
    "Light",
    "PanelError",
    "Problem",
    "solve",
    "check_schedule",
    "frame_beat_ranges",
    "target_brightness",
    "panel_encode",
    "panel_decode",
    "standard_encode",
    "standard_decode",
    "CodeReject",
    "build_panel_gif",
    "build_standard_gif",
    "parse_gif",
    "GifError",
    "readback",
    "Report",
    "build",
]
