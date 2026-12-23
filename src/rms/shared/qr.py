"""Pure-Python ISO/IEC 18004 QR Code SVG generator (Byte mode, ECC Level M, Versions 1-8).

Zero external dependencies — produces crisp, scannable QR codes offline for table menus & UPI payments.
"""
from __future__ import annotations

from html import escape

# GF(256) with primitive polynomial 0x11D
_EXP = [0] * 512
_LOG = [0] * 256
_x = 1
for _i in range(255):
    _EXP[_i] = _x
    _LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _EXP[_i] = _EXP[_i - 255]


def _gf_mul(a: int, b: int) -> int:
    return 0 if a == 0 or b == 0 else _EXP[_LOG[a] + _LOG[b]]


def _rs_generator(degree: int) -> list[int]:
    poly = [1]
    for i in range(degree):
        nxt = [0] * (len(poly) + 1)
        for j, c in enumerate(poly):
            nxt[j] ^= c
            nxt[j + 1] ^= _gf_mul(c, _EXP[i])
        poly = nxt
    return poly


def _rs_remainder(data: list[int], ecc_len: int) -> list[int]:
    gen = _rs_generator(ecc_len)
    buf = list(data) + [0] * ecc_len
    for i in range(len(data)):
        coef = buf[i]
        if coef != 0:
            for j in range(1, len(gen)):
                buf[i + j] ^= _gf_mul(gen[j], coef)
    return buf[len(data):]


# (version, total_data_codewords, ecc_per_block, group1_blocks, group1_data, group2_blocks, group2_data, alignment_coords)
_VERSION_SPECS_M: tuple[tuple[int, int, int, int, int, int, int, tuple[int, ...]], ...] = (
    (1, 16, 10, 1, 16, 0, 0, ()),
    (2, 28, 16, 1, 28, 0, 0, (6, 18)),
    (3, 44, 26, 1, 44, 0, 0, (6, 22)),
    (4, 64, 18, 2, 32, 0, 0, (6, 26)),
    (5, 86, 24, 2, 43, 0, 0, (6, 30)),
    (6, 108, 16, 4, 27, 0, 0, (6, 34)),
    (7, 124, 18, 4, 31, 0, 0, (6, 22, 38)),
    (8, 154, 22, 2, 38, 2, 39, (6, 24, 42)),
    (9, 182, 22, 3, 36, 2, 37, (6, 26, 46)),
    (10, 216, 26, 4, 43, 1, 44, (6, 28, 50)),
)

# BCH(15,5) format bits for Level M (00) + mask 0..7, pre-XORed with 101010000010010
_FORMAT_BITS_M = (
    0x5412, 0x5125, 0x5E7C, 0x5B4B, 0x45F9, 0x40CE, 0x4F97, 0x4AA0,
)

# BCH(18,6) version info bits for versions 7..10
_VERSION_BITS = {
    7: 0x07C94,
    8: 0x085BC,
    9: 0x09A99,
    10: 0x0A4D3,
}


def _select_spec(byte_len: int):
    for spec in _VERSION_SPECS_M:
        ver, total_data = spec[0], spec[1]
        count_bits = 8 if ver < 10 else 16
        needed_bytes = (4 + count_bits + byte_len * 8 + 7) // 8
        if needed_bytes <= total_data:
            return spec
    raise ValueError("Payload too long for QR Version 1-10")


def _encode_data(raw: bytes, spec) -> list[int]:
    ver, total_data, ecc_len, g1_blk, g1_dat, g2_blk, g2_dat, _ = spec
    bits: list[int] = []

    def push(val: int, length: int) -> None:
        for i in range(length - 1, -1, -1):
            bits.append((val >> i) & 1)

    push(0b0100, 4)  # Byte mode
    push(len(raw), 8 if ver < 10 else 16)
    for b in raw:
        push(b, 8)

    max_bits = total_data * 8
    push(0, min(4, max_bits - len(bits)))
    while len(bits) % 8 != 0:
        bits.append(0)

    data = [int("".join(str(b) for b in bits[i:i + 8]), 2) for i in range(0, len(bits), 8)]
    pad_bytes = (0xEC, 0x11)
    idx = 0
    while len(data) < total_data:
        data.append(pad_bytes[idx % 2])
        idx += 1

    # Split into RS blocks
    blocks: list[list[int]] = []
    eccs: list[list[int]] = []
    offset = 0
    for _ in range(g1_blk):
        blk = data[offset:offset + g1_dat]
        offset += g1_dat
        blocks.append(blk)
        eccs.append(_rs_remainder(blk, ecc_len))
    for _ in range(g2_blk):
        blk = data[offset:offset + g2_dat]
        offset += g2_dat
        blocks.append(blk)
        eccs.append(_rs_remainder(blk, ecc_len))

    # Interleave data & ECC codewords
    result: list[int] = []
    max_data_len = max(len(b) for b in blocks)
    for i in range(max_data_len):
        for blk in blocks:
            if i < len(blk):
                result.append(blk[i])
    for i in range(ecc_len):
        for ec in eccs:
            result.append(ec[i])
    return result


def _mask_bit(mask: int, r: int, c: int) -> bool:
    if mask == 0:
        return (r + c) % 2 == 0
    if mask == 1:
        return r % 2 == 0
    if mask == 2:
        return c % 3 == 0
    if mask == 3:
        return (r + c) % 3 == 0
    if mask == 4:
        return ((r // 2) + (c // 3)) % 2 == 0
    if mask == 5:
        return ((r * c) % 2 + (r * c) % 3) == 0
    if mask == 6:
        return (((r * c) % 2 + (r * c) % 3) % 2) == 0
    return (((r + c) % 2 + (r * c) % 3) % 2) == 0


def _build_base_matrix(ver: int, align: tuple[int, ...]) -> tuple[list[list[int]], list[list[bool]]]:
    size = 17 + 4 * ver
    grid = [[0] * size for _ in range(size)]
    reserved = [[False] * size for _ in range(size)]

    def set_mod(r: int, c: int, val: int) -> None:
        if 0 <= r < size and 0 <= c < size:
            grid[r][c] = val
            reserved[r][c] = True

    def place_finder(tr: int, tc: int) -> None:
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = tr + dr, tc + dc
                if not (0 <= r < size and 0 <= c < size):
                    continue
                if 0 <= dr <= 6 and 0 <= dc <= 6:
                    dark = dr in (0, 6) or dc in (0, 6) or (2 <= dr <= 4 and 2 <= dc <= 4)
                    set_mod(r, c, 1 if dark else 0)
                else:
                    set_mod(r, c, 0)

    place_finder(0, 0)
    place_finder(0, size - 7)
    place_finder(size - 7, 0)

    # Timing patterns
    for i in range(8, size - 8):
        val = 1 if i % 2 == 0 else 0
        set_mod(6, i, val)
        set_mod(i, 6, val)

    # Alignment patterns
    for ar in align:
        for ac in align:
            if (ar < 9 and ac < 9) or (ar < 9 and ac > size - 10) or (ar > size - 10 and ac < 9):
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    dark = max(abs(dr), abs(dc)) in (0, 2)
                    set_mod(ar + dr, ac + dc, 1 if dark else 0)

    # Reserve format info strips
    for i in range(9):
        if not reserved[8][i]:
            reserved[8][i] = True
        if not reserved[i][8]:
            reserved[i][8] = True
    for i in range(8):
        reserved[8][size - 1 - i] = True
        reserved[size - 1 - i][8] = True

    # Dark module
    set_mod(4 * ver + 9, 8, 1)

    # Version info (versions >= 7)
    if ver in _VERSION_BITS:
        vbits = _VERSION_BITS[ver]
        for i in range(18):
            bit = (vbits >> i) & 1
            r = i // 3
            c = size - 11 + (i % 3)
            set_mod(r, c, bit)
            set_mod(c, r, bit)

    return grid, reserved


def _apply_format(grid: list[list[int]], mask: int) -> None:
    size = len(grid)
    f = _FORMAT_BITS_M[mask]
    for i in range(15):
        bit = (f >> i) & 1
        # Vertical (top-left, then bottom-left)
        if i < 6:
            grid[i][8] = bit
        elif i < 8:
            grid[i + 1][8] = bit
        else:
            grid[size - 15 + i][8] = bit
        # Horizontal (top-right, then top-left)
        if i < 8:
            grid[8][size - 1 - i] = bit
        elif i < 9:
            grid[8][7] = bit
        else:
            grid[8][14 - i] = bit


def _penalty(grid: list[list[int]]) -> int:
    n = len(grid)
    score = 0
    # Rule 1: runs of same color
    for r in range(n):
        run = 1
        for c in range(1, n):
            if grid[r][c] == grid[r][c - 1]:
                run += 1
            else:
                if run >= 5:
                    score += 3 + (run - 5)
                run = 1
        if run >= 5:
            score += 3 + (run - 5)
    for c in range(n):
        run = 1
        for r in range(1, n):
            if grid[r][c] == grid[r - 1][c]:
                run += 1
            else:
                if run >= 5:
                    score += 3 + (run - 5)
                run = 1
        if run >= 5:
            score += 3 + (run - 5)
    # Rule 2: 2x2 blocks
    for r in range(n - 1):
        for c in range(n - 1):
            v = grid[r][c]
            if v == grid[r][c + 1] == grid[r + 1][c] == grid[r + 1][c + 1]:
                score += 3
    # Rule 4: balance
    dark = sum(sum(row) for row in grid)
    pct = (dark * 100) / (n * n)
    score += int(abs(pct - 50) // 5) * 10
    return score


def qr_matrix(text: str) -> list[list[int]]:
    raw = text.encode("utf-8")
    spec = _select_spec(len(raw))
    ver = spec[0]
    align = spec[7]
    codewords = _encode_data(raw, spec)

    base, reserved = _build_base_matrix(ver, align)
    size = len(base)

    # Convert codewords to bit stream
    data_bits: list[int] = []
    for cw in codewords:
        for i in range(7, -1, -1):
            data_bits.append((cw >> i) & 1)

    # Place data bits in zig-zag columns
    data_grid = [row[:] for row in base]
    bi = 0
    up = True
    col = size - 1
    while col > 0:
        if col == 6:
            col -= 1
        rows = range(size - 1, -1, -1) if up else range(size)
        for r in rows:
            for c in (col, col - 1):
                if not reserved[r][c]:
                    bit = data_bits[bi] if bi < len(data_bits) else 0
                    data_grid[r][c] = bit
                    bi += 1
        up = not up
        col -= 2

    # Choose lowest-penalty mask
    best_grid = None
    best_score = 10**9
    for mask in range(8):
        cand = [row[:] for row in data_grid]
        for r in range(size):
            for c in range(size):
                if not reserved[r][c] and _mask_bit(mask, r, c):
                    cand[r][c] ^= 1
        _apply_format(cand, mask)
        sc = _penalty(cand)
        if sc < best_score:
            best_score = sc
            best_grid = cand
    assert best_grid is not None
    return best_grid


def qr_svg(
    text: str,
    *,
    pixel_size: int = 240,
    quiet: int = 4,
    dark_color: str = "#1c1714",
    light_color: str = "#ffffff",
) -> str:
    matrix = qr_matrix(text)
    dim = len(matrix) + quiet * 2
    rects: list[str] = []
    for r, row in enumerate(matrix):
        for c, val in enumerate(row):
            if val:
                rects.append(f'<rect x="{c + quiet}" y="{r + quiet}" width="1" height="1"/>')
    safe_label = escape(text, quote=True)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {dim} {dim}" '
        f'width="{pixel_size}" height="{pixel_size}" shape-rendering="crispEdges" role="img" aria-label="QR code">'
        f'<title>{safe_label}</title>'
        f'<rect width="{dim}" height="{dim}" fill="{light_color}"/>'
        f'<g fill="{dark_color}">{"".join(rects)}</g>'
        f'</svg>'
    )
