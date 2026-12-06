"""GIF89a 纯标准库编解码器。

编码约定（满足工单“单播成品每块全幅、可从透明画布独立解出”）：
- 每块都是全幅 RGBA 快照，自带局部色表，不依赖前一块；
- 处置方式 2（恢复为背景色），块间从透明画布重启；
- 有透明像素时使用唯一透明索引；零停留块从不写出。
"""
from __future__ import annotations

from dataclasses import dataclass

MAX_DELAY = 65535  # GIF 图形控制扩展中延时字段容量（百分之一秒）


class GifError(Exception):
    pass


class _BitWriter:
    def __init__(self):
        self._out = bytearray()
        self._buf = 0
        self._n = 0

    def write(self, code: int, width: int) -> None:
        self._buf |= code << self._n
        self._n += width
        while self._n >= 8:
            self._out.append(self._buf & 0xFF)
            self._buf >>= 8
            self._n -= 8

    def finish(self) -> bytes:
        if self._n:
            self._out.append(self._buf & 0xFF)
        return bytes(self._out)


class _BitReader:
    def __init__(self, data: bytes):
        self._data = data
        self._pos = 0
        self._buf = 0
        self._n = 0

    def read(self, width: int) -> int:
        while self._n < width:
            if self._pos >= len(self._data):
                raise GifError("LZW 位流意外结束")
            self._buf |= self._data[self._pos] << self._n
            self._pos += 1
            self._n += 8
        code = self._buf & ((1 << width) - 1)
        self._buf >>= width
        self._n -= width
        return code


def lzw_compress(pixels: bytes, min_size: int) -> bytes:
    clear = 1 << min_size
    end = clear + 1
    writer = _BitWriter()
    width = min_size + 1
    writer.write(clear, width)
    table: dict[tuple[int, ...], int] = {(i,): i for i in range(clear)}
    next_code = end + 1
    phrase = (pixels[0],)
    for symbol in pixels[1:]:
        joined = phrase + (symbol,)
        if joined in table:
            phrase = joined
            continue
        writer.write(table[phrase], width)
        if next_code < 4096:
            table[joined] = next_code
            next_code += 1
            if width < 12 and next_code == (1 << width):
                width += 1
        else:
            writer.write(clear, width)
            table = {(i,): i for i in range(clear)}
            next_code = end + 1
            width = min_size + 1
        phrase = (symbol,)
    writer.write(table[phrase], width)
    writer.write(end, width)
    return writer.finish()


def lzw_decompress(data: bytes, min_size: int, expected: int) -> list[int]:
    clear = 1 << min_size
    end = clear + 1
    reader = _BitReader(data)
    width = min_size + 1

    def fresh_table():
        return {i: (i,) for i in range(clear)}

    table = fresh_table()
    next_code = end + 1
    out: list[int] = []

    code = reader.read(width)
    if code != clear:
        raise GifError("LZW 缺少清除码")
    code = reader.read(width)
    if code == end:
        return out
    if code >= clear:
        raise GifError("LZW 首个码字非法")
    phrase = table[code]
    out.extend(phrase)

    while len(out) < expected:
        code = reader.read(width)
        if code == clear:
            table = fresh_table()
            next_code = end + 1
            width = min_size + 1
            code = reader.read(width)
            if code == end:
                break
            phrase = table[code]
            out.extend(phrase)
            continue
        if code == end:
            break
        if code in table:
            entry = table[code]
        elif code == next_code:  # KwKwK
            entry = phrase + (phrase[0],)
        else:
            raise GifError(f"LZW 码字 {code} 越界")
        out.extend(entry)
        if next_code < 4096:
            table[next_code] = phrase + (entry[0],)
            next_code += 1
            if width < 12 and next_code == (1 << width) - 1:
                width += 1
        phrase = entry

    if len(out) != expected:
        raise GifError(f"LZW 像素数 {len(out)} 与期望 {expected} 不符")
    return out


def _subblocks(data: bytes) -> bytes:
    out = bytearray()
    for i in range(0, len(data), 255):
        chunk = data[i:i + 255]
        out.append(len(chunk))
        out.extend(chunk)
    out.append(0)
    return bytes(out)


def _u16(value: int) -> bytes:
    return bytes((value & 0xFF, (value >> 8) & 0xFF))


@dataclass
class GifFrame:
    delay: int  # 百分之一秒（刻）
    rgba: bytes  # width*height*4

    @property
    def transparent(self) -> bool:
        return any(self.rgba[i + 3] == 0 for i in range(0, len(self.rgba), 4))


@dataclass
class GifImage:
    width: int
    height: int
    loop: int | None  # None 不写循环扩展；0 表示无限循环
    frames: list[GifFrame]


def _color_table(rgba: bytes):
    """返回 (填充后色表, RGB→索引映射, 透明索引或 None, 表深)。

    仅当画面确有透明格时才占用一个透明索引；实色块不产生假透明项。
    """
    ordered: list[tuple] = []
    index_of: dict[tuple, int] = {}
    transparent_index = None
    for i in range(0, len(rgba), 4):
        if rgba[i + 3] == 0:
            if transparent_index is None:
                transparent_index = len(ordered)
                ordered.append((0, 0, 0))
            continue
        rgb = (rgba[i], rgba[i + 1], rgba[i + 2])
        if rgb not in index_of:
            idx = len(ordered)
            ordered.append(rgb)
            index_of[rgb] = idx
    if len(ordered) > 256:
        raise GifError(f"局部色表需要 {len(ordered)} 项，超过 256")
    bit_depth = max(2, (len(ordered) - 1).bit_length())
    size = 1 << bit_depth
    table = ordered + [(0, 0, 0)] * (size - len(ordered))
    return table, index_of, transparent_index, bit_depth


def encode_gif(image: GifImage) -> bytes:
    if not image.frames:
        raise GifError("至少需要一个正停留块")
    out = bytearray(b"GIF89a")
    out += _u16(image.width) + _u16(image.height) + bytes((0, 0, 0))  # 无全局色表
    if image.loop is not None:
        out += bytes((0x21, 0xFF, 0x0B)) + b"NETSCAPE2.0"
        out += bytes((0x03, 0x01)) + _u16(image.loop) + b"\x00"
    for frame in image.frames:
        if not (1 <= frame.delay <= MAX_DELAY):
            raise GifError(f"块延时 {frame.delay} 超出 1..{MAX_DELAY}")
        if len(frame.rgba) != image.width * image.height * 4:
            raise GifError("块必须全幅")
        table, index_of, trans, bit_depth = _color_table(frame.rgba)
        packed_gce = 0x08 | (0x01 if trans is not None else 0x00)  # 处置 2
        out += bytes((0x21, 0xF9, 0x04, packed_gce)) + _u16(frame.delay)
        out += bytes((trans if trans is not None else 0, 0x00))
        out += bytes((0x2C, 0, 0, 0, 0)) + _u16(image.width) + _u16(image.height)
        out += bytes((0x80 | (bit_depth - 1),))  # 局部色表
        for rgb in table:
            out += bytes(rgb)
        pixels = bytearray()
        for i in range(0, len(frame.rgba), 4):
            if frame.rgba[i + 3] == 0:
                pixels.append(trans)
            else:
                pixels.append(index_of[(frame.rgba[i], frame.rgba[i + 1], frame.rgba[i + 2])])
        out += bytes((bit_depth,))
        out += _subblocks(lzw_compress(bytes(pixels), bit_depth))
    out.append(0x3B)
    return bytes(out)


def _read_subblocks(data: bytes, pos: int) -> tuple[bytes, int]:
    payload = bytearray()
    while True:
        size = data[pos]
        pos += 1
        if size == 0:
            return bytes(payload), pos
        payload += data[pos:pos + size]
        pos += size


def decode_gif(data: bytes) -> GifImage:
    if data[:6] not in (b"GIF87a", b"GIF89a"):
        raise GifError("不是 GIF 文件")
    pos = 6
    w = data[pos] | (data[pos + 1] << 8)
    h = data[pos + 2] | (data[pos + 3] << 8)
    packed = data[pos + 4]
    pos += 7
    gct = None
    if packed & 0x80:
        n = 2 ** ((packed & 0x07) + 1)
        gct = [tuple(data[pos + 3 * i:pos + 3 * i + 3]) for i in range(n)]
        pos += 3 * n
    loop = None
    frames: list[GifFrame] = []
    delay = trans_idx = 0
    has_trans = False
    while pos < len(data):
        marker = data[pos]
        pos += 1
        if marker == 0x3B:
            break
        if marker == 0x21:
            label = data[pos]
            pos += 1
            payload, pos = _read_subblocks(data, pos)
            if label == 0xF9:
                packed_gce = payload[0]
                delay = payload[1] | (payload[2] << 8)
                has_trans = bool(packed_gce & 0x01)
                trans_idx = payload[3]
            elif label == 0xFF and payload.startswith(b"NETSCAPE2.0"):
                # payload = 'NETSCAPE2.0'(11) + 子块净荷 [1, lo, hi]
                loop = payload[12] | (payload[13] << 8)
            continue
        if marker != 0x2C:
            raise GifError(f"未知块标记 0x{marker:02X}")
        left = data[pos] | (data[pos + 1] << 8)
        top = data[pos + 2] | (data[pos + 3] << 8)
        iw = data[pos + 4] | (data[pos + 5] << 8)
        ih = data[pos + 6] | (data[pos + 7] << 8)
        ipacked = data[pos + 8]
        pos += 9
        if ipacked & 0x40:
            raise GifError("交错格式不支持")
        if ipacked & 0x80:
            n = 2 ** ((ipacked & 0x07) + 1)
            lct = [tuple(data[pos + 3 * i:pos + 3 * i + 3]) for i in range(n)]
            pos += 3 * n
            colors = lct
        else:
            colors = gct
        if colors is None:
            raise GifError("缺少色表")
        min_size = data[pos]
        pos += 1
        lzw_data, pos = _read_subblocks(data, pos)
        indices = lzw_decompress(lzw_data, min_size, iw * ih)
        if (left, top, iw, ih) != (0, 0, w, h):
            raise GifError("校样要求每块全幅独立解码")
        rgba = bytearray(w * h * 4)
        for k, idx in enumerate(indices):
            r, g, b = colors[idx]
            off = 4 * k
            if has_trans and idx == trans_idx:
                rgba[off:off + 4] = bytes((0, 0, 0, 0))
            else:
                rgba[off:off + 4] = bytes((r, g, b, 255))
        frames.append(GifFrame(delay=delay, rgba=bytes(rgba)))
    return GifImage(width=w, height=h, loop=loop, frames=frames)
