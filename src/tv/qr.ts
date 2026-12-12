/**
 * Zero-dependency offline QR Code matrix generator (ISO/IEC 18004, Byte mode, ECC Level M, Versions 1–8).
 * Supports up to 152 UTF-8 bytes (LAN URLs are ~35–55 bytes).
 */

interface QrVersionSpec {
  ver: number;
  size: number;
  dataBytes: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
  align: number[];
}

// Level M (Error Correction ~15%) specifications for versions 1..8
const SPECS: QrVersionSpec[] = [
  { ver: 1, size: 21, dataBytes: 16, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, align: [] },
  { ver: 2, size: 25, dataBytes: 28, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, align: [6, 18] },
  { ver: 3, size: 29, dataBytes: 44, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, align: [6, 22] },
  { ver: 4, size: 33, dataBytes: 64, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, align: [6, 26] },
  { ver: 5, size: 37, dataBytes: 86, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, align: [6, 30] },
  { ver: 6, size: 41, dataBytes: 108, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, align: [6, 34] },
  { ver: 7, size: 45, dataBytes: 124, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, align: [6, 22, 38] },
  { ver: 8, size: 49, dataBytes: 154, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, align: [6, 24, 42] },
];

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(deg: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < deg; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    for (let j = 0; j < ecLen; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

function buildCodewords(bytes: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  // Mode 0100 (Byte), 8-bit char count (valid for versions 1..9)
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = spec.dataBytes * 8;
  const term = Math.min(4, maxBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataBytes);
  for (let i = 0; i < bits.length / 8; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    data[i] = v;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.dataBytes; i++, p++) {
    data[i] = padBytes[p & 1];
  }

  // Split into blocks & compute RS ECC
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let off = 0;
  for (let i = 0; i < spec.g1Blocks; i++) {
    const blk = data.slice(off, off + spec.g1Data);
    off += spec.g1Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const blk = data.slice(off, off + spec.g2Data);
    off += spec.g2Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, spec.ecPerBlock));
  }

  const totalBytes = spec.dataBytes + (spec.g1Blocks + spec.g2Blocks) * spec.ecPerBlock;
  const out = new Uint8Array(totalBytes);
  let pos = 0;
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) out[pos++] = blk[i];
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) out[pos++] = ec[i];
  }
  return out;
}

function drawFinder(grid: number[][], isFunc: boolean[][], r0: number, c0: number) {
  const n = grid.length;
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = r0 + dr;
      const c = c0 + dc;
      if (r < 0 || r >= n || c < 0 || c >= n) continue;
      const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const dark =
        inOuter &&
        (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
      grid[r][c] = dark ? 1 : 0;
      isFunc[r][c] = true;
    }
  }
}

function drawAlignment(grid: number[][], isFunc: boolean[][], r0: number, c0: number) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const r = r0 + dr;
      const c = c0 + dc;
      const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
      grid[r][c] = dark ? 1 : 0;
      isFunc[r][c] = true;
    }
  }
}

function formatBits(mask: number): number {
  // ECC Level M = 00 (2 bits) + mask (3 bits)
  const data = (0b00 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(ver: number): number {
  let rem = ver;
  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  return (ver << 12) | rem;
}

function drawFormat(grid: number[][], isFunc: boolean[][], mask: number) {
  const n = grid.length;
  const bits = formatBits(mask);
  for (let i = 0; i <= 5; i++) {
    const v = (bits >>> i) & 1;
    grid[8][i] = v;
    isFunc[8][i] = true;
  }
  grid[8][7] = (bits >>> 6) & 1; isFunc[8][7] = true;
  grid[8][8] = (bits >>> 7) & 1; isFunc[8][8] = true;
  grid[7][8] = (bits >>> 8) & 1; isFunc[7][8] = true;
  for (let i = 9; i < 15; i++) {
    grid[14 - i][8] = (bits >>> i) & 1;
    isFunc[14 - i][8] = true;
  }
  for (let i = 0; i < 8; i++) {
    grid[8][n - 1 - i] = (bits >>> i) & 1;
    isFunc[8][n - 1 - i] = true;
  }
  for (let i = 8; i < 15; i++) {
    grid[n - 15 + i][8] = (bits >>> i) & 1;
    isFunc[n - 15 + i][8] = true;
  }
  grid[n - 8][8] = 1;
  isFunc[n - 8][8] = true;
}

function maskCond(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function penaltyScore(grid: number[][]): number {
  const n = grid.length;
  let score = 0;
  for (let r = 0; r < n; r++) {
    let runH = 1;
    let runV = 1;
    for (let c = 1; c < n; c++) {
      if (grid[r][c] === grid[r][c - 1]) runH++;
      else { if (runH >= 5) score += runH - 2; runH = 1; }
      if (grid[c][r] === grid[c - 1][r]) runV++;
      else { if (runV >= 5) score += runV - 2; runV = 1; }
    }
    if (runH >= 5) score += runH - 2;
    if (runV >= 5) score += runV - 2;
  }
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const s = grid[r][c] + grid[r][c + 1] + grid[r + 1][c] + grid[r + 1][c + 1];
      if (s === 0 || s === 4) score += 3;
    }
  }
  return score;
}

export function generateQrMatrix(text: string): { size: number; modules: boolean[][] } {
  const bytes = new TextEncoder().encode(text);
  const spec = SPECS.find((s) => bytes.length + 2 <= s.dataBytes);
  if (!spec) {
    throw new Error("QR payload too long (max 152 bytes)");
  }

  const n = spec.size;
  const base = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const isFunc = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));

  drawFinder(base, isFunc, 0, 0);
  drawFinder(base, isFunc, 0, n - 7);
  drawFinder(base, isFunc, n - 7, 0);

  for (const r of spec.align) {
    for (const c of spec.align) {
      if (isFunc[r][c]) continue;
      drawAlignment(base, isFunc, r, c);
    }
  }

  for (let i = 8; i < n - 8; i++) {
    const bit = i % 2 === 0 ? 1 : 0;
    base[6][i] = bit; isFunc[6][i] = true;
    base[i][6] = bit; isFunc[i][6] = true;
  }

  if (spec.ver >= 7) {
    const vbits = versionBits(spec.ver);
    for (let i = 0; i < 18; i++) {
      const bit = (vbits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = n - 11 + (i % 3);
      base[a][b] = bit; isFunc[a][b] = true;
      base[b][a] = bit; isFunc[b][a] = true;
    }
  }

  // Reserve format info cells before placing data
  drawFormat(base, isFunc, 0);

  const codewords = buildCodewords(bytes, spec);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let dir = -1;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) {
      const r = dir === -1 ? n - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        base[r][c] = bit;
      }
    }
    dir = -dir;
  }

  let bestMask = 0;
  let bestScore = Infinity;
  let bestGrid = base;

  for (let mask = 0; mask < 8; mask++) {
    const cand = base.map((row) => [...row]);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!isFunc[r][c] && maskCond(mask, r, c)) cand[r][c] ^= 1;
      }
    }
    drawFormat(cand, isFunc, mask);
    const sc = penaltyScore(cand);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = mask;
      bestGrid = cand;
    }
  }
  void bestMask;

  return {
    size: n,
    modules: bestGrid.map((row) => row.map((v) => v === 1)),
  };
}
