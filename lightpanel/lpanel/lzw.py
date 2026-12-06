"""LZW 压缩/解压，服务两种码流：

1. 灯板码流（panel）：每行首像素前清表一次，行内不清表，词条不跨行——
   每行以 CLEAR 起、行末按字节对齐结束；
2. 标准 GIF 码流（standard）：整幅一个字典，词条允许跨行，供“同显示、
   词条跨行”对照 GIF 使用。

码宽约定（编解码严格对称，已穷举验证）：插入新词条并令 next_code 自增后，
若 next_code == 1<<width 且 width<12，则立即加宽一位，作用于下一个码。
"""


class CodeReject(ValueError):
    """灯板回读时发现违规码流；携带首个拒播拍与行（均从 1 计）。"""

    def __init__(self, message: str, beat: int, row: int):
        super().__init__(f"第 {beat} 拍第 {row} 行拒播：{message}")
        self.beat = beat
        self.row = row
        self.reason = message


class BitWriter:
    def __init__(self) -> None:
        self._bytes = bytearray()
        self._acc = 0
        self._nbits = 0

    def append(self, code: int, width: int) -> None:
        self._acc |= code << self._nbits
        self._nbits += width
        while self._nbits >= 8:
            self._bytes.append(self._acc & 0xFF)
            self._acc >>= 8
            self._nbits -= 8

    def align(self) -> None:
        if self._nbits:
            self._bytes.append(self._acc & 0xFF)
            self._acc = 0
            self._nbits = 0

    def bytes(self) -> bytes:
        return bytes(self._bytes)


class BitReader:
    def __init__(self, data: bytes) -> None:
        self._data = data
        self._pos = 0
        self._acc = 0
        self._nbits = 0
        self.bit_offset = 0

    def read(self, width: int) -> int:
        while self._nbits < width:
            if self._pos >= len(self._data):
                raise EOFError("码流提前结束")
            self._acc |= self._data[self._pos] << self._nbits
            self._pos += 1
            self._nbits += 8
        code = self._acc & ((1 << width) - 1)
        self._acc >>= width
        self._nbits -= width
        self.bit_offset += width
        return code


def _clear_end(minimum: int) -> tuple[int, int]:
    clear = 1 << minimum
    return clear, clear + 1


def _grow(width: int, next_code: int) -> int:
    if width < 12 and next_code == (1 << width):
        return width + 1
    return width


def panel_encode(rows: list[list[int]], minimum: int = 2) -> bytes:
    """灯板编码：每行独立字典，CLEAR 起始、行末字节对齐，词条不跨行。"""
    clear, end = _clear_end(minimum)
    out = BitWriter()
    for row in rows:
        table: dict[tuple, int] = {}
        next_code = end + 1
        width = minimum + 1
        out.append(clear, width)
        phrase = (row[0],)
        for symbol in row[1:]:
            joined = phrase + (symbol,)
            if joined in table:
                phrase = joined
                continue
            out.append(table.get(phrase, phrase[0]), width)
            width = _grow(width, next_code)  # emit 后、插入前增长
            table[joined] = next_code
            next_code += 1
            phrase = (symbol,)
        out.append(table.get(phrase, phrase[0]), width)
        out.align()  # 词条不得跨行：行末强制字节对齐
    out.append(end, minimum + 1)
    out.align()
    return out.bytes()


def panel_decode(
    data: bytes, width_px: int, height_px: int, minimum: int = 2, beat: int = 1
) -> list[list[int]]:
    """严格回读灯板码流，任何逐行规则违规都以 CodeReject 定位拒播行。"""
    clear, end = _clear_end(minimum)
    reader = BitReader(data)
    rows: list[list[int]] = []

    for row_index in range(height_px):
        row_no = row_index + 1
        # 词条不得跨行：行首必须处于字节边界，行间只允许零填充位
        pad = (-reader.bit_offset) % 8
        if pad:
            if reader.read(pad) != 0:
                raise CodeReject("行边界填充位非零，词条跨行", beat, row_no)
        width = minimum + 1
        if reader.read(width) != clear:
            raise CodeReject("行首像素前缺少清表码", beat, row_no)

        table: dict[int, tuple[int, ...]] = {}
        next_code = end + 1
        row_pixels: list[int] = []
        pending: tuple[int, ...] | None = None
        in_row_clear_seen = False

        while True:
            code = reader.read(width)
            if code == clear:
                if row_pixels or pending is not None:
                    raise CodeReject("行内出现清表码（只允许行首清表一次）", beat, row_no)
                in_row_clear_seen = True
                table = {}
                next_code = end + 1
                width = minimum + 1
                continue
            if code == end:
                raise CodeReject("结束码提前出现，本行像素不足", beat, row_no)

            if code < clear:
                seq = (code,)
            elif code == next_code and pending is not None:
                # KwKwK 特例判定先于字典查找
                seq = pending + (pending[0],)
            elif code in table:
                seq = table[code]
            else:
                raise CodeReject(f"字典中不存在的词条 {code}", beat, row_no)
            row_pixels.extend(seq)

            if pending is not None:
                table[next_code] = pending + (seq[0],)
                next_code += 1
                width = _grow(width, next_code)
            pending = seq

            if len(row_pixels) >= width_px:
                break

        if len(row_pixels) != width_px:
            raise CodeReject(
                f"本行解码出 {len(row_pixels)} 像素，应为 {width_px}", beat, row_no
            )
        if in_row_clear_seen:
            raise CodeReject("行内清表", beat, row_no)
        rows.append(row_pixels[:width_px])

    pad = (-reader.bit_offset) % 8
    if pad:
        if reader.read(pad) != 0:
            raise CodeReject("末行结束后的字节对齐填充位非零", beat, height_px)
    if reader.read(minimum + 1) != end:
        raise CodeReject("末行完成后缺少结束码", beat, height_px)
    pad = (-reader.bit_offset) % 8
    if pad:
        if reader.read(pad) != 0:
            raise CodeReject("结束码后的字节对齐填充位非零", beat, height_px)
    if reader.bit_offset // 8 != len(data):
        raise CodeReject("码流结束后存在尾随数据", beat, height_px)
    return rows


def standard_encode(pixels: list[int], minimum: int = 2) -> bytes:
    """标准整幅 GIF LZW：一个字典贯穿全图，词条允许跨行。"""
    clear, end = _clear_end(minimum)
    out = BitWriter()
    table: dict[tuple, int] = {}
    next_code = end + 1
    width = minimum + 1
    out.append(clear, width)
    phrase = (pixels[0],)
    for symbol in pixels[1:]:
        joined = phrase + (symbol,)
        if joined in table:
            phrase = joined
            continue
        out.append(table.get(phrase, phrase[0]), width)
        width = _grow(width, next_code)  # emit 后、插入前增长
        if next_code < 4096:
            table[joined] = next_code
            next_code += 1
        else:
            out.append(clear, width)
            table = {}
            next_code = end + 1
            width = minimum + 1
        phrase = (symbol,)
    out.append(table.get(phrase, phrase[0]), width)
    width = _grow(width, next_code)
    out.append(end, width)
    out.align()
    return out.bytes()


def standard_decode(data: bytes, pixel_count: int, minimum: int = 2) -> list[int]:
    """标准 GIF LZW 解码（接受词条跨行的普通动画码流）。"""
    clear, end = _clear_end(minimum)
    reader = BitReader(data)
    width = minimum + 1
    table: dict[int, tuple[int, ...]] = {}
    next_code = end + 1
    pixels: list[int] = []
    pending: tuple[int, ...] | None = None

    if reader.read(width) != clear:
        raise ValueError("码流缺少起始清表码")

    while len(pixels) < pixel_count:
        code = reader.read(width)
        if code == clear:
            table = {}
            next_code = end + 1
            width = minimum + 1
            pending = None
            continue
        if code == end:
            break
        if code < clear:
            seq = (code,)
        elif code == next_code and pending is not None:
            # KwKwK 特例判定必须先于字典查找
            seq = pending + (pending[0],)
        elif code in table:
            seq = table[code]
        else:
            raise ValueError(f"非法词条 {code}")
        pixels.extend(seq)
        if pending is not None and next_code < 4096:
            table[next_code] = pending + (seq[0],)
            next_code += 1
        # 首个数据码不建词条（与编码器首字符仅作 phrase、不建表对齐）；
        # 自第二个码起插入后立即增长，下一次读码按新宽
        if pending is not None:
            width = _grow(width, next_code)
        pending = seq

    if len(pixels) != pixel_count:
        raise ValueError(f"解码像素数 {len(pixels)}，应为 {pixel_count}")
    return pixels[:pixel_count]
