"""最优亮灯调度求解。

每盏灯每拍只有亮/灭两种状态，需要同时满足：
  1. 目标亮度为零的拍必须灭（目标零全段灭）；
  2. 环形连续亮拍数不超过该灯上限（常亮灯无上限），跨换画与圈末一并计入；
  3. 同一支路同一拍至多一盏灯亮。
目标是最小化
      Σ_灯 Σ_画 |该灯该画实际亮拍数 - 目标亮度 × 该画拍数|
全程使用 Fraction，保留精度，同分按字典序任选（确定性）。
"""

from fractions import Fraction
from itertools import product

from .model import Frame, Light, Problem, frame_beat_ranges, target_brightness

ZERO = Fraction(0)


def per_beat_targets(problem: Problem, light_index: int) -> list[Fraction]:
    """逐拍目标亮度（同一画内各拍相等）。"""
    values: list[Fraction] = []
    for fi, frame in enumerate(problem.frames):
        r, _g, _b, a = problem.cell_rgba(fi, light_index)
        values.extend([target_brightness(r, a)] * (frame.duration_ms // 20))
    return values


def frame_frame_ons(schedule: tuple[int, ...], ranges: list[tuple[int, int]]) -> list[int]:
    return [sum(schedule[s:e]) for s, e in ranges]


def cyclic_max_run(schedule: tuple[int, ...]) -> int:
    """环形序列中最长连续 1 的长度（圈末接圈首回绕）。"""
    n = len(schedule)
    if all(schedule):
        return n
    best = run = 0
    for i in range(2 * n):
        if schedule[i % n] == 1:
            run += 1
            best = max(best, run)
        else:
            run = 0
    return best


def feasible_for_light(schedule: tuple[int, ...], light: Light, targets: list[Fraction]) -> bool:
    for bit, target in zip(schedule, targets):
        if target == 0 and bit != 0:
            return False
    if light.max_run is not None and cyclic_max_run(schedule) > light.max_run:
        return False
    return True


def light_cost(schedule: tuple[int, ...], targets: list[Fraction], ranges: list[tuple[int, int]]) -> Fraction:
    total = ZERO
    for s, e in ranges:
        target_ons = sum(targets[s:e], ZERO)
        total += abs(Fraction(sum(schedule[s:e])) - target_ons)
    return total


def check_schedule(
    problem: Problem,
    schedules: list[tuple[int, ...]],
) -> list[str]:
    """用实际亮灭核对全部硬约束，返回违规说明列表（空列表表示合法）。"""
    ranges = []
    start = 0
    for frame in problem.frames:
        beats = frame.duration_ms // 20
        ranges.append((start, start + beats))
        start += beats

    violations: list[str] = []
    for li, (light, schedule) in enumerate(zip(problem.lights, schedules)):
        if len(schedule) != problem.total_beats:
            violations.append(f"灯 {light.name} 排了 {len(schedule)} 拍，应为 {problem.total_beats} 拍")
            continue
        targets = per_beat_targets(problem, li)
        for t, (bit, target) in enumerate(zip(schedule, targets)):
            if target == 0 and bit != 0:
                violations.append(f"灯 {light.name} 第 {t + 1} 拍目标为零却亮")
        if light.max_run is not None and cyclic_max_run(schedule) > light.max_run:
            violations.append(
                f"灯 {light.name} 环形连续亮 {cyclic_max_run(schedule)} 拍，"
                f"超过上限 {light.max_run}（含跨换画/圈末回绕）"
            )

    branches: dict[str, list[Light]] = {}
    for light in problem.lights:
        branches.setdefault(light.branch, []).append(light)
    name_index = {light.name: i for i, light in enumerate(problem.lights)}
    for branch, members in branches.items():
        for t in range(problem.total_beats):
            lit = [m.name for m in members if schedules[name_index[m.name]][t] == 1]
            if len(lit) > 1:
                violations.append(f"支路 {branch} 第 {t + 1} 拍同时亮 {len(lit)} 灯：{lit}")
    return violations


def total_deviation(
    problem: Problem, schedules: list[tuple[int, ...]]
) -> Fraction:
    ranges = []
    start = 0
    for frame in problem.frames:
        beats = frame.duration_ms // 20
        ranges.append((start, start + beats))
        start += beats
    total = ZERO
    for li, schedule in enumerate(schedules):
        total += light_cost(schedule, per_beat_targets(problem, li), ranges)
    return total


def solve(problem: Problem) -> list[tuple[int, ...]]:
    """返回总差最小的逐灯拍序列（0=灭，1=亮），同分确定性任选。"""
    t = problem.total_beats
    ranges = frame_beat_ranges(problem)

    branches: dict[str, list[int]] = {}
    for li, light in enumerate(problem.lights):
        branches.setdefault(light.branch, []).append(li)

    answer: list[tuple[int, ...] | None] = [None] * len(problem.lights)

    for branch, member_indices in branches.items():
        options_per_light = []
        for li in member_indices:
            light = problem.lights[li]
            targets = per_beat_targets(problem, li)
            opts = []
            for bits in product((0, 1), repeat=t):
                if feasible_for_light(bits, light, targets):
                    opts.append((bits, light_cost(bits, targets, ranges)))
            if not opts:
                raise RuntimeError(f"灯 {light.name} 无可行排法")
            opts.sort(key=lambda item: (item[1], item[0]))
            options_per_light.append(opts)

        best_combo = None
        best_cost = None

        def dfs(pos: int, occupied: tuple[bool, ...], chosen: list, cost: Fraction) -> None:
            nonlocal best_combo, best_cost
            if best_cost is not None and cost > best_cost:
                return
            if pos == len(member_indices):
                key = tuple(s[0] for s in chosen)
                if best_cost is None or cost < best_cost or (cost == best_cost and key < tuple(s[0] for s in best_combo[0])):
                    best_cost = cost
                    best_combo = (list(chosen),)
                return
            for bits, light_c in options_per_light[pos]:
                if any(occupied[k] and bits[k] for k in range(t)):
                    continue
                next_occupied = tuple(occupied[k] or bits[k] for k in range(t))
                chosen.append((bits, light_c))
                dfs(pos + 1, next_occupied, chosen, cost + light_c)
                chosen.pop()

        dfs(0, (False,) * t, [], ZERO)
        if best_combo is None:
            raise RuntimeError(f"支路 {branch} 内无可行组合（同拍支路容量冲突）")
        for li, (bits, _c) in zip(member_indices, best_combo[0]):
            answer[li] = bits

    return [s for s in answer if s is not None]
