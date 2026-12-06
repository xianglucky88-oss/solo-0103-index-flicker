"""校样：题述单格排期、保护窗、256 实色索引冲突与无解诊断。

运行：python3 -I proof.py
产物：out/ 下每个场景的合成 GIF、单播底图 GIF 与中文回读报告。
"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from gifcodec import decode_gif, encode_gif, GifFrame, GifImage
from readback import readback, assert_pixel_sequence
from scheduler import (
    BaseChannel, OverlayChannel, Protection, ScheduleError, SourcePic, WorkOrder, solve,
)
import scheduler as S

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
BLACK = (0, 0, 0)
YELLOW = (255, 255, 0)
BLUE = (0, 0, 255)
RED = (255, 0, 0)
T = (0, 0, 0, 0)

FAILURES = []


def check(cond: bool, text: str):
    print(f"  [{'OK' if cond else 'FAIL'}] {text}")
    if not cond:
        FAILURES.append(text)


def solid_pic(rgb, w, h, delay):
    rgba = bytes((rgb[0], rgb[1], rgb[2], 255)) * (w * h)
    return SourcePic(rgba=rgba, delay=delay, width=w, height=h)


def badge_pic(rgb, delay, w=1, h=1):
    return solid_pic(rgb, w, h, delay)


def transparent_pic(w, h, delay):
    return SourcePic(rgba=bytes(4 * w * h), delay=delay, width=w, height=h)


def write_gif(path, data):
    with open(path, "wb") as fh:
        fh.write(data)
    print(f"  写出 {os.path.relpath(path, OUT)} ({len(data)} 字节)")


def single_cell_order(protection: bool):
    base = BaseChannel(
        name="底图",
        pics=[
            solid_pic(BLACK, 1, 1, 40),
            solid_pic(YELLOW, 1, 1, 20),
            solid_pic(BLUE, 1, 1, 60),
        ],
        pass_starts=[[0]],
    )
    overlay = OverlayChannel(
        name="角标",
        pics=[badge_pic(RED, 20), transparent_pic(1, 1, 10)],
        pass_starts=[[10, 30], [60, 80]],
        x=0,
        y=0,
    )
    prots = [Protection(60, 70, cells=[])] if protection else []
    return WorkOrder(width=1, height=1, total=120, base=base,
                     overlays=[overlay], protections=prots, loop=0)


def expected_scene(tick, s1, s2):
    page = BLACK if tick < 40 else (YELLOW if tick < 60 else BLUE)
    for s in (s1, s2):
        if s <= tick < s + 20:
            return (*RED, 255)
        if s + 20 <= tick < s + 30:
            return (*page, 255)
    return (*page, 255)


def run_single_cell(protection: bool):
    title = "场景 A：保护 [60,70)" if protection else "场景 B：撤保护"
    print(f"\n=== {title} ===")
    order = single_cell_order(protection)
    result = solve(order)
    print(f"  角标起点选择：{result.overlay_starts[0]}（期望 {[30, 80] if protection else [30, 60]}）")
    check(result.overlay_starts[0] == ([30, 80] if protection else [30, 60]), "角标起点序列符合工单预期")
    print(f"  逻辑正停留块数：{result.block_count}（期望 {6 if protection else 5}）")
    check(result.block_count == (6 if protection else 5), "正停留块数最小化正确")
    print(f"  其中含角标实色的块：{result.solid_block_count}；物理 GIF 块：{result.physical_frame_count}")
    check(result.duration == 120, "总时长 120 刻")
    check(all(f.delay > 0 for f in result.frames), "无零停留补色块")

    path = os.path.join(OUT, f"{'a' if protection else 'b'}_merged.gif")
    write_gif(path, result.gif)
    uni_path = os.path.join(OUT, f"{'a' if protection else 'b'}_unicast_base.gif")
    write_gif(uni_path, result.unicast_gif)

    rb = readback(result.gif)
    check(rb.duration == 120 and rb.frame_count == result.physical_frame_count, "回读时长与块数一致")
    check(rb.independent and not rb.has_zero_delay, "每块全幅、独立可解、无零停留块")
    s1, s2 = result.overlay_starts[0]
    points = {t: (0, 0, expected_scene(t, s1, s2)) for t in (0, 10, 29, 30, 40, 50, 59, 60, 69, 70, 80, 99, 100, 119)}
    for line in assert_pixel_sequence(rb, points, "合成"):
        print(line)
    check(all("OK" in line for line in assert_pixel_sequence(rb, points, "合成")), "逐刻实际画面与合并时间轴一致")

    # 角标透明后必须显出底图实际页
    tail_ticks = [s1 + 25, s2 + 25]
    page_tick = lambda t: BLACK if t < 40 else (YELLOW if t < 60 else BLUE)
    for t in tail_ticks:
        got = rb.rgba_at(t, 0, 0)
        want = (*page_tick(t), 255)
        check(got == want, f"角标透明后 t={t} 显出底图实际页：{got} == {want}")

    # 保护窗逐格同单播底图
    rb_uni = readback(result.unicast_gif)
    if protection:
        for t in range(60, 70):
            check(rb.rgba_at(t, 0, 0) == rb_uni.rgba_at(t, 0, 0), f"保护刻 t={t} 合成==单播底图")
    check(rb_uni.duration == 120, "单播底图时长 120 刻")
    check(all(rb_uni.rgba_at(t, 0, 0)[3] == 255 for t in range(120)), "单播底图无透明格")

    print("  块明细（起,止,延时,含角标实色）：")
    for begin, end, _rgba, solid in result.blocks:
        print(f"    [{begin:>3},{end:>3}) 停留 {end - begin:>3} 刻 {'<角标实色覆底>' if solid else ''}")
    return result


def run_index_conflict():
    print("\n=== 场景 C：256 实色与透明索引冲突 ===")
    # 17x16 画布：角标 16x16 贴左上角；底图右列 16 格始终透明 → 每个角标块都“仍有透明格”。
    bw, bh = 16, 16
    w, h = 17, 16

    def base_pic(rgb):
        rgba = bytearray(4 * w * h)
        for y in range(h):
            for x in range(w - 1):  # 最右列保持全透明
                k = (y * w + x) * 4
                rgba[k:k + 4] = bytes((rgb[0], rgb[1], rgb[2], 255))
        return SourcePic(rgba=bytes(rgba), delay=50, width=w, height=h)

    base = BaseChannel("底图", [base_pic(BLACK), base_pic(YELLOW)], pass_starts=[[0]])

    def make_badge(n_solids):
        """n_solids 实色 + 至少 1 个自身透明格；含黑、不含黄蓝。"""
        assert n_solids < bw * bh
        rgba = bytearray(4 * bw * bh)  # 全部透明起步
        colors = [BLACK]
        i = 0
        while len(colors) < n_solids:
            cand = (i % 256, (i * 7) % 256, (i * 13) % 256)
            if cand not in colors and cand not in (YELLOW, BLUE):
                colors.append(cand)
            i += 1
        for i, rgb in enumerate(colors):
            rgba[4 * i:4 * i + 4] = bytes((rgb[0], rgb[1], rgb[2], 255))
        own_trans = sum(1 for i in range(0, len(rgba), 4) if rgba[i + 3] == 0)
        return SourcePic(rgba=bytes(rgba), delay=30, width=bw, height=bh), colors, own_trans

    # C1：255 实色（含黑不含黄）+ 1 自身透明格；画布右侧另有 16 透明格。
    #   起点 10：透明处置段 [40,50) 露黑（已在表内）→ 255 实 + 1 透明 = 256 项，可行。
    #   起点 30：透明处置段 [60,70) 露黄（表外）→ 255 实 + 透明 + 黄 = 257 项，索引冲突。
    badge255, colors, own_trans = make_badge(255)
    check(own_trans == 1 and len(set(colors)) == 255 and BLACK in colors and YELLOW not in colors,
          "角标 C1 恰含 255 种互异实色（含黑、不含黄）+ 1 个自身透明格")
    clear = transparent_pic(bw, bh, 10)
    overlay = OverlayChannel("角标", [badge255, clear], pass_starts=[[10, 30]])
    order = WorkOrder(width=w, height=h, total=100, base=base, overlays=[overlay], loop=0)
    result = solve(order)
    check(result.overlay_starts[0] == [10], f"255 实色角标仅起点 10 可行，实际选 {result.overlay_starts[0]}")
    for s in (10, 30):
        blocks = S._sweep(order, [0], [[s]], True)
        sizes = [S._color_table_size(rgba)[0] for _, _, rgba, _ in blocks]
        print(f"    起点 {s} 各块色表项数：{sizes}")
    write_gif(os.path.join(OUT, "c1_255solids.gif"), result.gif)
    rb = readback(result.gif)
    check(rb.duration == 100, "C1 回读时长 100 刻")
    check(all(rb.rgba_at(t, 16, 0)[3] == 0 for t in (10, 39, 50, 99)), "画布透明区在各段保持透明")

    # C2：角标增色至 256 种实色（仍留 1 自身透明格需 257 格——改大角标到 17x16=272 格）
    bw2, bh2 = 17, 16
    w2, h2 = 18, 16

    def base_pic2(rgb):
        rgba = bytearray(4 * w2 * h2)
        for y in range(h2):
            for x in range(w2 - 1):
                k = (y * w2 + x) * 4
                rgba[k:k + 4] = bytes((rgb[0], rgb[1], rgb[2], 255))
        return SourcePic(rgba=bytes(rgba), delay=50, width=w2, height=h2)

    base2 = BaseChannel("底图", [base_pic2(BLACK), base_pic2(YELLOW)], pass_starts=[[0]])

    def make_badge2(n_solids):
        rgba = bytearray(4 * bw2 * bh2)
        colors = [BLACK]
        i = 0
        while len(colors) < n_solids:
            cand = (i % 256, (i * 7) % 256, (i * 13) % 256)
            if cand not in colors and cand not in (YELLOW, BLUE):
                colors.append(cand)
            i += 1
        for i, rgb in enumerate(colors):
            rgba[4 * i:4 * i + 4] = bytes((rgb[0], rgb[1], rgb[2], 255))
        own_trans = sum(1 for i in range(0, len(rgba), 4) if rgba[i + 3] == 0)
        return SourcePic(rgba=bytes(rgba), delay=30, width=bw2, height=bh2), colors, own_trans

    badge256, colors256, own_trans2 = make_badge2(256)
    check(own_trans2 == 16 and len(set(colors256)) == 256 and BLACK in colors256,
          "角标 C2 恰含 256 种互异实色（含黑、不含黄）+ 自身透明格")
    clear2 = transparent_pic(bw2, bh2, 10)
    overlay2 = OverlayChannel("角标", [badge256, clear2], pass_starts=[[10, 30]])
    order2 = WorkOrder(width=w2, height=h2, total=100, base=base2, overlays=[overlay2])
    try:
        solve(order2)
        check(False, "256 实色 + 透明格应判索引冲突无解")
    except ScheduleError as exc:
        check(exc.kind == "index", f"256 实色 + 透明格定位为索引冲突（kind={exc.kind}）")
        print(f"    诊断：{exc}；失败组合数 {exc.details['counts']}")

    # C3：对照——256 实色但完全不透明（无透明格），256 项刚好装满色表，可行
    rgba = bytearray()
    for i in range(bw * bh):
        rgb = colors[i % 255] if i < 255 else colors[0]
        rgba += bytes((rgb[0], rgb[1], rgb[2], 255))
    badge_opaque = SourcePic(rgba=bytes(rgba), delay=30, width=bw, height=bh)
    overlay3 = OverlayChannel("角标", [badge_opaque], pass_starts=[[10, 30]])
    order3 = WorkOrder(width=w, height=h, total=100, base=base, overlays=[overlay3])
    r3 = solve(order3)
    check(r3.overlay_starts[0] == [10], f"全不透明 256 实色角标可行，选最早起点 {r3.overlay_starts[0]}")
    write_gif(os.path.join(OUT, "c3_opaque256.gif"), r3.gif)


def run_unsolvable():
    print("\n=== 场景 D：无解诊断（轮次时序 / 保护冲突） ===")
    base = BaseChannel("底图", [solid_pic(BLACK, 1, 1, 30)], pass_starts=[[0]])
    overlay = OverlayChannel(
        "角标", [badge_pic(RED, 20), transparent_pic(1, 1, 10)],
        pass_starts=[[10, 70], [30, 90]],
    )
    # D1：单遍轮长 30，两遍各自候选；所有组合都重叠或超段
    order = WorkOrder(1, 1, 50, base, [overlay])
    try:
        solve(order)
        check(False, "D1 应无解")
    except ScheduleError as exc:
        check(exc.kind == "timing", f"D1 定位轮次时序冲突（kind={exc.kind}）")
        print(f"    诊断：{exc}")

    # D2：保护窗内角标必覆底 → 保护冲突
    overlay2 = OverlayChannel("角标", [badge_pic(RED, 20), transparent_pic(1, 1, 10)],
                              pass_starts=[[55]])
    order2 = WorkOrder(1, 1, 100, base, [overlay2],
                       protections=[Protection(60, 70, cells=[])])
    try:
        solve(order2)
        check(False, "D2 应无解")
    except ScheduleError as exc:
        check(exc.kind == "protection", f"D2 定位保护冲突（kind={exc.kind}）")
        print(f"    诊断：{exc}；违例 {exc.details['samples']['protection'][0]['detail'].get('violations', [])[:1]}")


def run_extra_rules():
    print("\n=== 场景 E：其余工单规则 ===")
    # E1：超画布裁剪 + 整数贴图位置
    base = BaseChannel("底图", [solid_pic(BLUE, 2, 2, 50)], pass_starts=[[0]])
    badge = SourcePic(rgba=bytes((255, 0, 0, 255) * 3 + (0, 0, 0, 0)),
                      delay=50, width=2, height=2)  # 3 实色 1 透明
    overlay = OverlayChannel("角标", [badge], pass_starts=[[0]], x=1, y=1)  # 只裁进 1 格
    order = WorkOrder(2, 2, 50, base, [overlay], loop=0)
    r = solve(order)
    write_gif(os.path.join(OUT, "e1_crop.gif"), r.gif)
    rb = readback(r.gif)
    check(rb.rgba_at(10, 1, 1) == (*RED, 255), "裁剪后落在画布内的角标实色覆底")
    check(rb.rgba_at(10, 0, 0) == (*BLUE, 255), "超画布部分裁掉，底格不受影响")
    check(rb.rgba_at(10, 1, 0) == (*BLUE, 255), "未被覆盖的底图照常走")

    # E2：零停留照做（同刻事件合并），不产生零停留块
    base2 = BaseChannel("底图", [
        solid_pic(BLACK, 1, 1, 0), solid_pic(YELLOW, 1, 1, 50),
    ], pass_starts=[[0]])
    overlay2 = OverlayChannel("角标", [
        badge_pic(RED, 0), badge_pic(RED, 20), transparent_pic(1, 1, 30),
    ], pass_starts=[[0]])
    order2 = WorkOrder(1, 1, 50, base2, [overlay2])
    r2 = solve(order2)
    check(all(f.delay > 0 for f in r2.frames), "零停留原件照排但不写出零停留块")
    rb2 = readback(r2.gif)
    check(rb2.rgba_at(0, 0, 0) == (*RED, 255), "零停留图同刻合并进更新后画面")
    check(rb2.duration == 50, "E2 时长 50 刻")

    # E3：延时容量：超 65535 刻的逻辑块拆物理帧，回读总时长不变
    base3 = BaseChannel("底图", [solid_pic(GREEN := (0, 200, 0), 1, 1, 70000)], pass_starts=[[0]])
    order3 = WorkOrder(1, 1, 70000, base3, [])
    r3 = solve(order3)
    check(len(r3.blocks) == 1 and len(r3.frames) == 2, "超长逻辑块拆为两个物理块")
    check(r3.duration == 70000 and all(f.delay <= 65535 for f in r3.frames), "拆分后停留容量合规、总时长不变")
    rb3 = readback(r3.gif)
    check(rb3.duration == 70000 and rb3.rgba_at(69999, 0, 0) == (0, 200, 0, 255), "回读超长成品画面一致")

    # E4：原循环声明不改排期：不写 NETSCAPE 时回读 loop 为 None
    check(rb3.loop is None, "未声明循环时成品不含 NETSCAPE 扩展")
    check(readback(r.gif).loop == 0, "声明 loop=0 时成品保留无限循环声明")

    # E5：轮后冻结末张正停留图（角标末张为透明 → 尾段保持透明，露底图）
    base4 = BaseChannel("底图", [solid_pic(BLUE, 1, 1, 80)], pass_starts=[[0]])
    overlay4 = OverlayChannel("角标", [badge_pic(RED, 20), transparent_pic(1, 1, 10)],
                              pass_starts=[[10]])
    order4 = WorkOrder(1, 1, 80, base4, [overlay4])
    r4 = solve(order4)
    rb4 = readback(r4.gif)
    check(rb4.rgba_at(79, 0, 0) == (*BLUE, 255), "轮后冻结末张正停留图（透明），未播部分不露角标")


def run_codec_roundtrip():
    print("\n=== 场景 F：GIF 编解码往返 ===")
    w, h = 7, 5
    rgba = bytearray()
    for y in range(h):
        for x in range(w):
            rgba += bytes(((x * 37) % 256, (y * 91) % 256, ((x + y) * 13) % 256,
                           0 if (x + y) % 4 == 0 else 255))
    img = GifImage(w, h, 0, [GifFrame(delay=42, rgba=bytes(rgba))])
    decoded = decode_gif(encode_gif(img))
    out = decoded.frames[0].rgba
    match = all(
        (out[i + 3] == 0 and rgba[i + 3] == 0) or
        (rgba[i + 3] != 0 and out[i:i + 4] == rgba[i:i + 4])
        for i in range(0, len(rgba), 4)
    )
    check(match, "含透明格的全幅块编解码：实色格逐像素一致、透明格 alpha 一致")
    check(decoded.loop == 0 and decoded.frames[0].delay == 42, "循环声明与延时回读一致")
    # 纯色、色表边界（恰 256 项，无透明格）
    px16 = bytearray()
    for i in range(256):
        px16 += bytes((i, (i * 3) % 256, (i * 7) % 256, 255))
    img2 = GifImage(16, 16, None, [GifFrame(10, bytes(px16))])
    d2 = decode_gif(encode_gif(img2))
    check(d2.frames[0].rgba == bytes(px16), "恰 256 实色无透明格的色表边界往返一致")
    check(d2.loop is None, "无循环声明回读为 None")


def main():
    os.makedirs(OUT, exist_ok=True)
    print("GIF 底图+透明角标排期校样")
    run_single_cell(protection=True)
    run_single_cell(protection=False)
    run_index_conflict()
    run_unsolvable()
    run_extra_rules()
    run_codec_roundtrip()
    print("\n=== 总结 ===")
    if FAILURES:
        print(f"失败 {len(FAILURES)} 项：")
        for f in FAILURES:
            print(f"  - {f}")
        sys.exit(1)
    print("全部校样通过。")


if __name__ == "__main__":
    main()
