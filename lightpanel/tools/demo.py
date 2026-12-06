#!/usr/bin/env python3
"""灯板 GIF 校样：构建、回读、拒播定位与跨行词条对照实验。

运行：python3 -I demo.py [输出目录]
"""

import os
import sys
from fractions import Fraction

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from lpanel import (  # noqa: E402
    BEAT_MS,
    Frame,
    Light,
    Problem,
    build,
    build_standard_gif,
    parse_gif,
    readback,
    solve,
    standard_decode,
)
from lpanel.solver import check_schedule, cyclic_max_run, total_deviation  # noqa: E402

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "out")


def gray(gray_value: int, alpha: int = 255) -> tuple[int, int, int, int]:
    return (gray_value, gray_value, gray_value, alpha)


def frame_rgba(pixels: list[tuple[int, int, int, int]]) -> tuple[int, ...]:
    out: list[int] = []
    for p in pixels:
        out.extend(p)
    return tuple(out)


def line(title: str) -> None:
    print("\n" + "=" * 68)
    print(title)
    print("=" * 68)


def show_schedules(names, schedules, ranges) -> None:
    for name, sched in zip(names, schedules):
        bits = "".join("亮" if b else "灭" for b in sched)
        per_frame = [sum(sched[a:b]) for a, b in ranges]
        print(f"  {name}: {bits}  各画亮拍={per_frame}")


def build_proof_problem() -> Problem:
    # 2x2，每画 4 拍，共 8 拍；甲乙同支路，丙丁另一支路
    lights = [
        Light("甲", "支路一", 1),
        Light("乙", "支路一", 2),
        Light("丙", "支路二", 2),
        Light("丁", "支路二", 1),
    ]
    f1 = Frame(
        4 * BEAT_MS,
        frame_rgba(
            [
                gray(128),          # 甲：不透明灰 128
                gray(191),          # 乙：不透明灰 191
                gray(100, 81),      # 丙：灰 100、透明度 81
                gray(0, 0),         # 丁：全灭（目标零）
            ]
        ),
    )
    f2 = Frame(
        4 * BEAT_MS,
        frame_rgba(
            [
                gray(128),          # 甲：不透明灰 128
                gray(0, 0),         # 乙：后画零
                gray(128),          # 丙：不透明灰 128
                gray(0, 0),         # 丁：全灭
            ]
        ),
    )
    return Problem(2, 2, lights, [f1, f2])


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    problem = build_proof_problem()
    names = [l.name for l in problem.lights]
    ranges = [(0, 4), (4, 8)]

    line("1. 目标亮度（分数保留精度）")
    for li, light in enumerate(problem.lights):
        for fi in range(2):
            r, _g, _b, a = problem.cell_rgba(fi, li)
            target = Fraction(r * a, 65025)
            print(f"  {light.name} 第{fi + 1}画: 灰{r} 透明度{a} -> {target} ≈ {float(target):.6f}")

    line("2. 最优调度（最小化逐画逐灯 |实际亮拍 - 目标亮度×画面拍数| 之和）")
    schedules = solve(problem)
    show_schedules(names, schedules, ranges)
    expect = {
        "甲": [2, 2],
        "乙": [2, 0],
        "丙": [0, 2],
        "丁": [0, 0],
    }
    for name, sched in zip(names, schedules):
        got = [sum(sched[a:b]) for a, b in ranges]
        assert got == expect[name], f"{name} 期望 {expect[name]}，实得 {got}"
    print("  -> 与题设最优一致：甲各画亮两拍、乙只前画亮两拍、丙只后画亮两拍、丁全灭")
    print(f"  总差（精确分数）= {total_deviation(problem, schedules)} "
          f"≈ {float(total_deviation(problem, schedules)):.6f}")

    line("3. 生成灯板 GIF 并回读实际码流")
    result = build(problem, schedules)
    panel_path = os.path.join(OUT, "panel_2x2.gif")
    with open(panel_path, "wb") as fh:
        fh.write(result.gif_bytes)
    print(f"  写出 {panel_path}（{len(result.gif_bytes)} 字节）")
    report = readback(problem, result.gif_bytes)
    assert report.legal, report.violations
    assert report.schedules == schedules
    print(f"  回读合法：{report.frame_count} 拍，无拒播；总差复核 = {report.total_deviation}")
    parsed = parse_gif(result.gif_bytes)
    print(f"  容器：{parsed.width}x{parsed.height}，色表 {parsed.gct}，"
          f"循环计数 {parsed.loop_count}，逐拍延时 {set(f.delay_cs for f in parsed.frames)} 厘秒")

    line("4. 回绕连亮检测：甲改为 亮灭亮灭|灭亮灭亮（圈末-圈首回绕连亮）")
    wrap = (
        (1, 0, 1, 0, 0, 1, 0, 1),  # 甲
        (0, 1, 0, 1, 0, 0, 0, 0),  # 乙（与甲互斥）
        (0, 0, 0, 0, 1, 1, 0, 0),  # 丙
        (0, 0, 0, 0, 0, 0, 0, 0),  # 丁
    )
    print(f"  甲序列环形最长连亮 = {cyclic_max_run(wrap[0])} 拍（上限 1）")
    violations = check_schedule(problem, list(wrap))
    for v in violations:
        print(f"  违规 -> {v}")
    assert any("甲" in v and "回绕" in v for v in violations)
    wrap_report = readback(problem, build(problem, list(wrap)).gif_bytes)
    assert not wrap_report.legal and any("甲" in v for v in wrap_report.violations)
    print("  -> 回读同样核出该违规，调度被拒绝")

    line("5. 对照 GIF：同显示但词条跨行（标准整幅 LZW）")
    frames_pixels = [
        [schedules[li][t] for li in range(4)] for t in range(8)
    ]
    standard_bytes = build_standard_gif(2, 2, frames_pixels)
    standard_path = os.path.join(OUT, "panel_2x2_crossrow.gif")
    with open(standard_path, "wb") as fh:
        fh.write(standard_bytes)
    print(f"  写出 {standard_path}（{len(standard_bytes)} 字节）")
    cross_report = readback(problem, standard_bytes)
    assert not cross_report.legal
    print(
        f"  灯板拒播 -> 首个拒播拍 {cross_report.reject_beat}、"
        f"行 {cross_report.reject_row}：{cross_report.reject_reason}"
    )
    parsed_cross = parse_gif(standard_bytes)
    for beat, frame in enumerate(parsed_cross.frames, 1):
        pixels = standard_decode(frame.data, 4, minimum=2)
        assert pixels == frames_pixels[beat - 1]
    print("  普通标准 LZW 解码：8 拍全部照旧还原，显示与灯板 GIF 完全相同")

    line("6. 3x2 灯板自验（含常亮灯与支路独占）")
    demo_3x2 = Problem(
        3,
        2,
        [
            Light("常", "X", None),
            Light("甲", "X", 1),
            Light("乙", "Y", 2),
            Light("丙", "Y", 2),
            Light("丁", "Z", 1),
            Light("戊", "Z", 2),
        ],
        [
            Frame(3 * BEAT_MS, frame_rgba([gray(255), gray(128), gray(191),
                                           gray(100, 81), gray(0, 0), gray(64)])),
            Frame(3 * BEAT_MS, frame_rgba([gray(255), gray(0, 0), gray(128),
                                           gray(191), gray(128), gray(0, 0)])),
        ],
    )
    sched_3x2 = solve(demo_3x2)
    show_schedules([l.name for l in demo_3x2.lights], sched_3x2, [(0, 3), (3, 6)])
    assert not check_schedule(demo_3x2, sched_3x2)
    gif_3x2 = build(demo_3x2, sched_3x2).gif_bytes
    report_3x2 = readback(demo_3x2, gif_3x2)
    assert report_3x2.legal, report_3x2.violations
    path_3x2 = os.path.join(OUT, "panel_3x2.gif")
    with open(path_3x2, "wb") as fh:
        fh.write(gif_3x2)
    print(f"  写出 {path_3x2}，回读合法，总差 = {report_3x2.total_deviation}")

    line("全部校样通过")
    for path in (panel_path, standard_path, path_3x2):
        print(f"  产物: {path}")


if __name__ == "__main__":
    main()
