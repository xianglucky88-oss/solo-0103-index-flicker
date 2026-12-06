"""穷举对照：独立暴力枚举所有起点组合，校验求解器最优性与关键语义。"""
from __future__ import annotations

import itertools
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from proof import (
    BLACK, BLUE, RED, YELLOW, badge_pic, solid_pic, transparent_pic, check, FAILURES,
)
from scheduler import (
    BaseChannel, OverlayChannel, ScheduleError, SourcePic, WorkOrder, solve,
)
import scheduler as S


def brute_feasible(order: WorkOrder):
    """独立枚举：返回 (可行组合, 块数) 列表，不依赖 solve 的筛选路径。"""
    base_choices = [tuple(c) for c in order.base.pass_starts]
    ov_choices = [[tuple(c) for c in ch.pass_starts] for ch in order.overlays]
    dims = base_choices + [c for ch in ov_choices for c in ch]
    out = []
    for combo in itertools.product(*dims):
        nb = len(base_choices)
        base_starts = list(combo[:nb])
        ov_starts, k = [], nb
        for ch in ov_choices:
            ov_starts.append(list(combo[k:k + len(ch)]))
            k += len(ch)
        try:
            blocks = S._sweep(order, base_starts, ov_starts, True)
            S._check_index_capacity(blocks, "暴力枚举")
            S._check_protections(order, blocks, S._sweep(order, base_starts, [], False))
        except ScheduleError:
            continue
        key = (len(blocks), [s for seq in ov_starts for s in seq], base_starts)
        out.append((key, base_starts, ov_starts, len(blocks)))
    return out


def test_single_cell_optimal(protection: bool):
    tag = "保护[60,70)" if protection else "撤保护"
    print(f"\n=== 穷举最优性：单格 {tag} ===")
    base = BaseChannel("底图", [
        solid_pic(BLACK, 1, 1, 40), solid_pic(YELLOW, 1, 1, 20), solid_pic(BLUE, 1, 1, 60),
    ], pass_starts=[[0]])
    ov = OverlayChannel("角标", [badge_pic(RED, 20), transparent_pic(1, 1, 10)],
                        pass_starts=[[10, 30], [60, 80]])
    prots = [S.Protection(60, 70, cells=[])] if protection else []
    order = WorkOrder(1, 1, 120, base, [ov], protections=prots)
    feasible = brute_feasible(order)
    print(f"  可行组合数：{len(feasible)}")
    for key, bs, os_, n in sorted(feasible):
        print(f"    起点 {os_[0]} -> {n} 块")
    result = solve(order)
    best_key = min(k for k, *_ in feasible)
    check(result.block_count == best_key[0], f"{tag} 求解器块数 {result.block_count} == 暴力最优 {best_key[0]}")
    flat = [s for seq in result.overlay_starts for s in seq]
    check(flat == best_key[1], f"{tag} 同分起点序列 {flat} == 暴力最早 {best_key[1]}")


def test_multi_channel():
    print("\n=== 多通道 + 轮后冻结 + 同刻合并 ===")
    base = BaseChannel("底图", [solid_pic(BLACK, 2, 2, 60)], pass_starts=[[0]])
    r = OverlayChannel("红标", [badge_pic(RED, 20), transparent_pic(1, 1, 10)],
                       pass_starts=[[5]], x=0, y=0)
    g = OverlayChannel("绿标", [badge_pic((0, 255, 0), 20), transparent_pic(1, 1, 10)],
                       pass_starts=[[5]], x=1, y=1)
    order = WorkOrder(2, 2, 60, base, [r, g])
    res = solve(order)
    print(f"  块数 {res.block_count}，明细：")
    for b, e, rgba, solid in res.blocks:
        print(f"    [{b},{e}) solid={solid}")
    check(res.block_count == 3, "两路同刻事件合并：红段/透明段/底图段共 3 块")
    from readback import readback
    decoded = readback(res.gif)
    check(decoded.rgba_at(50, 0, 0) == (*BLACK, 255), "轮后冻结透明图，底图照常显示")
    check(decoded.rgba_at(10, 0, 0) == (*RED, 255), "同刻红标覆底")
    check(decoded.rgba_at(10, 1, 1) == (0, 255, 0, 255), "同刻绿标覆底，两路互不遮挡各自格")


def test_no_overlap_and_segment_bounds():
    print("\n=== 轮次不重叠 / 落段 / 无解定位 ===")
    base = BaseChannel("底图", [solid_pic(BLACK, 1, 1, 100)], pass_starts=[[0]])
    # 轮长 30；段长 100，候选都满足落段，但任两遍组合都重叠（第二遍最早 50 < 第一遍最晚 40+30=70）
    ov = OverlayChannel("角标", [badge_pic(RED, 20), transparent_pic(1, 1, 10)],
                        pass_starts=[[40, 60], [50, 80]])
    order = WorkOrder(1, 1, 100, base, [ov])
    try:
        solve(order)
        check(False, "应无解")
    except ScheduleError as exc:
        check(exc.kind == "timing", f"定位时序冲突 kind={exc.kind}")
        print(f"    {exc.details['counts']}")


def test_zero_hold_same_tick():
    print("\n=== 零停留照做 + 同刻合并 ===")
    base = BaseChannel("底图", [
        SourcePic(bytes((0, 0, 0, 255)), 0, 1, 1),
        solid_pic(YELLOW, 1, 1, 40),
    ], pass_starts=[[0]])
    ov = OverlayChannel("角标", [
        badge_pic(RED, 0), badge_pic(RED, 15), transparent_pic(1, 1, 25),
    ], pass_starts=[[0]])
    order = WorkOrder(1, 1, 40, base, [ov])
    res = solve(order)
    check(all(f.delay > 0 for f in res.frames), "零停留不产生物理块")
    from readback import readback
    rb = readback(res.gif)
    check(rb.rgba_at(0, 0, 0) == (*RED, 255), "零停留红图同刻并入首块")
    check(rb.duration == 40, "时长守恒 40 刻")


def main():
    test_single_cell_optimal(True)
    test_single_cell_optimal(False)
    test_multi_channel()
    test_no_overlap_and_segment_bounds()
    test_zero_hold_same_tick()
    print("\n=== 穷举对照总结 ===")
    if FAILURES:
        print(f"失败 {len(FAILURES)}：{FAILURES}")
        sys.exit(1)
    print("全部穷举对照通过。")


if __name__ == "__main__":
    main()
