"""GIF89a 容器封装与严格结构解析。

全局色表固定两色：索引 0 黑、索引 1 白。每拍一块全幅、不透明、
非交错图像，图形控制扩展延时 20 厘秒（20 ms），NETSCAPE 循环计数 0
表示无限循环。
"""

from dataclasses import dataclass

from .lzw import panel_encode, standard_encode
from .model import BEAT_MS

HEADER = b"GIF89a"
TRAILER = b"\x3b"
BLACK = (0, 0, 0)
WHITE = (255, 255, 255)
LZW_MIN = 2


class GifError(ValueError):
    pass


def _u16(value: int) -> bytes:
    return bytes((value & 0xFF, (value >> 8) & 0xFF))


def _subblocks(data: bytes) -> bytes:
    out = bytearray()
    for i in range(0, len(data), 255):
        chunk = data[i : i + 255]
        out.append(len(chunk))
        out.extend(chunk)
    out.append(0)
    return bytes(out)


def _netscape_loop() -> bytes:
    # 应用扩展：循环计数 0 = 无限循环
    return (
        b"\x21\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00"
    )


def _gce(delay_cs: int) -> bytes:
    # 打包字节 0：无透明色、无处置指定，整幅不透明
    return b"\x21\xf9\x04\x00" + _u16(delay_cs) + b"\x00\x00"


def _image_descriptor(width: int, height: int) -> bytes:
    # 打包字节 0：无局部色表、非交错
    return b"\x2c" + _u16(0) + _u16(0) + _u16(width) + _u16(height) + b"\x00"


def _logical_screen(width: int, height: int) -> bytes:
    # 打包 0x80：全局色表存在，色分辨率 1 位字段（2 色），表规模字段 0（2 项）
    return HEADER + _u16(width) + _u16(height) + b"\x80\x00\x00"


def _global_color_table() -> bytes:
    return bytes(BLACK) + bytes(WHITE)


@dataclass
class ParsedFrame:
    delay_cs: int
    interlace: bool
    left: int
    top: int
    width: int
    height: int
    lzw_min: int
    data: bytes


@dataclass
class ParsedGif:
    width: int
    height: int
    gct: list[tuple[int, int, int]]
    loop_count: int | None
    frames: list[ParsedFrame]
    trailer_seen: bool


def _build(width: int, height: int, streams: list[bytes], delay_cs: int = BEAT_MS) -> bytes:
    out = bytearray()
    out += _logical_screen(width, height)
    out += _global_color_table()
    out += _netscape_loop()
    for stream in streams:
        out += _gce(delay_cs)
        out += _image_descriptor(width, height)
        out.append(LZW_MIN)
        out += _subblocks(stream)
    out += TRAILER
    return bytes(out)


def build_panel_gif(width: int, height: int, frames_pixels: list[list[int]]) -> bytes:
    """灯板 GIF：逐行清表、词条不跨行的严格码流。"""
    streams = []
    for pixels in frames_pixels:
        rows = [pixels[r * width : (r + 1) * width] for r in range(height)]
        streams.append(panel_encode(rows, LZW_MIN))
    return _build(width, height, streams)


def build_standard_gif(width: int, height: int, frames_pixels: list[list[int]]) -> bytes:
    """对照 GIF：标准整幅 LZW，词条允许跨行，普通动画播放器可解。"""
    streams = [standard_encode(list(pixels), LZW_MIN) for pixels in frames_pixels]
    return _build(width, height, streams)


class _Reader:
    def __init__(self, data: bytes):
        self.data = data
        self.pos = 0

    def take(self, n: int) -> bytes:
        if self.pos + n > len(self.data):
            raise GifError("文件在完整块之前结束")
        chunk = self.data[self.pos : self.pos + n]
        self.pos += n
        return chunk

    def u8(self) -> int:
        return self.take(1)[0]

    def u16(self) -> int:
        lo, hi = self.take(2)
        return lo | (hi << 8)

    def subblock_chain(self) -> bytes:
        payload = bytearray()
        while True:
            size = self.u8()
            if size == 0:
                return bytes(payload)
            payload += self.take(size)


def parse_gif(data: bytes) -> ParsedGif:
    r = _Reader(data)
    if r.take(6) != HEADER:
        raise GifError("缺少 GIF89a 文件头")
    width = r.u16()
    height = r.u16()
    packed = r.u8()
    r.u8()  # 背景色索引
    r.u8()  # 像素宽高比
    if not (packed & 0x80):
        raise GifError("缺少全局色表")
    gct_size = 2 ** ((packed & 0x07) + 1)
    gct_raw = r.take(3 * gct_size)
    gct = [tuple(gct_raw[3 * i : 3 * i + 3]) for i in range(gct_size)]

    loop_count = None
    frames: list[ParsedFrame] = []
    pending_delay = None
    trailer_seen = False

    while True:
        introducer = r.u8()
        if introducer == 0x3B:
            trailer_seen = True
            break
        if introducer == 0x21:  # 扩展块
            label = r.u8()
            if label == 0xF9:  # 图形控制扩展
                block_size = r.u8()
                if block_size != 4:
                    raise GifError("图形控制扩展块大小非法")
                r.u8()  # 打包字节
                pending_delay = r.u16()
                r.u8()  # 透明色索引
                if r.u8() != 0:
                    raise GifError("图形控制扩展缺少块结束符")
            elif label == 0xFF:  # 应用扩展
                size = r.u8()
                app_id = r.take(size)
                rest = r.subblock_chain()
                if app_id == b"NETSCAPE2.0" and len(rest) >= 3 and rest[0] == 0x01:
                    loop_count = rest[1] | (rest[2] << 8)
            else:
                r.subblock_chain()  # 其它扩展：跳过
        elif introducer == 0x2C:  # 图像块
            left = r.u16()
            top = r.u16()
            iw = r.u16()
            ih = r.u16()
            img_packed = r.u8()
            if img_packed & 0x80:
                local_size = 2 ** ((img_packed & 0x07) + 1)
                r.take(3 * local_size)
            interlace = bool(img_packed & 0x40)
            lzw_min = r.u8()
            stream = r.subblock_chain()
            frames.append(
                ParsedFrame(
                    delay_cs=pending_delay if pending_delay is not None else 0,
                    interlace=interlace,
                    left=left,
                    top=top,
                    width=iw,
                    height=ih,
                    lzw_min=lzw_min,
                    data=stream,
                )
            )
            pending_delay = None
        else:
            raise GifError(f"遇到非法块引入符 0x{introducer:02x}")

    if r.pos != len(data):
        raise GifError("结束块之后存在尾随数据")
    return ParsedGif(width, height, list(gct), loop_count, frames, trailer_seen)
