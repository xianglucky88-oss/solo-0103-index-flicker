"""底图 + 透明角标 GIF 排期求解器。

时间模型：刻（1 刻 = 1/100 秒，与 GIF 延时单位一致）。
每路原件的每张图按序排进轮次；零停留图照排（同刻事件按通道、按原件顺序应用），
但不产生输出块。相邻同画面的区间合并为一个正停留块；每块全幅、自带色表，
处置 2，可从透明画布独立解出。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from itertools import product

from gifcodec import GifFrame, GifImage, MAX_DELAY, encode_gif

TICK_MAX = 100_000


class ScheduleError(Exception):
    def __init__(self, kind: str, message: str, details=None):
        super().__init__(message)
        self.kind = kind  # timing | protection | index | input
        self.details = details or {}


@dataclass(frozen=True)
class SourcePic:
    rgba: bytes          # 行优先 RGBA
    delay: int           # 刻；允许 0（零停留照做）
    width: int
    height: int

    def __post_init__(self):
        if len(self.rgba) != self.width * self.height * 4:
            raise ScheduleError("input", "原件 RGBA 长度与尺寸不符")
        if not (0 <= self.delay <= TICK_MAX):
            raise ScheduleError("input", f"原件停留 {self.delay} 越界（0..{TICK_MAX} 刻）")


@dataclass
class Channel:
    name: str
    pics: list[SourcePic]
    pass_starts: list[list[int]]   # 每遍的候选起点（至少一遍，每遍 1..5 个候选）

    def __post_init__(self):
        if not self.pics:
            raise ScheduleError("input", f"{self.name} 缺少原件")
        if not any(p.delay > 0 for p in self.pics):
            raise ScheduleError("input", f"{self.name} 至少需要一张正停留图")
        if not (1 <= len(self.pass_starts) <= 6):
            raise ScheduleError("input", f"{self.name} 遍数须在 1..6")
        for i, candidates in enumerate(self.pass_starts):
            if not (1 <= len(candidates) <= 5):
                raise ScheduleError("input", f"{self.name} 第 {i + 1} 遍候选起点数须在 1..5")
            for s in candidates:
                if not (0 <= s <= TICK_MAX):
                    raise ScheduleError("input", f"{self.name} 起点 {s} 越界")

    @property
    def round_length(self) -> int:
        return sum(p.delay for p in self.pics)

    @property
    def last_positive_index(self) -> int:
        return max(i for i, p in enumerate(self.pics) if p.delay > 0)


@dataclass
class BaseChannel(Channel):
    """底图通道：每张原件都是全幅画布。"""


@dataclass
class OverlayChannel(Channel):
    """角标通道：整数贴图位置，超画布部分裁掉。"""
    x: int = 0
    y: int = 0


@dataclass
class Protection:
    begin: int
    end: int
    cells: list[tuple[int, int]]  # 含首不含尾；空列表表示整幅所有格

    def __post_init__(self):
        if not (0 <= self.begin < self.end):
            raise ScheduleError("input", "保护时段须满足 begin < end")


@dataclass
class WorkOrder:
    width: int
    height: int
    total: int
    base: BaseChannel
    overlays: list[OverlayChannel]
    protections: list[Protection] = field(default_factory=list)
    loop: int | None = None  # 沿用原循环声明；None 不写 NETSCAPE 扩展

    def __post_init__(self):
        if not (1 <= self.width <= 65535 and 1 <= self.height <= 65535):
            raise ScheduleError("input", "画布尺寸非法")
        if not (1 <= self.total <= TICK_MAX):
            raise ScheduleError("input", f"总时长须在 1..{TICK_MAX} 刻")
        for p in self.base.pics:
            if (p.width, p.height) != (self.width, self.height):
                raise ScheduleError("input", "底图原件必须全幅")
        if not self.base.pass_starts:
            raise ScheduleError("input", "底图至少要播一遍并给起点")


# ---------------------------------------------------------------- 时间轴扫描

def _channel_events(channel: Channel, starts: list[int]):
    """返回 (同刻有序事件列表, 轮次 [(起点, 终点)], 冻结图索引)。"""
    events: list[tuple[int, int]] = []
    rounds: list[tuple[int, int]] = []
    for s in starts:
        t = s
        for i, pic in enumerate(channel.pics):
            events.append((t, i))
            t += pic.delay
        rounds.append((s, t))
    freeze_index = channel.last_positive_index
    events.append((rounds[-1][1], freeze_index))  # 轮后冻结末张正停留图
    return events, rounds, freeze_index


def _validate_rounds(order: WorkOrder, all_rounds):
    problems = []
    for name, rounds in all_rounds:
        for i, (s, e) in enumerate(rounds):
            if s < 0 or e > order.total:
                problems.append(f"{name} 第 {i + 1} 轮 [{s},{e}) 超出播出段 [0,{order.total})")
        for (s1, e1), (s2, e2) in zip(rounds, rounds[1:]):
            if e1 > s2:
                problems.append(f"{name} 相邻轮次重叠：[{s1},{e1}) 与 [{s2},{e2})")
    return problems


def _composite(order: WorkOrder, canvas: bytearray, overlay_states):
    """在给定画布上叠角标；overlay_states 为各路 (图索引或 None, 占位)。

    角标透明格保持透明（RGBA 清零），实色格覆底；超画布裁掉。
    """
    w, h = order.width, order.height
    for ch, (idx, _) in zip(order.overlays, overlay_states):
        if idx is None:
            continue  # 角标尚未开播：不绘制
        pic = ch.pics[idx]
        for sy in range(pic.height):
            ty = ch.y + sy
            if not (0 <= ty < h):
                continue
            for sx in range(pic.width):
                tx = ch.x + sx
                if not (0 <= tx < w):
                    continue  # 超画布裁掉
                off = (sy * pic.width + sx) * 4
                d = (ty * w + tx) * 4
                if pic.rgba[off + 3] == 0:
                    continue  # 角标透明格：露出底图当前页
                d = (ty * w + tx) * 4
                canvas[d:d + 4] = pic.rgba[off:off + 4]  # 实色覆底
    return bytes(canvas)


def _sweep(order: WorkOrder, base_starts, overlay_starts_list, include_overlays=True):
    """扫描事件，返回逻辑块列表 [(begin, end, rgba, 含角标实色)]。"""
    channels = [order.base] + (order.overlays if include_overlays else [])
    start_lists = [base_starts] + (overlay_starts_list if include_overlays else [])
    grouped: dict[int, list] = {}
    all_rounds = []
    for ch, starts in zip(channels, start_lists):
        events, rounds, freeze_idx = _channel_events(ch, starts)
        all_rounds.append((ch.name, rounds))
        for tick, idx in events:
            grouped.setdefault(tick, []).append((ch.name, idx, freeze_idx))
    timing_problems = _validate_rounds(order, all_rounds)
    if timing_problems:
        raise ScheduleError("timing", "轮次时序冲突", {"problems": timing_problems})

    current = {ch.name: None for ch in channels}  # None = 该路尚未开播（透明）
    ticks = sorted(set(grouped) | {0, order.total})
    blocks = []
    last_rgba = None
    block_start = None
    solid_flags = []

    def render_at():
        base_idx = current[order.base.name]
        if base_idx is None:
            canvas = bytearray(4 * order.width * order.height)  # 底图未开播：透明画布
        else:
            canvas = bytearray(order.base.pics[base_idx].rgba)
        if include_overlays:
            states = [(current[ch.name], None) for ch in order.overlays]
            rgba = _composite(order, canvas, states)
            solid = _has_solid_overlay(order, states)
        else:
            rgba = bytes(canvas)
            solid = False
        return rgba, solid

    for tick in ticks:
        for name, idx, _freeze in grouped.get(tick, []):
            current[name] = idx  # 同刻事件按通道/原件顺序依次应用，合并为更新后画面
        if tick >= order.total:
            break
        rgba, solid = render_at()
        if last_rgba is None:
            last_rgba, block_start, solid_flags = rgba, tick, [solid]
        elif rgba == last_rgba:
            solid_flags.append(solid)
        else:
            blocks.append((block_start, tick, last_rgba, any(solid_flags)))
            last_rgba, block_start, solid_flags = rgba, tick, [solid]
    if last_rgba is not None and block_start < order.total:
        blocks.append((block_start, order.total, last_rgba, any(solid_flags)))
    return blocks


def _has_solid_overlay(order: WorkOrder, states) -> bool:
    for ch, (idx, _) in zip(order.overlays, states):
        if idx is None:
            continue
        pic = ch.pics[idx]
        for sy in range(pic.height):
            if not (0 <= ch.y + sy < order.height):
                continue
            for sx in range(pic.width):
                if not (0 <= ch.x + sx < order.width):
                    continue
                if pic.rgba[(sy * pic.width + sx) * 4 + 3] != 0:
                    return True
    return False


def _color_table_size(rgba: bytes) -> int:
    entries = set()
    has_trans = False
    for i in range(0, len(rgba), 4):
        if rgba[i + 3] == 0:
            has_trans = True
        else:
            entries.add((rgba[i], rgba[i + 1], rgba[i + 2]))
    return len(entries) + (1 if has_trans else 0), has_trans


def _fits_gif_table(rgba: bytes) -> bool:
    """GIF 局部色表按 2 的幂分配且至少 2 位深；透明索引同样占表项。"""
    n, _ = _color_table_size(rgba)
    if n <= 2:
        return True
    return (n - 1).bit_length() <= 8  # 表深 2..8，即最多 256 项


def _check_index_capacity(blocks, where: str):
    bad = []
    for begin, end, rgba, _solid in blocks:
        size, _ = _color_table_size(rgba)
        if not _fits_gif_table(rgba):
            bad.append({"block": [begin, end], "entries": size})
    if bad:
        raise ScheduleError("index", f"{where}存在超过 256 项的色表块（透明索引占格冲突）",
                            {"blocks": bad})


def _check_protections(order: WorkOrder, merged_blocks, base_blocks):
    """保护时段含首不含尾：指定格的 RGB 与透明必须同单播底图。"""
    base_at = {}
    for begin, end, rgba, _ in base_blocks:
        for t in range(begin, end):
            base_at[t] = rgba
    violations = []
    w = order.width
    for prot in order.protections:
        cells = prot.cells or [(x, y) for y in range(order.height) for x in range(w)]
        for begin, end, rgba, _ in merged_blocks:
            lo = max(begin, prot.begin)
            hi = min(end, prot.end)
            if lo >= hi:
                continue
            ref = base_at[lo]
            for x, y in cells:
                k = (y * w + x) * 4
                if rgba[k:k + 4] != ref[k:k + 4]:
                    violations.append({
                        "window": [prot.begin, prot.end], "cell": [x, y],
                        "tick": lo,
                        "merged": tuple(rgba[k:k + 4]), "base": tuple(ref[k:k + 4]),
                    })
    if violations:
        raise ScheduleError("protection", "保护时段指定格与单播底图不一致",
                            {"violations": violations[:20]})


def _split_for_delay(blocks):
    """GIF 延时字段容量有限：超长块拆成多个物理帧（画面完全相同）。"""
    frames = []
    for begin, end, rgba, solid in blocks:
        remaining = end - begin
        while remaining > 0:
            d = min(remaining, MAX_DELAY)
            frames.append(GifFrame(delay=d, rgba=rgba))
            remaining -= d
    return frames


@dataclass
class ScheduleResult:
    base_starts: list[int]
    overlay_starts: list[list[int]]
    blocks: list
    frames: list[GifFrame]
    gif: bytes
    unicast_gif: bytes
    unicast_blocks: list
    loop: int | None

    @property
    def block_count(self) -> int:
        return len(self.blocks)

    @property
    def solid_block_count(self) -> int:
        return sum(1 for b in self.blocks if b[3])

    @property
    def physical_frame_count(self) -> int:
        return len(self.frames)

    @property
    def duration(self) -> int:
        return sum(f.delay for f in self.frames)


def _enumerate_start_space(order: WorkOrder):
    base_choices = [tuple(c) for c in order.base.pass_starts]
    overlay_choices = [[tuple(c) for c in ch.pass_starts] for ch in order.overlays]
    dims = base_choices + [s for ch in overlay_choices for s in ch]
    for combo in product(*dims):
        n_base = len(base_choices)
        base_starts = list(combo[:n_base])
        overlay_starts = []
        k = n_base
        for ch in overlay_choices:
            overlay_starts.append(list(combo[k:k + len(ch)]))
            k += len(ch)
        yield base_starts, overlay_starts


def solve(order: WorkOrder) -> ScheduleResult:
    # 单播底图：无角标、同规则合并与校验
    base_only_combos = product(*[tuple(c) for c in order.base.pass_starts])
    unicast = None
    first_timing = None
    for base_starts in base_only_combos:
        try:
            base_blocks = _sweep(order, list(base_starts), [], include_overlays=False)
        except ScheduleError as exc:
            if exc.kind == "timing" and first_timing is None:
                first_timing = exc
            continue
        _check_index_capacity(base_blocks, "单播底图")
        unicast = (list(base_starts), base_blocks)
        break
    if unicast is None:
        raise first_timing or ScheduleError("timing", "底图轮次无法落入播出段")
    best_base_starts, base_blocks = unicast

    failures = {"timing": [], "protection": [], "index": []}
    best = None
    best_key = None
    for base_starts, overlay_starts in _enumerate_start_space(order):
        try:
            blocks = _sweep(order, base_starts, overlay_starts, include_overlays=True)
            _check_index_capacity(blocks, "合成成品")
            _check_protections(order, blocks, base_blocks)
        except ScheduleError as exc:
            failures[exc.kind].append({
                "base": base_starts,
                "overlays": overlay_starts,
                "detail": exc.details,
            })
            continue
        key = (len(blocks), [s for seq in overlay_starts for s in seq], base_starts)
        if best_key is None or key < best_key:
            best_key = key
            best = (base_starts, overlay_starts, blocks)

    if best is None:
        if failures["timing"] and not failures["protection"] and not failures["index"]:
            kind = "timing"
        elif failures["index"] and not failures["protection"]:
            kind = "index"
        elif failures["protection"]:
            kind = "protection"
        else:
            kind = "timing"
        raise ScheduleError(
            kind, "无可行排期：轮次时序 / 保护 / 索引冲突",
            {"counts": {k: len(v) for k, v in failures.items()},
             "samples": {k: v[:3] for k, v in failures.items() if v}},
        )

    base_starts, overlay_starts, blocks = best
    frames = _split_for_delay(blocks)
    gif = encode_gif(GifImage(order.width, order.height, order.loop, frames))
    unicast_frames = _split_for_delay(base_blocks)
    unicast_gif = encode_gif(GifImage(order.width, order.height, order.loop, unicast_frames))
    return ScheduleResult(
        base_starts=base_starts,
        overlay_starts=overlay_starts,
        blocks=blocks,
        frames=frames,
        gif=gif,
        unicast_gif=unicast_gif,
        unicast_blocks=base_blocks,
        loop=order.loop,
    )
