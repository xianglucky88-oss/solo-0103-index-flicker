"""Minimal GIF89a reader/writer (pure stdlib) for indexed images.

Scope (exactly what the display-badge task needs):
  * single-frame indexed GIF with an explicit, never-merged palette,
  * multi-frame full-canvas opaque animated GIF,
  * LZW min code size 2..12, encode and decode with bit-exact round trip.
No interlace / local color tables / transparency are emitted.
"""
from __future__ import annotations

import struct

TRAILER = 0x3B
EXTENSION = 0x21
IMAGE_DESCRIPTOR = 0x2C
GRAPHIC_CONTROL = 0xF9


# --------------------------------------------------------------------------
# LZW (canonical GIF variant)
# --------------------------------------------------------------------------
def lzw_encode(min_code_size: int, indices: list[int]) -> list[int]:
    """Canonical GIF LZW, emitting CLEAR right before every code-width bump.

    The GIF decoder's string table lags the encoder's by one entry, so the
    exact width-bump point is an off-by-one trap. Emitting CLEAR before each
    bump (explicitly permitted by the spec; used by real encoders) keeps the
    width fixed between resets and removes the ambiguity entirely.
    """
    clear_code = 1 << min_code_size
    end_code = clear_code + 1
    init_size = min_code_size + 1

    table = {bytes([i]): i for i in range(clear_code)}
    code_size = init_size
    next_code = end_code + 1

    out = bytearray()
    bit_acc = 0
    bit_n = 0

    def emit(code: int) -> None:
        nonlocal bit_acc, bit_n
        bit_acc |= code << bit_n
        bit_n += code_size
        while bit_n >= 8:
            out.append(bit_acc & 0xFF)
            bit_acc >>= 8
            bit_n -= 8

    def reset() -> None:
        nonlocal table, code_size, next_code
        emit(clear_code)
        table = {bytes([i]): i for i in range(clear_code)}
        code_size = init_size
        next_code = end_code + 1

    if not indices:
        reset()
        emit(end_code)
        if bit_n:
            out.append(bit_acc)
        return list(out)

    reset()
    w = bytes([indices[0]])
    for k in indices[1:]:
        wk = w + bytes([k])
        if wk in table:
            w = wk
            continue
        emit(table[w])
        table[wk] = next_code
        next_code += 1
        # Reset instead of widening at every bump point, including the hard
        # 12-bit / 4096-entry ceiling.
        if next_code == (1 << code_size) or next_code >= 4096:
            reset()
        w = bytes([k])
    emit(table[w])
    emit(end_code)
    if bit_n:
        out.append(bit_acc)
    return list(out)


def lzw_decode(min_code_size: int, data: bytes) -> list[int]:
    clear_code = 1 << min_code_size
    end_code = clear_code + 1
    init_size = min_code_size + 1

    code_size = init_size
    bit_acc = 0
    bit_n = 0
    pos = 0

    def read_code() -> int:
        nonlocal bit_acc, bit_n, pos
        while bit_n < code_size:
            if pos >= len(data):
                raise ValueError("truncated LZW stream")
            bit_acc |= data[pos] << bit_n
            bit_n += 8
            pos += 1
        code = bit_acc & ((1 << code_size) - 1)
        bit_acc >>= code_size
        bit_n -= code_size
        return code

    table: dict[int, bytes] = {i: bytes([i]) for i in range(clear_code)}
    next_code = end_code + 1
    out: list[int] = []
    prev: bytes | None = None

    while True:
        code = read_code()
        if code == clear_code:
            table = {i: bytes([i]) for i in range(clear_code)}
            code_size = init_size
            next_code = end_code + 1
            prev = None
            code = read_code()
            if code == end_code:
                break
            entry = table[code]
            out.extend(entry)
            prev = entry
            continue
        if code == end_code:
            break
        if code in table:
            entry = table[code]
        elif code == next_code and prev is not None:
            entry = prev + prev[:1]
        else:
            raise ValueError(f"invalid LZW code {code}")
        out.extend(entry)
        if prev is not None and next_code < 4096:
            table[next_code] = prev + entry[:1]
            next_code += 1
            # After defining the code that filled the current bit width,
            # all subsequent codes are read one bit wider.
            if next_code == (1 << code_size) and code_size < 12:
                code_size += 1
        prev = entry
    return out


def _read_subblocks(data: bytes, pos: int) -> tuple[bytes, int]:
    payload = bytearray()
    while True:
        size = data[pos]
        pos += 1
        if size == 0:
            return bytes(payload), pos
        payload.extend(data[pos:pos + size])
        pos += size


# --------------------------------------------------------------------------
# Writer
# --------------------------------------------------------------------------
def _color_table(palette: list[tuple[int, int, int]]) -> tuple[bytes, int]:
    exponent = 0
    while (1 << exponent) < len(palette):
        exponent += 1
    entries = 1 << exponent
    buf = bytearray()
    for r, g, b in palette:
        buf += bytes((r, g, b))
    buf += b"\x00\x00\x00" * (entries - len(palette))
    return bytes(buf), exponent - 1  # GIF packed field stores exponent-1


def _image_descriptor(w: int, h: int) -> bytes:
    return struct.pack("<BHHHHB", IMAGE_DESCRIPTOR, 0, 0, w, h, 0)


def _image_data(min_code_size: int, indices: list[int]) -> bytes:
    comp = bytes(lzw_encode(min_code_size, indices))
    parts = bytearray([min_code_size])
    for i in range(0, len(comp), 255):
        chunk = comp[i:i + 255]
        parts.append(len(chunk))
        parts.extend(chunk)
    parts.append(0)
    return bytes(parts)


def write_static_gif(path: str, w: int, h: int,
                     palette: list[tuple[int, int, int]],
                     indices: list[int]) -> None:
    """One full-canvas opaque frame; identical palette entries stay distinct."""
    if len(indices) != w * h:
        raise ValueError("index count mismatch")
    table, field = _color_table(palette)
    packed = 0x80 | field
    header = (b"GIF89a" + struct.pack("<HHBBB", w, h, packed, 0, 0) + table)
    min_code_size = max(2, field + 1)
    with open(path, "wb") as f:
        f.write(header + _image_descriptor(w, h)
                + _image_data(min_code_size, indices)
                + bytes([TRAILER]))


def write_animated_gif(path: str, w: int, h: int,
                       palette: list[tuple[int, int, int]],
                       frames: list[list[int]], delay_cs: int) -> None:
    """Full-canvas opaque frames sharing one global table; infinite loop."""
    table, field = _color_table(palette)
    packed = 0x80 | field
    out = bytearray(b"GIF89a"
                    + struct.pack("<HHBBB", w, h, packed, 0, 0) + table)
    out += bytes([EXTENSION, 0xFF, 0x0B]) + b"NETSCAPE2.0" \
        + bytes([0x03, 0x01, 0x00, 0x00, 0x00])
    min_code_size = max(2, field + 1)
    for frame in frames:
        if len(frame) != w * h:
            raise ValueError("frame index count mismatch")
        out += (bytes([EXTENSION, GRAPHIC_CONTROL, 0x04, 0x00])
                + struct.pack("<H", delay_cs) + bytes([0x00, 0x00]))
        out += _image_descriptor(w, h) + _image_data(min_code_size, frame)
    out.append(TRAILER)
    with open(path, "wb") as f:
        f.write(out)


# --------------------------------------------------------------------------
# Reader
# --------------------------------------------------------------------------
def read_gif(path: str) -> dict:
    with open(path, "rb") as f:
        data = f.read()
    if data[:6] not in (b"GIF87a", b"GIF89a"):
        raise ValueError("not a GIF")
    w, h, packed, bg, _aspect = struct.unpack("<HHBBB", data[6:13])
    pos = 13
    gct: list[tuple[int, int, int]] = []
    if packed & 0x80:
        n = 2 ** ((packed & 0x07) + 1)
        for _ in range(n):
            gct.append(tuple(data[pos:pos + 3]))
            pos += 3

    loop = False
    frames: list[dict] = []
    pending_delay = 0
    pending_transparent = None

    while pos < len(data):
        tag = data[pos]
        pos += 1
        if tag == TRAILER:
            break
        if tag == EXTENSION:
            label = data[pos]
            pos += 1
            payload, pos = _read_subblocks(data, pos)
            if label == 0xFF and payload.startswith(b"NETSCAPE2.0"):
                loop = True
            elif label == GRAPHIC_CONTROL and len(payload) >= 4:
                pending_delay = struct.unpack("<H", payload[1:3])[0]
                pending_transparent = payload[3] if payload[0] & 0x01 else None
        elif tag == IMAGE_DESCRIPTOR:
            left, top, iw, ih, ipacked = struct.unpack(
                "<HHHHB", data[pos:pos + 9])
            pos += 9
            local_table: list[tuple[int, int, int]] = []
            if ipacked & 0x80:
                n = 2 ** ((ipacked & 0x07) + 1)
                for _ in range(n):
                    local_table.append(tuple(data[pos:pos + 3]))
                    pos += 3
            min_code_size = data[pos]
            pos += 1
            comp, pos = _read_subblocks(data, pos)
            indices = lzw_decode(min_code_size, comp)
            frames.append({
                "left": left, "top": top, "w": iw, "h": ih,
                "indices": indices,
                "palette": local_table or gct,
                "delay_cs": pending_delay,
                "transparent": pending_transparent,
            })
            pending_delay = 0
            pending_transparent = None
        else:
            raise ValueError(f"unknown block 0x{tag:02x} at {pos - 1}")

    return {"w": w, "h": h, "palette": gct, "bg": bg,
            "loop": loop, "frames": frames}
