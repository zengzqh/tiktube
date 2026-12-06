/**
 * TikTok 电脑网页版请求签名器（纯 TypeScript，零外部依赖，兼容 Android WebView / 浏览器 / Node）
 * 生成网页版内部接口所需的 X-Dynosaur / msToken / X-Bogus / X-Gnarly 查询参数。
 */

const MASK32 = 0xffffffff;

export const DYNOSAUR_PARAM = "X-Dynosaur";
export const MS_TOKEN_PARAM = "msToken";
export const BOGUS_PARAM = "X-Bogus";
export const GNARLY_PARAM = "X-Gnarly";
export const BOGUS_VALUE = "1";

const ENVELOPE_TAG = 0x4b;
const ALPHABET = "u09tbS3UvgDEe6r-ZVMXzLpsAohTn7mdINQlW412GqBjfYiyk8JORCF5/xKHwacP";
const STANDARD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const CHACHA_INIT = [1196819126, 600974999, 3863347763, 1451689750] as const;

const FNV_OFFSET = 2166136260;
const FNV_PRIME = 16777619;
const KEY_WORDS = 12;

export const DEFAULT_SDK_VERSION = "5.3.2";
export const DEFAULT_SCM_VERSION = "2.0.0.561";

const ENV_CODE = 65;
const UB_CODE = 8;
const VM_STATE_HASH = 0xc46ce353;
const CANVAS_HASH = "-1";
const WEBGL_HASH = "0";
const COMPONENT_VERSION = "0";
const DEVICE_HASH = "0";
const DEFAULT_PAGE = "www.tiktok.com/";
const CALL_SEQUENCE_START = 1;

const ENCODER_A = [103, 1, null, 2, 1] as const;
const ENCODER_B = [102, 0, 165, 1, 0] as const;
type Encoder = readonly [number, number, number | null, number, number];

const MUST_ESCAPE: Record<string, string> = {
  " ": "%20",
  '"': "%22",
  "<": "%3C",
  ">": "%3E",
  "`": "%60",
  "#": "%23",
  "&": "%26",
  "=": "%3D",
  "+": "%2B",
  "%": "%25",
};

const utf8Enc = new TextEncoder();

function toBytes(input: Uint8Array | string): Uint8Array {
  return typeof input === "string" ? utf8Enc.encode(input) : input;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function be(value: number, size: number): Uint8Array {
  const out = new Uint8Array(size);
  const v = value >>> 0;
  for (let i = size - 1, shift = 0; i >= 0; i--, shift += 8) {
    out[i] = shift >= 32 ? 0 : (v >>> shift) & 0xff;
  }
  return out;
}

function le4(value: number): Uint8Array {
  const out = new Uint8Array(4);
  const v = value >>> 0;
  out[0] = v & 0xff;
  out[1] = (v >>> 8) & 0xff;
  out[2] = (v >>> 16) & 0xff;
  out[3] = (v >>> 24) & 0xff;
  return out;
}

function readUIntBE(buf: Uint8Array, byteLength: number): number {
  let acc = 0;
  for (let i = 0; i < byteLength; i++) {
    acc = (acc * 256 + buf[i]) >>> 0;
  }
  return acc;
}

function readUInt32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

function base64Encode(bytes: Uint8Array): string {
  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    out += STANDARD[b0 >> 2];
    out += STANDARD[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < len ? STANDARD[((b1 & 15) << 2) | (b2 >> 6)] : "=";
    out += i + 2 < len ? STANDARD[b2 & 63] : "=";
  }
  return out;
}

// ── Pure TypeScript RFC 1321 MD5 ──────────────────────────────────────────────
const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

export function md5Hex(input: Uint8Array | string): string {
  const msg = toBytes(input);
  const bitLen = msg.length * 8;
  const padLen = ((56 - ((msg.length + 1) % 64)) + 64) % 64;
  const buf = new Uint8Array(msg.length + 1 + padLen + 8);
  buf.set(msg, 0);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(buf.length - 8, bitLen >>> 0, true);
  view.setUint32(buf.length - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let off = 0; off < buf.length; off += 64) {
    for (let j = 0; j < 16; j++) M[j] = view.getUint32(off + j * 4, true);
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const tmp = D;
      D = C;
      C = B;
      const sum = (A + F + MD5_K[i] + M[g]) >>> 0;
      const s = MD5_S[i];
      B = (B + (((sum << s) | (sum >>> (32 - s))) >>> 0)) >>> 0;
      A = tmp;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true);
  ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true);
  ov.setUint32(12, d0, true);
  let hex = "";
  for (let i = 0; i < 16; i++) hex += out[i].toString(16).padStart(2, "0");
  return hex;
}

function escapeQueryComponent(text: string): string {
  let out = "";
  for (const ch of text) {
    if (ch in MUST_ESCAPE) {
      out += MUST_ESCAPE[ch];
    } else if (ch > " " && ch <= "~") {
      out += ch;
    } else {
      for (const byte of utf8Enc.encode(ch)) {
        out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
      }
    }
  }
  return out;
}

export function encodeQuery(pairs: ReadonlyArray<readonly [string, string]>): string {
  return pairs.map(([k, v]) => `${escapeQueryComponent(k)}=${escapeQueryComponent(v)}`).join("&");
}

export function hashState(text: string): number {
  let value = FNV_OFFSET;
  for (const byte of utf8Enc.encode(text)) {
    const step = Math.imul(value ^ byte, FNV_PRIME) >>> 0;
    value = (step + Math.imul(step, 32)) >>> 0;
  }
  return value;
}

export function encodeField(text: string, config: Encoder): Uint8Array {
  const [xorBase, addBase, preXor, rotate, postAdd] = config;
  const chars = Array.from(text);
  const size = Math.max(chars.length + 2, 6);
  const out = new Uint8Array(size);

  chars.forEach((char, index) => {
    let value = (char.codePointAt(0)! ^ (xorBase + index)) & MASK32;
    value = (value + addBase + (170 & index)) % 256;
    if (preXor !== null) value ^= preXor;
    value = ((value << rotate) | (value >> (8 - rotate))) & 0xff;
    out[index] = ((value ^ 187) + postAdd) % 256;
  });

  for (let index = chars.length; index < size - 2; index++) {
    out[index] = (221 + index) & 0xff;
  }
  out[size - 2] = 0;
  out[size - 1] = chars.length & 0xff;
  return out;
}

function packPayload(fields: ReadonlyMap<number, Uint8Array>, order?: readonly number[], leadCount = false): Uint8Array {
  const keys = order ? [...order] : [...fields.keys()].sort((a, b) => a - b);
  const parts: Uint8Array[] = [];
  if (leadCount) parts.push(new Uint8Array([keys.length]));
  for (const key of keys) {
    const value = fields.get(key);
    if (!value) continue;
    parts.push(new Uint8Array([key, 0, value.length]), value);
  }
  return concatBytes(parts);
}

function mixState(timestamp: number, nonce: number, envCode: number = ENV_CODE): number {
  const folded = ((timestamp >>> 16) ^ (nonce >>> 16) ^ timestamp ^ nonce) & 0xffff;
  return (folded | (envCode << 16)) >>> 0;
}

function foldChecksum(values: ReadonlyArray<number | string>, mode: number): number {
  let accumulator = MASK32;
  for (const value of values) {
    let number: number;
    if (typeof value === "string") {
      const raw = utf8Enc.encode(value).subarray(0, 4);
      number = mode === 1 ? 0 : raw.length === 0 ? 0 : readUIntBE(raw, raw.length);
    } else {
      number = value;
    }
    accumulator = (accumulator ^ (number >>> 0)) >>> 0;
  }
  return accumulator >>> 0;
}

function rotl(value: number, bits: number): number {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}

function quarterRound(state: number[], a: number, b: number, c: number, d: number): void {
  state[a] = (state[a] + state[b]) >>> 0;
  state[d] = (state[d] ^ state[a]) >>> 0;
  state[d] = rotl(state[d], 16);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = (state[b] ^ state[c]) >>> 0;
  state[b] = rotl(state[b], 12);
  state[a] = (state[a] + state[b]) >>> 0;
  state[d] = (state[d] ^ state[a]) >>> 0;
  state[d] = rotl(state[d], 8);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = (state[b] ^ state[c]) >>> 0;
  state[b] = rotl(state[b], 7);
}

function keystream(state: readonly number[], rounds: number): number[] {
  const working = [...state];
  let done = 0;
  while (done < rounds) {
    quarterRound(working, 0, 4, 8, 12);
    quarterRound(working, 1, 5, 9, 13);
    quarterRound(working, 2, 6, 10, 14);
    quarterRound(working, 3, 7, 11, 15);
    done += 1;
    if (done >= rounds) break;
    quarterRound(working, 0, 5, 10, 15);
    quarterRound(working, 1, 6, 11, 12);
    quarterRound(working, 2, 7, 12, 13);
    quarterRound(working, 3, 4, 13, 14);
    done += 1;
  }
  return working.map((word, i) => (word + state[i]) >>> 0);
}

function crypt(key: readonly number[], rounds: number, payload: Uint8Array): Uint8Array {
  const state = [...CHACHA_INIT, ...key.map((word) => word >>> 0)];
  const length = payload.length;
  const wordCount = Math.ceil(length / 4);
  const words = new Array<number>(wordCount);
  for (let i = 0; i < wordCount; i++) {
    const slice = new Uint8Array(4);
    slice.set(payload.subarray(i * 4, Math.min(i * 4 + 4, length)));
    words[i] = readUInt32LE(slice, 0);
  }

  let offset = 0;
  while (offset + 16 < wordCount) {
    const block = keystream(state, rounds);
    state[12] = (state[12] + 1) >>> 0;
    for (let i = 0; i < 16; i++) words[offset + i] = (words[offset + i] ^ block[i]) >>> 0;
    offset += 16;
  }
  const block = keystream(state, rounds);
  for (let i = 0; i < wordCount - offset; i++) {
    words[offset + i] = (words[offset + i] ^ block[i]) >>> 0;
  }

  const out = new Uint8Array(wordCount * 4);
  const dv = new DataView(out.buffer);
  words.forEach((word, i) => dv.setUint32(i * 4, word >>> 0, true));
  return out.subarray(0, length);
}

function toCustomAlphabet(standard: string): string {
  let out = "";
  for (const ch of standard) {
    const index = STANDARD.indexOf(ch);
    out += index >= 0 ? ALPHABET[index] : ch;
  }
  return out;
}

export function seal(payload: Uint8Array, key: readonly number[]): string {
  const rounds = (key.reduce((sum, word) => sum + (word & 0xf), 0) & 0xf) + 5;
  const ciphertext = crypt(key, rounds, payload);
  const keyBytes = concatBytes(key.map((word) => le4(word)));
  let sumKey = 0;
  for (let i = 0; i < keyBytes.length; i++) sumKey += keyBytes[i];
  let sumCipher = 0;
  for (let i = 0; i < ciphertext.length; i++) sumCipher += ciphertext[i];
  const position = (sumKey + sumCipher) % (ciphertext.length + 1);
  const framed = concatBytes([
    new Uint8Array([ENVELOPE_TAG]),
    ciphertext.subarray(0, position),
    keyBytes,
    ciphertext.subarray(position),
  ]);
  return toCustomAlphabet(base64Encode(framed));
}

function clockNonce(): number {
  return Number((BigInt(Date.now()) * 1000n) & 0xffffffffn);
}

function randomKey(): number[] {
  const bytes = new Uint8Array(KEY_WORDS * 4);
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from({ length: KEY_WORDS }, (_, i) => readUInt32LE(bytes, i * 4));
}

export function dynosaurPayload(
  query: string,
  userAgent: string,
  options: {
    timestamp: number;
    nonce: number;
    sequence?: number;
    sdkVersion?: string;
    scmVersion?: string;
    page?: string;
    envCode?: number;
    ubCode?: number;
  }
): Uint8Array {
  const { timestamp, nonce, sequence = CALL_SEQUENCE_START } = options;
  const page = options.page ?? DEFAULT_PAGE;
  const sdkVersion = options.sdkVersion ?? DEFAULT_SDK_VERSION;
  const scmVersion = options.scmVersion ?? DEFAULT_SCM_VERSION;

  const fields = new Map<number, Uint8Array>([
    [0x21, encodeField("1", ENCODER_B)],
    [0x22, encodeField("1", ENCODER_B)],
    [0x23, encodeField("0", ENCODER_A)],
    [0x24, encodeField(String(mixState(timestamp, nonce, options.envCode)), ENCODER_A)],
    [0x25, encodeField(String(sequence), ENCODER_A)],
    [0x26, encodeField(String(options.envCode ?? ENV_CODE), ENCODER_A)],
    [0x27, encodeField(String(timestamp), ENCODER_A)],
    [0x28, encodeField(WEBGL_HASH, ENCODER_A)],
    [0x29, encodeField("0", ENCODER_A)],
    [0x2a, encodeField(sdkVersion, ENCODER_A)],
    [0x2b, be(hashState(""), 4)],
    [0x2c, encodeField(CANVAS_HASH, ENCODER_A)],
    [0x2d, encodeField("0", ENCODER_A)],
    [0x2e, be(hashState(query), 4)],
    [0x2f, encodeField(String(sequence), ENCODER_A)],
    [0x30, be(hashState(userAgent), 4)],
    [0x31, encodeField(scmVersion, ENCODER_A)],
    [0x32, encodeField(COMPONENT_VERSION, ENCODER_A)],
    [0x33, encodeField(DEVICE_HASH, ENCODER_A)],
    [0x34, encodeField(String(nonce), ENCODER_A)],
    [0x35, encodeField(page, ENCODER_A)],
    [0x36, encodeField(String(options.ubCode ?? UB_CODE), ENCODER_A)],
    [0x37, encodeField("0", ENCODER_A)],
    [0x38, be(VM_STATE_HASH, 4)],
    [0x20, encodeField("0", ENCODER_A)],
  ]);

  let checksum = 0;
  for (const key of [...fields.keys()].sort((a, b) => a - b)) {
    checksum ^= fields.get(key)![1];
  }
  fields.set(0x20, encodeField(String(checksum), ENCODER_B));

  return packPayload(fields);
}

export function gnarlyPayload(
  signedQuery: string,
  userAgent: string,
  options: {
    body?: Uint8Array | string;
    timestamp: number;
    nonce: number;
    nonce2: number;
    sequence?: number;
    sdkVersion?: string;
    scmVersion?: string;
    envCode?: number;
    ubCode?: number;
  }
): Uint8Array {
  const { timestamp, nonce, nonce2, sequence = CALL_SEQUENCE_START } = options;
  const sdkVersion = options.sdkVersion ?? DEFAULT_SDK_VERSION;
  const scmVersion = options.scmVersion ?? DEFAULT_SCM_VERSION;
  const body = options.body ?? new Uint8Array(0);

  const queryMd5 = md5Hex(signedQuery);
  const bodyMd5 = md5Hex(body);
  const agentMd5 = md5Hex(userAgent);
  const env = options.envCode ?? ENV_CODE;
  const ub = options.ubCode ?? UB_CODE;
  const mixed = mixState(timestamp, nonce, env);

  const covered: Array<number | string> = [
    0,
    env,
    ub,
    queryMd5,
    bodyMd5,
    agentMd5,
    timestamp,
    0,
    nonce,
    sdkVersion,
    scmVersion,
    CALL_SEQUENCE_START,
    sequence,
    sequence,
    mixed,
    nonce2,
  ];
  const first = foldChecksum(covered, 2);
  const second = foldChecksum([...covered, first], 1);

  const fields = new Map<number, Uint8Array>([
    [0x00, be(second, 4)],
    [0x01, be(env, 2)],
    [0x02, be(ub, 2)],
    [0x03, toBytes(queryMd5)],
    [0x04, toBytes(bodyMd5)],
    [0x05, toBytes(agentMd5)],
    [0x06, be(timestamp, 4)],
    [0x08, be(nonce, 4)],
    [0x09, toBytes(sdkVersion)],
    [0x0a, toBytes(scmVersion)],
    [0x0b, be(CALL_SEQUENCE_START, 2)],
    [0x0c, be(sequence, 2)],
    [0x0d, be(sequence, 2)],
    [0x0e, be(mixed, 4)],
    [0x0f, be(nonce2, 4)],
    [0x10, be(first, 4)],
  ]);

  return packPayload(fields, undefined, true);
}

let seqCounter = 1;

export interface SignOptions {
  msToken?: string;
  body?: Uint8Array | string;
  userAgent: string;
  timestamp?: number;
  nonce?: number;
  nonce2?: number;
  sequence?: number;
  sdkVersion?: string;
  scmVersion?: string;
  page?: string;
  envCode?: number;
  ubCode?: number;
}

export function signTikTokQuery(pairs: ReadonlyArray<readonly [string, string]>, options: SignOptions): string {
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
  const nonce = options.nonce ?? clockNonce();
  const nonce2 = options.nonce2 ?? (~nonce >>> 0);
  const sequence = options.sequence ?? seqCounter++;
  const msToken = options.msToken ?? "";

  const query = encodeQuery(pairs);
  const dynosaur = seal(
    dynosaurPayload(query, options.userAgent, {
      timestamp,
      nonce,
      sequence,
      sdkVersion: options.sdkVersion,
      scmVersion: options.scmVersion,
      page: options.page,
      envCode: options.envCode,
      ubCode: options.ubCode,
    }),
    randomKey()
  );

  const sealedQuery = `${query}&${DYNOSAUR_PARAM}=${dynosaur}&${MS_TOKEN_PARAM}=${msToken}`;
  const gnarly = seal(
    gnarlyPayload(sealedQuery, options.userAgent, {
      body: options.body,
      timestamp,
      nonce,
      nonce2,
      sequence,
      sdkVersion: options.sdkVersion,
      scmVersion: options.scmVersion,
      envCode: options.envCode,
      ubCode: options.ubCode,
    }),
    randomKey()
  );

  return `${sealedQuery}&${BOGUS_PARAM}=${BOGUS_VALUE}&${GNARLY_PARAM}=${gnarly}`;
}
