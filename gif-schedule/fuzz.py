"""随机模糊：LZW 往返、全幅独立解码、排期时间轴不变量。"""
from __future__ import annotations

import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from gifcodec import GifFrame, GifImage, decode_gif, encode_gif, lzw_compress, lzw_decompress
from proof import FAILURES, check, solid_pic, transparent_pic, badge_pic, RED
from readback import readback
from scheduler import BaseChannel, OverlayChannel, ScheduleError, WorkOrder, solve

random.seed(20261206)


def fuzz_lzw():
    print("=== LZW 随机往返 ===")
    for trial in range(300):
        min_size = random.choice((2, 3, 4, 5, 7, 8))
        n = random.randint(1, 2000)
        pixels = bytes(random.randrange(1 << min_size) for _ in range(n))
        back = bytes(lzw_decompress(lzw_compress(pixels, min_size), min_size, n))
        if back != pixels:
            check(False, f"trial {trial} min_size={min_size} n={n} 往返不一致")
            return
    check(True, "300 组随机 LZW（含 2/8 位深、字典重置路径）往返一致")


def fuzz_gif_roundtrip():
    print("=== 随机全幅 GIF 往返 ===")
    for trial in range(60):
        w = random.randint(1, 12)
        h = random.randint(1, 12)
        palette_n = random.randint(1, 256)
        pal = [(random.randrange(256), random.randrange(256), random.randrange(256)) for _ in range(palette_n)]
        frames = []
        for _ in range(random.randint(1, 4)):
            rgba = bytearray()
            for _ in range(w * h):
                if random.random() < 0.2:
                    rgba += bytes((0, 0, 0, 0))
                else:
                    rgba += bytes((*random.choice(pal), 255))
            frames.append(GifFrame(delay=random.randint(1, 400), rgba=bytes(rgba)))
        loop = random.choice([None, 0, 3])
        decoded = decode_gif(encode_gif(GifImage(w, h, loop, frames)))
        ok = decoded.loop == loop and len(decoded.frames) == len(frames)
        for f0, f1 in zip(frames, decoded.frames):
            ok &= f0.delay == f1.delay
            for i in range(0, len(f0.rgba), 4):
                if f0.rgba[i + 3] == 0:
                    ok &= f1.rgba[i + 3] == 0
                else:
                    ok &= f1.rgba[i:i + 4] == f0.rgba[i:i + 4]
        if not ok:
            check(False, f"trial {trial} GIF 往返失败")
            return
    check(True, "60 组随机多帧 GIF（透明/无循环/loop=0/loop=3）往返一致")


def fuzz_schedule_invariants():
    print("=== 随机排期不变量 ===")
    solved = unsolved = 0
    for trial in range(120):
        w = h = random.randint(1, 4)
        total = random.randint(40, 200)
        base_pics = [solid_pic(
            (random.randrange(256), random.randrange(256), random.randrange(256)), w, h,
            random.randint(10, 40)) for _ in range(random.randint(1, 3))]
        round_len = sum(p.delay for p in base_pics)
        base_start = random.randint(0, max(0, total - round_len))
        base = BaseChannel("底图", base_pics, pass_starts=[[base_start]])
        overlays = []
        for c in range(random.randint(0, 2)):
            opics = []
            for _ in range(random.randint(1, 3)):
                if random.random() < 0.3:
                    opics.append(transparent_pic(w, h, random.randint(5, 20)))
                else:
                    opics.append(badge_pic(
                        (random.randrange(256), random.randrange(256), random.randrange(256)),
                        random.randint(5, 20), w, h))
            if not any(p.delay > 0 for p in opics):
                opics[0] = badge_pic(RED, 10, w, h)
            olen = sum(p.delay for p in opics)
            n_passes = random.randint(1, 3)
            starts = []
            for k in range(n_passes):
                cand = sorted({random.randint(0, max(0, total - olen)) for _ in range(random.randint(1, 4))})
                starts.append(cand)
            overlays.append(OverlayChannel(f"角标{c}", opics, pass_starts=starts,
                                           x=random.randint(-1, 1), y=random.randint(-1, 1)))
        order = WorkOrder(w, h, total, base, overlays)
        try:
            res = solve(order)
        except ScheduleError as exc:
            if exc.kind not in ("timing", "protection", "index"):
                check(False, f"trial {trial} 异常分类非法 {exc.kind}")
                return
            unsolved += 1
            continue  # 随机候选点导致的合法无解
        except Exception as exc:  # noqa: BLE001
            check(False, f"trial {trial} 意外异常 {exc!r}")
            return
        # 不变量
        solved += 1
        if sum(f.delay for f in res.frames) != total:
            check(False, f"trial {trial} 时长不守恒")
            return
        if any(f.delay == 0 for f in res.frames):
            check(False, f"trial {trial} 出现零停留块")
            return
        if any(len(f.rgba) != w * h * 4 for f in res.frames):
            check(False, f"trial {trial} 块非全幅")
            return
        rb = readback(res.gif)
        if rb.duration != total or not rb.independent:
            check(False, f"trial {trial} 回读不变量失败")
            return
        # 块数等于逻辑块数（除非有超 65535 拆分，本随机用例不会触发）
        if rb.frame_count != res.block_count:
            check(False, f"trial {trial} 物理块数异常")
            return
    check(True, f"120 组随机工单（{solved} 组有解、{unsolved} 组合法无解）：有解者时长守恒、无零停留块、全幅独立、回读一致")


def main():
    fuzz_lzw()
    fuzz_gif_roundtrip()
    fuzz_schedule_invariants()
    print("\n=== 模糊总结 ===")
    if FAILURES:
        print(f"失败 {FAILURES}")
        sys.exit(1)
    print("全部模糊测试通过。")


if __name__ == "__main__":
    main()
