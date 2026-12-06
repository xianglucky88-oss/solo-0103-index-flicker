#!/usr/bin/env python3
"""码流违规注入：验证回读能定位首个拒播拍与行。"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from lpanel import build, build_standard_gif  # noqa: E402
from lpanel.gifio import parse_gif  # noqa: E402
from lpanel.lzw import BitWriter, CodeReject, panel_decode, panel_encode  # noqa: E402
from tools.demo import build_proof_problem  # noqa: E402


def expect_reject(data, width, height, beat, row_part=None):
    try:
        panel_decode(data, width, height, minimum=2, beat=beat)
    except CodeReject as exc:
        assert exc.beat == beat, (exc.beat, beat)
        if row_part is not None:
            assert row_part in exc.reason or exc.row == row_part, exc
        return exc
    raise AssertionError("应当拒播但通过了")


def main() -> None:
    problem = build_proof_problem()
    result = build(problem)
    parsed = parse_gif(result.gif_bytes)
    beat1 = parsed.frames[0].data

    # 1. 行内插入额外清表码（手工拼一个含行内 CLEAR 的流）
    good_rows = panel_decode(beat1, 2, 2, minimum=2, beat=1)
    bw = BitWriter()
    clear, end = 4, 5
    bw.append(clear, 3)  # 行1 清表
    bw.append(good_rows[0][0], 3)
    bw.append(good_rows[0][1], 3)
    bw.align()
    bw.append(clear, 3)  # 行2 清表
    bw.append(clear, 3)  # 行内又清表 -> 违规
    bw.append(good_rows[1][0], 3)
    bw.append(good_rows[1][1], 3)
    bw.align()
    bw.append(end, 3)
    bw.align()
    rej = expect_reject(bw.bytes(), 2, 2, beat=1)
    print(f"行内清表 -> 拍 {rej.beat} 行 {rej.row}：{rej.reason}")
    assert rej.row == 2

    # 2. 缺少结束码
    truncated = beat1[:-1]
    try:
        panel_decode(truncated, 2, 2, minimum=2, beat=3)
        raise AssertionError("截断流应拒播")
    except (CodeReject, EOFError):
        print("截断/缺结束码 -> 拒播")

    # 3. 尾随垃圾字节
    padded = beat1 + b"\x00\x00"
    rej = expect_reject(padded, 2, 2, beat=5)
    print(f"尾随数据 -> 拍 {rej.beat} 行 {rej.row}：{rej.reason}")

    # 4. 跨行变体在第 2 拍同样应被定位（验证 beat 透传）
    frames = [
        [result.schedules[li][t] for li in range(4)] for t in range(8)
    ]
    cross = build_standard_gif(2, 2, frames)
    parsed_cross = parse_gif(cross)
    rej = expect_reject(parsed_cross.frames[1].data, 2, 2, beat=2)
    print(f"跨行流第 2 拍 -> 拍 {rej.beat} 行 {rej.row}：{rej.reason}")
    assert rej.beat == 2 and rej.row == 2

    print("\n全部违规注入定位测试通过")


if __name__ == "__main__":
    main()
