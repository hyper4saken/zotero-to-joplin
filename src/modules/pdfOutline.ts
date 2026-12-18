import { logDebug, logWarn } from "../utils/logger";
import type { AnnotationOutline } from "./types";

export interface OutlineEntry {
  title: string;
  pageIndex: number;
  depth: number;
}

export function waiveXrays<T>(value: T): T {
  try {
    const cu = (globalThis as any).Components?.utils;
    if (value && typeof cu?.waiveXrays === "function") {
      return cu.waiveXrays(value);
    }
  } catch {
    // Ignore when Components.utils is unavailable (e.g. Node unit tests).
  }
  return value;
}

function getSandboxGlobal(name: string): any {
  const local = (globalThis as any)[name];
  if (local !== undefined) return local;
  try {
    const win = (Zotero as any)?.getMainWindow?.();
    if (win?.[name] !== undefined) return win[name];
  } catch {
    // Ignore.
  }
  try {
    const cu = (globalThis as any).Components?.utils;
    if (
      typeof cu?.getGlobalForObject === "function" &&
      typeof Zotero !== "undefined"
    ) {
      const zGlobal = cu.getGlobalForObject(Zotero);
      if (zGlobal?.[name] !== undefined) return zGlobal[name];
    }
  } catch {
    // Ignore.
  }
  return undefined;
}

function decodeUtf8Bytes(bytes: Uint8Array): string {
  const TD = getSandboxGlobal("TextDecoder");
  if (TD) {
    try {
      return new TD("utf-8").decode(bytes);
    } catch {
      // Fall through to pure-JS UTF-8 decoder.
    }
  }
  let out = "";
  for (let i = 0; i < bytes.length;) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      out += String.fromCharCode(
        ((b0 & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f),
      );
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const cp =
        ((b0 & 0x07) << 18) |
        ((bytes[i++] & 0x3f) << 12) |
        ((bytes[i++] & 0x3f) << 6) |
        (bytes[i++] & 0x3f);
      out += String.fromCodePoint(cp);
    } else {
      out += "\uFFFD";
    }
  }
  return out;
}

export class PdfName {
  constructor(public readonly name: string) {}
}

export class PdfRef {
  constructor(
    public readonly objNum: number,
    public readonly gen: number,
  ) {}
}

export type PdfDict = Map<string, PdfValue>;
export type PdfValue =
  null | boolean | number | string | PdfName | PdfRef | PdfValue[] | PdfDict;

export interface PdfStream {
  dict: PdfDict;
  data: Uint8Array;
}

type XrefEntry =
  | { type: "inuse"; offset: number; gen: number }
  | { type: "compressed"; streamObj: number; index: number };

const PDF_DOC_EXTRAS: Record<number, number> = {
  0x80: 0x2022,
  0x81: 0x2020,
  0x82: 0x2021,
  0x83: 0x2026,
  0x84: 0x2014,
  0x85: 0x2013,
  0x86: 0x0192,
  0x87: 0x2044,
  0x88: 0x2039,
  0x89: 0x203a,
  0x8a: 0x2212,
  0x8b: 0x2030,
  0x8c: 0x201e,
  0x8d: 0x201c,
  0x8e: 0x201d,
  0x8f: 0x2018,
  0x90: 0x2019,
  0x91: 0x201a,
  0x92: 0x2122,
  0x93: 0xfb01,
  0x94: 0xfb02,
  0x95: 0x0141,
  0x96: 0x0152,
  0x97: 0x0160,
  0x98: 0x0178,
  0x99: 0x017d,
  0x9a: 0x0131,
  0x9b: 0x0142,
  0x9c: 0x0153,
  0x9d: 0x0161,
  0x9e: 0x017e,
  0xa0: 0x20ac,
};

function isWhitespace(byte: number): boolean {
  return (
    byte === 0x00 ||
    byte === 0x09 ||
    byte === 0x0a ||
    byte === 0x0c ||
    byte === 0x0d ||
    byte === 0x20
  );
}

function isDelimiter(byte: number): boolean {
  return (
    byte === 0x28 || // (
    byte === 0x29 || // )
    byte === 0x3c || // <
    byte === 0x3e || // >
    byte === 0x5b || // [
    byte === 0x5d || // ]
    byte === 0x7b || // {
    byte === 0x7d || // }
    byte === 0x2f || // /
    byte === 0x25 // %
  );
}

export function bytesToLatin1(
  bytes: Uint8Array,
  start = 0,
  end = bytes.length,
): string {
  let out = "";
  const chunkSize = 0x8000;
  for (let i = start; i < end; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(end, i + chunkSize));
    out += String.fromCharCode(...slice);
  }
  return out;
}

export function decodePdfString(raw: string): string {
  if (!raw) return "";

  if (
    raw.length >= 2 &&
    raw.charCodeAt(0) === 0xfe &&
    raw.charCodeAt(1) === 0xff
  ) {
    let out = "";
    for (let i = 2; i + 1 < raw.length; i += 2) {
      const code = (raw.charCodeAt(i) << 8) | raw.charCodeAt(i + 1);
      if (code !== 0) out += String.fromCharCode(code);
    }
    return out;
  }

  if (
    raw.length >= 2 &&
    raw.charCodeAt(0) === 0xff &&
    raw.charCodeAt(1) === 0xfe
  ) {
    let out = "";
    for (let i = 2; i + 1 < raw.length; i += 2) {
      const code = raw.charCodeAt(i) | (raw.charCodeAt(i + 1) << 8);
      if (code !== 0) out += String.fromCharCode(code);
    }
    return out;
  }

  if (
    raw.length >= 3 &&
    raw.charCodeAt(0) === 0xef &&
    raw.charCodeAt(1) === 0xbb &&
    raw.charCodeAt(2) === 0xbf
  ) {
    const bytes = new Uint8Array(raw.length - 3);
    for (let i = 3; i < raw.length; i++) {
      bytes[i - 3] = raw.charCodeAt(i) & 0xff;
    }
    return decodeUtf8Bytes(bytes);
  }

  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i) & 0xff;
    if (code === 0) continue;
    const mapped = PDF_DOC_EXTRAS[code];
    out += String.fromCharCode(mapped ?? code);
  }
  return out;
}

export class PdfTokenizer {
  public pos: number;

  constructor(
    private readonly bytes: Uint8Array,
    startPos = 0,
  ) {
    this.pos = startPos;
  }

  skipWhitespaceAndComments(): void {
    const len = this.bytes.length;
    while (this.pos < len) {
      const b = this.bytes[this.pos];
      if (isWhitespace(b)) {
        this.pos++;
        continue;
      }
      if (b === 0x25) {
        // % comment until end of line
        while (
          this.pos < len &&
          this.bytes[this.pos] !== 0x0a &&
          this.bytes[this.pos] !== 0x0d
        ) {
          this.pos++;
        }
        continue;
      }
      break;
    }
  }

  peekByte(): number {
    this.skipWhitespaceAndComments();
    return this.pos < this.bytes.length ? this.bytes[this.pos] : -1;
  }

  readToken(): string {
    this.skipWhitespaceAndComments();
    const len = this.bytes.length;
    if (this.pos >= len) return "";

    const b = this.bytes[this.pos];
    if (b === 0x3c && this.bytes[this.pos + 1] === 0x3c) {
      this.pos += 2;
      return "<<";
    }
    if (b === 0x3e && this.bytes[this.pos + 1] === 0x3e) {
      this.pos += 2;
      return ">>";
    }
    if (isDelimiter(b)) {
      this.pos++;
      return String.fromCharCode(b);
    }

    const start = this.pos;
    while (this.pos < len) {
      const ch = this.bytes[this.pos];
      if (isWhitespace(ch) || isDelimiter(ch)) break;
      this.pos++;
    }
    return bytesToLatin1(this.bytes, start, this.pos);
  }

  readValue(): PdfValue {
    this.skipWhitespaceAndComments();
    const len = this.bytes.length;
    if (this.pos >= len) return null;

    const b = this.bytes[this.pos];
    if (b === 0x28) return this.readLiteralString();
    if (b === 0x3c) {
      if (this.bytes[this.pos + 1] === 0x3c) return this.readDict();
      return this.readHexString();
    }
    if (b === 0x5b) return this.readArray();
    if (b === 0x2f) return this.readName();

    const token = this.readToken();
    if (token === "null") return null;
    if (token === "true") return true;
    if (token === "false") return false;

    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(token)) {
      const num = Number(token);
      if (Number.isInteger(num) && num >= 0) {
        const saved = this.pos;
        const tok2 = this.readToken();
        if (/^\d+$/.test(tok2)) {
          const tok3 = this.readToken();
          if (tok3 === "R") {
            return new PdfRef(num, Number(tok2));
          }
        }
        this.pos = saved;
      }
      return num;
    }

    return token;
  }

  private readName(): PdfName {
    this.pos++; // skip '/'
    const start = this.pos;
    while (this.pos < this.bytes.length) {
      const ch = this.bytes[this.pos];
      if (isWhitespace(ch) || isDelimiter(ch)) break;
      this.pos++;
    }
    const raw = bytesToLatin1(this.bytes, start, this.pos);
    const decoded = raw.replace(/#([0-9A-Fa-f]{2})/g, (_m, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
    return new PdfName(decoded);
  }

  private readLiteralString(): string {
    this.pos++; // skip '('
    let depth = 1;
    let out = "";
    const len = this.bytes.length;

    while (this.pos < len && depth > 0) {
      const b = this.bytes[this.pos++];
      if (b === 0x28) {
        depth++;
        out += "(";
      } else if (b === 0x29) {
        depth--;
        if (depth > 0) out += ")";
      } else if (b === 0x5c && this.pos < len) {
        const esc = this.bytes[this.pos++];
        switch (esc) {
          case 0x6e:
            out += "\n";
            break;
          case 0x72:
            out += "\r";
            break;
          case 0x74:
            out += "\t";
            break;
          case 0x62:
            out += "\b";
            break;
          case 0x66:
            out += "\f";
            break;
          case 0x0d:
            if (this.bytes[this.pos] === 0x0a) this.pos++;
            break;
          case 0x0a:
            break;
          default:
            if (esc >= 0x30 && esc <= 0x37) {
              let oct = String.fromCharCode(esc);
              for (let i = 0; i < 2 && this.pos < len; i++) {
                const next = this.bytes[this.pos];
                if (next >= 0x30 && next <= 0x37) {
                  oct += String.fromCharCode(next);
                  this.pos++;
                } else {
                  break;
                }
              }
              out += String.fromCharCode(parseInt(oct, 8) & 0xff);
            } else {
              out += String.fromCharCode(esc);
            }
            break;
        }
      } else {
        out += String.fromCharCode(b);
      }
    }
    return out;
  }

  private readHexString(): string {
    this.pos++; // skip '<'
    let hex = "";
    while (this.pos < this.bytes.length) {
      const b = this.bytes[this.pos++];
      if (b === 0x3e) break;
      if (!isWhitespace(b)) hex += String.fromCharCode(b);
    }
    if (hex.length % 2 === 1) hex += "0";
    let out = "";
    for (let i = 0; i < hex.length; i += 2) {
      const byte = parseInt(hex.slice(i, i + 2), 16);
      if (!Number.isNaN(byte)) out += String.fromCharCode(byte);
    }
    return out;
  }

  private readArray(): PdfValue[] {
    this.pos++; // skip '['
    const items: PdfValue[] = [];
    while (this.pos < this.bytes.length) {
      this.skipWhitespaceAndComments();
      if (this.bytes[this.pos] === 0x5d) {
        this.pos++;
        break;
      }
      const prev = this.pos;
      items.push(this.readValue());
      if (this.pos === prev) break;
    }
    return items;
  }

  private readDict(): PdfDict {
    this.pos += 2; // skip '<<'
    const dict: PdfDict = new Map();
    while (this.pos < this.bytes.length) {
      this.skipWhitespaceAndComments();
      if (this.bytes[this.pos] === 0x3e && this.bytes[this.pos + 1] === 0x3e) {
        this.pos += 2;
        break;
      }
      const prev = this.pos;
      const key = this.readValue();
      if (!(key instanceof PdfName)) {
        if (this.pos === prev) break;
        continue;
      }
      const val = this.readValue();
      dict.set(key.name, val);
    }
    return dict;
  }
}

interface HuffmanTable {
  maxBits: number;
  blCount: Int32Array;
  firstCode: Int32Array;
  firstSym: Int32Array;
  symbols: Int32Array;
}

const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
  83, 99, 115, 131, 163, 195, 227, 258,
];
const LEN_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5,
  5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769,
  1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11,
  11, 12, 12, 13, 13,
];
const CL_ORDER = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

function buildHuffmanTable(lengths: number[]): HuffmanTable {
  const maxBits = 15;
  const blCount = new Int32Array(maxBits + 1);
  let actualMax = 0;
  for (const len of lengths) {
    if (len > 0) {
      blCount[len]++;
      if (len > actualMax) actualMax = len;
    }
  }

  const firstCode = new Int32Array(maxBits + 1);
  const firstSym = new Int32Array(maxBits + 1);
  const offsets = new Int32Array(maxBits + 1);
  let code = 0;
  let total = 0;
  for (let len = 1; len <= actualMax; len++) {
    code = (code + blCount[len - 1]) << 1;
    firstCode[len] = code;
    firstSym[len] = total;
    offsets[len] = total;
    total += blCount[len];
  }

  const symbols = new Int32Array(total);
  for (let sym = 0; sym < lengths.length; sym++) {
    const len = lengths[sym];
    if (len > 0) {
      symbols[offsets[len]++] = sym;
    }
  }

  return { maxBits: actualMax, blCount, firstCode, firstSym, symbols };
}

const FIXED_LIT_TABLE = (() => {
  const lengths = new Array<number>(288);
  for (let i = 0; i <= 143; i++) lengths[i] = 8;
  for (let i = 144; i <= 255; i++) lengths[i] = 9;
  for (let i = 256; i <= 279; i++) lengths[i] = 7;
  for (let i = 280; i <= 287; i++) lengths[i] = 8;
  return buildHuffmanTable(lengths);
})();

const FIXED_DIST_TABLE = buildHuffmanTable(new Array<number>(32).fill(5));

class BitReader {
  private pos = 0;
  private bitBuf = 0;
  private bitCount = 0;

  constructor(private readonly data: Uint8Array) {}

  readBits(n: number): number {
    while (this.bitCount < n) {
      if (this.pos >= this.data.length) {
        throw new Error("Unexpected end of deflate stream");
      }
      this.bitBuf |= this.data[this.pos++] << this.bitCount;
      this.bitCount += 8;
    }
    const val = this.bitBuf & ((1 << n) - 1);
    this.bitBuf >>>= n;
    this.bitCount -= n;
    return val;
  }

  alignByte(): void {
    this.bitBuf = 0;
    this.bitCount = 0;
  }

  readBytes(len: number): Uint8Array {
    this.alignByte();
    if (this.pos + len > this.data.length) {
      throw new Error("Unexpected end of stored deflate block");
    }
    const slice = this.data.subarray(this.pos, this.pos + len);
    this.pos += len;
    return slice;
  }

  readUint16LE(): number {
    this.alignByte();
    if (this.pos + 2 > this.data.length) {
      throw new Error("Unexpected end of deflate stream");
    }
    const val = this.data[this.pos] | (this.data[this.pos + 1] << 8);
    this.pos += 2;
    return val;
  }
}

function decodeSymbol(reader: BitReader, table: HuffmanTable): number {
  let code = 0;
  for (let len = 1; len <= table.maxBits; len++) {
    code = (code << 1) | reader.readBits(1);
    const cnt = table.blCount[len];
    if (cnt > 0) {
      const diff = code - table.firstCode[len];
      if (diff >= 0 && diff < cnt) {
        return table.symbols[table.firstSym[len] + diff];
      }
    }
  }
  throw new Error("Invalid Huffman code in deflate stream");
}

function readDynamicTables(reader: BitReader): {
  litTable: HuffmanTable;
  distTable: HuffmanTable;
} {
  const hlit = reader.readBits(5) + 257;
  const hdist = reader.readBits(5) + 1;
  const hclen = reader.readBits(4) + 4;

  const clLengths = new Array<number>(19).fill(0);
  for (let i = 0; i < hclen; i++) {
    clLengths[CL_ORDER[i]] = reader.readBits(3);
  }
  const clTable = buildHuffmanTable(clLengths);

  const total = hlit + hdist;
  const lengths = new Array<number>(total).fill(0);
  let i = 0;
  while (i < total) {
    const sym = decodeSymbol(reader, clTable);
    if (sym < 16) {
      lengths[i++] = sym;
    } else if (sym === 16) {
      const repeat = reader.readBits(2) + 3;
      const prev = i > 0 ? lengths[i - 1] : 0;
      for (let r = 0; r < repeat && i < total; r++) lengths[i++] = prev;
    } else if (sym === 17) {
      const repeat = reader.readBits(3) + 3;
      for (let r = 0; r < repeat && i < total; r++) lengths[i++] = 0;
    } else {
      const repeat = reader.readBits(7) + 11;
      for (let r = 0; r < repeat && i < total; r++) lengths[i++] = 0;
    }
  }

  return {
    litTable: buildHuffmanTable(lengths.slice(0, hlit)),
    distTable: buildHuffmanTable(lengths.slice(hlit)),
  };
}

const MAX_INFLATE_BYTES = 64 * 1024 * 1024;

function inflateRaw(data: Uint8Array): Uint8Array {
  const reader = new BitReader(data);
  let out = new Uint8Array(Math.max(1024, data.length * 2));
  let outPos = 0;

  const ensureCapacity = (extra: number) => {
    if (outPos + extra > MAX_INFLATE_BYTES) {
      throw new Error("Deflate stream exceeded maximum size");
    }
    if (outPos + extra <= out.length) return;
    let nextLen = out.length * 2;
    while (nextLen < outPos + extra) nextLen *= 2;
    nextLen = Math.min(nextLen, MAX_INFLATE_BYTES);
    const grown = new Uint8Array(nextLen);
    grown.set(out.subarray(0, outPos));
    out = grown;
  };

  let bfinal = 0;
  while (bfinal === 0) {
    bfinal = reader.readBits(1);
    const btype = reader.readBits(2);

    if (btype === 0) {
      const len = reader.readUint16LE();
      const nlen = reader.readUint16LE();
      if ((len ^ 0xffff) !== nlen) {
        throw new Error("Invalid stored block length");
      }
      const block = reader.readBytes(len);
      ensureCapacity(len);
      out.set(block, outPos);
      outPos += len;
      continue;
    }

    if (btype === 3) {
      throw new Error("Invalid deflate block type");
    }

    const { litTable, distTable } =
      btype === 1
        ? { litTable: FIXED_LIT_TABLE, distTable: FIXED_DIST_TABLE }
        : readDynamicTables(reader);

    for (;;) {
      const sym = decodeSymbol(reader, litTable);
      if (sym < 256) {
        ensureCapacity(1);
        out[outPos++] = sym;
      } else if (sym === 256) {
        break;
      } else {
        const lenIdx = sym - 257;
        if (lenIdx < 0 || lenIdx >= LEN_BASE.length) {
          throw new Error("Invalid length code in deflate stream");
        }
        const length = LEN_BASE[lenIdx] + reader.readBits(LEN_EXTRA[lenIdx]);
        const distSym = decodeSymbol(reader, distTable);
        if (distSym < 0 || distSym >= DIST_BASE.length) {
          throw new Error("Invalid distance code in deflate stream");
        }
        const dist = DIST_BASE[distSym] + reader.readBits(DIST_EXTRA[distSym]);
        if (dist <= 0 || dist > outPos) {
          throw new Error("Invalid back-reference distance in deflate stream");
        }
        ensureCapacity(length);
        for (let k = 0; k < length; k++) {
          out[outPos] = out[outPos - dist];
          outPos++;
        }
      }
    }
  }

  return out.subarray(0, outPos);
}

async function inflateBytes(data: Uint8Array): Promise<Uint8Array | null> {
  if (!data.length) return new Uint8Array(0);

  if (data.length >= 2) {
    const cmf = data[0];
    const flg = data[1];
    if ((cmf & 0x0f) === 8 && ((cmf << 8) | flg) % 31 === 0) {
      const start = flg & 0x20 ? 6 : 2;
      try {
        return inflateRaw(data.subarray(start));
      } catch {
        // Fall through to raw deflate attempt.
      }
    }
  }

  try {
    return inflateRaw(data);
  } catch {
    return null;
  }
}

function unfilterPng(
  data: Uint8Array,
  predictor: number,
  columns: number,
  colors: number,
  bpc: number,
): Uint8Array {
  if (predictor < 10) return data;
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowBytes = Math.ceil((columns * colors * bpc) / 8);
  const stride = rowBytes + 1;
  const rows = Math.floor(data.length / stride);
  const out = new Uint8Array(rows * rowBytes);

  for (let row = 0; row < rows; row++) {
    const srcStart = row * stride;
    const dstStart = row * rowBytes;
    const filterType = data[srcStart];

    for (let col = 0; col < rowBytes; col++) {
      const raw = data[srcStart + 1 + col];
      const left = col >= bpp ? out[dstStart + col - bpp] : 0;
      const up = row > 0 ? out[dstStart - rowBytes + col] : 0;
      const upLeft =
        row > 0 && col >= bpp ? out[dstStart - rowBytes + col - bpp] : 0;

      let val = raw;
      if (filterType === 1) {
        val = (raw + left) & 0xff;
      } else if (filterType === 2) {
        val = (raw + up) & 0xff;
      } else if (filterType === 3) {
        val = (raw + ((left + up) >> 1)) & 0xff;
      } else if (filterType === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const pr = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        val = (raw + pr) & 0xff;
      }
      out[dstStart + col] = val;
    }
  }
  return out;
}

function readUintBE(bytes: Uint8Array, offset: number, width: number): number {
  let val = 0;
  for (let i = 0; i < width; i++) {
    val = val * 256 + (bytes[offset + i] ?? 0);
  }
  return val;
}

export function isPdfStream(val: unknown): val is PdfStream {
  return (
    Boolean(val) &&
    typeof val === "object" &&
    "dict" in (val as any) &&
    "data" in (val as any)
  );
}

export class PdfDocument {
  private xref = new Map<number, XrefEntry>();
  private objects = new Map<number, PdfValue | PdfStream>();
  private objStreams = new Map<
    number,
    { decoded: Uint8Array; offsets: Map<number, number> }
  >();
  private rootRef: PdfRef | null = null;
  private encrypted = false;

  constructor(private readonly bytes: Uint8Array) {}

  dispose(): void {
    this.xref.clear();
    this.objects.clear();
    this.objStreams.clear();
  }

  async init(): Promise<boolean> {
    const startOffset = this.findStartXref();
    if (startOffset < 0) return false;

    const visited = new Set<number>();
    let offset: number | null = startOffset;

    while (offset !== null && visited.size < 64) {
      if (visited.has(offset) || offset < 0 || offset >= this.bytes.length) {
        break;
      }
      visited.add(offset);

      const next = await this.loadXrefSection(offset);
      if (this.encrypted) return false;
      offset = next;
    }

    return this.rootRef !== null;
  }

  private findStartXref(): number {
    const tailStart = Math.max(0, this.bytes.length - 4096);
    const tail = bytesToLatin1(this.bytes, tailStart, this.bytes.length);
    const idx = tail.lastIndexOf("startxref");
    if (idx < 0) return -1;
    const match = tail.slice(idx + 9).match(/^\s*(\d+)/);
    return match ? Number(match[1]) : -1;
  }

  private async loadXrefSection(offset: number): Promise<number | null> {
    const tokenizer = new PdfTokenizer(this.bytes, offset);
    tokenizer.skipWhitespaceAndComments();
    const head = bytesToLatin1(
      this.bytes,
      tokenizer.pos,
      Math.min(this.bytes.length, tokenizer.pos + 4),
    );

    if (head === "xref") {
      tokenizer.pos += 4;
      for (;;) {
        const tok = tokenizer.readToken();
        if (!tok || tok === "trailer") break;
        if (!/^\d+$/.test(tok)) break;
        const startObj = Number(tok);
        const countTok = tokenizer.readToken();
        if (!/^\d+$/.test(countTok)) break;
        const count = Number(countTok);
        tokenizer.skipWhitespaceAndComments();

        for (let i = 0; i < count && tokenizer.pos < this.bytes.length; i++) {
          const line = bytesToLatin1(
            this.bytes,
            tokenizer.pos,
            Math.min(this.bytes.length, tokenizer.pos + 20),
          );
          tokenizer.pos += 20;
          const m = line.match(/^(\d{10})\s+(\d{5})\s+([nf])/);
          if (m && m[3] === "n" && !this.xref.has(startObj + i)) {
            this.xref.set(startObj + i, {
              type: "inuse",
              offset: Number(m[1]),
              gen: Number(m[2]),
            });
          }
        }
      }

      const trailer = tokenizer.readValue();
      if (!(trailer instanceof Map)) return null;
      return this.processTrailerDict(trailer);
    }

    // Cross-reference stream (PDF 1.5+)
    const parsed = await this.parseIndirectAt(offset);
    if (!isPdfStream(parsed)) return null;
    const { dict } = parsed;
    const type = dict.get("Type");
    if (!(type instanceof PdfName) || type.name !== "XRef") return null;

    const prev = await this.processTrailerDict(dict);
    if (this.encrypted) return null;

    const rawW = dict.get("W");
    if (!Array.isArray(rawW) || rawW.length < 3) return prev;
    const w0 = Number(rawW[0] || 0);
    const w1 = Number(rawW[1] || 0);
    const w2 = Number(rawW[2] || 0);
    const entrySize = w0 + w1 + w2;
    if (entrySize <= 0) return prev;

    const decoded = await this.decompressStream(parsed);
    if (!decoded) return prev;

    const size = Number(dict.get("Size") || 0);
    const rawIndex = dict.get("Index");
    const ranges: Array<[number, number]> = [];
    if (Array.isArray(rawIndex)) {
      for (let i = 0; i + 1 < rawIndex.length; i += 2) {
        ranges.push([Number(rawIndex[i]), Number(rawIndex[i + 1])]);
      }
    } else if (size > 0) {
      ranges.push([0, size]);
    }

    let pos = 0;
    for (const [startObj, count] of ranges) {
      for (let i = 0; i < count; i++) {
        if (pos + entrySize > decoded.length) break;
        const entryType = w0 === 0 ? 1 : readUintBE(decoded, pos, w0);
        const field1 = readUintBE(decoded, pos + w0, w1);
        const field2 = readUintBE(decoded, pos + w0 + w1, w2);
        pos += entrySize;

        const objNum = startObj + i;
        if (this.xref.has(objNum)) continue;
        if (entryType === 1) {
          this.xref.set(objNum, { type: "inuse", offset: field1, gen: field2 });
        } else if (entryType === 2) {
          this.xref.set(objNum, {
            type: "compressed",
            streamObj: field1,
            index: field2,
          });
        }
      }
    }

    return prev;
  }

  private async processTrailerDict(dict: PdfDict): Promise<number | null> {
    if (dict.has("Encrypt")) {
      this.encrypted = true;
      return null;
    }
    if (!this.rootRef) {
      const root = dict.get("Root");
      if (root instanceof PdfRef) this.rootRef = root;
    }
    const prev = dict.get("Prev");
    return typeof prev === "number" && Number.isFinite(prev) ? prev : null;
  }

  private async parseIndirectAt(
    offset: number,
  ): Promise<PdfValue | PdfStream | null> {
    if (offset < 0 || offset >= this.bytes.length) return null;
    const tokenizer = new PdfTokenizer(this.bytes, offset);
    const objTok = tokenizer.readToken();
    const genTok = tokenizer.readToken();
    const keyword = tokenizer.readToken();
    if (!/^\d+$/.test(objTok) || !/^\d+$/.test(genTok) || keyword !== "obj") {
      return null;
    }

    const value = tokenizer.readValue();
    tokenizer.skipWhitespaceAndComments();
    const next6 = bytesToLatin1(
      this.bytes,
      tokenizer.pos,
      Math.min(this.bytes.length, tokenizer.pos + 6),
    );
    if (next6 !== "stream" || !(value instanceof Map)) {
      return value;
    }

    tokenizer.pos += 6;
    if (this.bytes[tokenizer.pos] === 0x0d) tokenizer.pos++;
    if (this.bytes[tokenizer.pos] === 0x0a) tokenizer.pos++;

    const streamStart = tokenizer.pos;
    const rawLen = value.get("Length");
    let streamLen = -1;
    if (typeof rawLen === "number" && rawLen >= 0) {
      streamLen = rawLen;
    } else if (rawLen instanceof PdfRef) {
      const resolvedLen = await this.resolve(rawLen);
      if (typeof resolvedLen === "number" && resolvedLen >= 0) {
        streamLen = resolvedLen;
      }
    }

    if (streamLen >= 0 && streamStart + streamLen <= this.bytes.length) {
      return {
        dict: value,
        data: this.bytes.subarray(streamStart, streamStart + streamLen),
      };
    }

    // Fallback: scan for endstream
    const tail = bytesToLatin1(
      this.bytes,
      streamStart,
      Math.min(this.bytes.length, streamStart + 4 * 1024 * 1024),
    );
    const endIdx = tail.indexOf("endstream");
    if (endIdx < 0) return value;
    let endPos = streamStart + endIdx;
    if (endPos > streamStart && this.bytes[endPos - 1] === 0x0a) endPos--;
    if (endPos > streamStart && this.bytes[endPos - 1] === 0x0d) endPos--;
    return {
      dict: value,
      data: this.bytes.subarray(streamStart, endPos),
    };
  }

  async decompressStream(stream: PdfStream): Promise<Uint8Array | null> {
    const filter = stream.dict.get("Filter");
    let data: Uint8Array | null = stream.data;

    if (filter instanceof PdfName) {
      if (filter.name !== "FlateDecode") return null;
      data = await inflateBytes(data);
    } else if (Array.isArray(filter) && filter.length > 0) {
      for (const f of filter) {
        if (!(f instanceof PdfName) || f.name !== "FlateDecode" || !data) {
          return null;
        }
        data = await inflateBytes(data);
      }
    }
    if (!data) return null;

    const rawParms = await this.resolve(stream.dict.get("DecodeParms") ?? null);
    const parms = Array.isArray(rawParms) ? rawParms[0] : rawParms;
    if (parms instanceof Map) {
      const predictor = Number(parms.get("Predictor") || 1);
      if (predictor >= 10) {
        const columns = Number(parms.get("Columns") || 1);
        const colors = Number(parms.get("Colors") || 1);
        const bpc = Number(parms.get("BitsPerComponent") || 8);
        return unfilterPng(data, predictor, columns, colors, bpc);
      }
    }

    return data;
  }

  async getObject(objNum: number): Promise<PdfValue | PdfStream | null> {
    if (this.objects.has(objNum)) return this.objects.get(objNum) ?? null;

    const entry = this.xref.get(objNum);
    if (!entry) return null;

    // Seed placeholder to break indirect cycles.
    this.objects.set(objNum, null);

    const result =
      entry.type === "inuse"
        ? await this.parseIndirectAt(entry.offset)
        : await this.readFromObjStm(entry.streamObj, objNum);

    this.objects.set(objNum, result);
    return result;
  }

  private async readFromObjStm(
    streamObjNum: number,
    targetObjNum: number,
  ): Promise<PdfValue | null> {
    let cached = this.objStreams.get(streamObjNum);
    if (!cached) {
      const streamObj = await this.getObject(streamObjNum);
      if (!isPdfStream(streamObj)) return null;

      const decoded = await this.decompressStream(streamObj);
      if (!decoded) return null;

      const n = Number(streamObj.dict.get("N") || 0);
      const first = Number(streamObj.dict.get("First") || 0);
      if (n <= 0 || first < 0 || first > decoded.length) return null;

      const offsets = new Map<number, number>();
      const headerTok = new PdfTokenizer(decoded.subarray(0, first), 0);
      for (let i = 0; i < n; i++) {
        const numTok = headerTok.readToken();
        const offTok = headerTok.readToken();
        if (!/^\d+$/.test(numTok) || !/^\d+$/.test(offTok)) break;
        offsets.set(Number(numTok), first + Number(offTok));
      }
      cached = { decoded, offsets };
      this.objStreams.set(streamObjNum, cached);
    }

    const itemOffset = cached.offsets.get(targetObjNum);
    if (itemOffset === undefined || itemOffset >= cached.decoded.length) {
      return null;
    }

    const bodyTok = new PdfTokenizer(cached.decoded, itemOffset);
    return bodyTok.readValue();
  }

  async resolve(val: PdfValue | PdfStream | null): Promise<PdfValue | null> {
    let current: PdfValue | PdfStream | null = val;
    let hops = 0;
    while (current instanceof PdfRef && hops < 16) {
      current = await this.getObject(current.objNum);
      hops++;
    }
    return isPdfStream(current) ? current.dict : current;
  }

  async resolveDict(val: PdfValue | PdfStream | null): Promise<PdfDict | null> {
    const resolved = await this.resolve(val);
    return resolved instanceof Map ? resolved : null;
  }

  async resolveStream(
    val: PdfValue | PdfStream | null,
  ): Promise<PdfStream | null> {
    let current: PdfValue | PdfStream | null = val;
    let hops = 0;
    while (current instanceof PdfRef && hops < 16) {
      current = await this.getObject(current.objNum);
      hops++;
    }
    return isPdfStream(current) ? current : null;
  }

  async getPageRefs(): Promise<PdfRef[]> {
    if (!this.rootRef) return [];
    const root = await this.resolveDict(this.rootRef);
    if (!root) return [];
    const pagesRef = root.get("Pages") ?? null;
    const pageMap = await this.buildPageMap(pagesRef);
    const refs: PdfRef[] = [];
    for (const [objNum, pageIndex] of pageMap.entries()) {
      refs[pageIndex] = new PdfRef(objNum, 0);
    }
    return refs;
  }

  async extractOutline(): Promise<OutlineEntry[]> {
    if (!this.rootRef) return [];
    const root = await this.resolveDict(this.rootRef);
    if (!root) return [];

    const outlinesRef = root.get("Outlines");
    if (!outlinesRef) return [];
    const outlines = await this.resolveDict(outlinesRef);
    if (!outlines || !outlines.has("First")) return [];

    const pagesRef = root.get("Pages");
    const pageMap = await this.buildPageMap(pagesRef ?? null);
    if (!pageMap.size) return [];

    const namedDests = await this.buildNamedDests(root);
    const entries: OutlineEntry[] = [];
    const visited = new Set<number>();

    const walk = async (firstRef: PdfValue | undefined, depth: number) => {
      let current = firstRef;
      while (current instanceof PdfRef && entries.length < 5000) {
        if (visited.has(current.objNum)) break;
        visited.add(current.objNum);

        const item = await this.resolveDict(current);
        if (!item) break;

        const rawTitle = await this.resolve(item.get("Title") ?? null);
        const title =
          typeof rawTitle === "string"
            ? decodePdfString(rawTitle).replace(/\s+/g, " ").trim()
            : "";

        let pageIndex = -1;
        let destVal: PdfValue | null = item.get("Dest") ?? null;
        if (!destVal && item.has("A")) {
          const action = await this.resolveDict(item.get("A") ?? null);
          const s = action?.get("S");
          if (action && s instanceof PdfName && s.name === "GoTo") {
            destVal = action.get("D") ?? null;
          }
        }

        if (destVal) {
          pageIndex = await this.resolveDestPageIndex(
            destVal,
            pageMap,
            namedDests,
          );
        }

        if (title) {
          entries.push({ title, pageIndex, depth });
        }

        if (item.has("First")) {
          await walk(item.get("First"), depth + 1);
        }

        current = item.get("Next");
      }
    };

    await walk(outlines.get("First"), 0);
    return entries;
  }

  private async buildPageMap(
    pagesRef: PdfValue | null,
  ): Promise<Map<number, number>> {
    const pageMap = new Map<number, number>();
    const visited = new Set<number>();
    let nextPageIndex = 0;

    const walk = async (ref: PdfValue | null) => {
      if (!(ref instanceof PdfRef)) return;
      if (visited.has(ref.objNum)) return;
      visited.add(ref.objNum);

      const node = await this.resolveDict(ref);
      if (!node) return;

      const kids = await this.resolve(node.get("Kids") ?? null);
      if (Array.isArray(kids)) {
        for (const kid of kids) {
          await walk(kid);
        }
        return;
      }

      const type = node.get("Type");
      if (!(type instanceof PdfName) || type.name === "Page") {
        pageMap.set(ref.objNum, nextPageIndex++);
      }
    };

    await walk(pagesRef);
    return pageMap;
  }

  private async buildNamedDests(root: PdfDict): Promise<Map<string, PdfValue>> {
    const namedDests = new Map<string, PdfValue>();

    const oldDests = await this.resolveDict(root.get("Dests") ?? null);
    if (oldDests) {
      for (const [key, val] of oldDests.entries()) {
        namedDests.set(key, val);
      }
    }

    const names = await this.resolveDict(root.get("Names") ?? null);
    const destsTree = names
      ? await this.resolveDict(names.get("Dests") ?? null)
      : null;
    if (destsTree) {
      const visited = new Set<number>();
      const walkNameTree = async (nodeRef: PdfValue) => {
        if (nodeRef instanceof PdfRef) {
          if (visited.has(nodeRef.objNum)) return;
          visited.add(nodeRef.objNum);
        }
        const node = await this.resolveDict(nodeRef);
        if (!node) return;

        const pairs = await this.resolve(node.get("Names") ?? null);
        if (Array.isArray(pairs)) {
          for (let i = 0; i + 1 < pairs.length; i += 2) {
            const key = pairs[i];
            if (typeof key === "string") {
              namedDests.set(decodePdfString(key), pairs[i + 1]);
            }
          }
        }

        const kids = await this.resolve(node.get("Kids") ?? null);
        if (Array.isArray(kids)) {
          for (const kid of kids) {
            await walkNameTree(kid);
          }
        }
      };

      await walkNameTree(destsTree);
    }

    return namedDests;
  }

  private async resolveDestPageIndex(
    destVal: PdfValue,
    pageMap: Map<number, number>,
    namedDests: Map<string, PdfValue>,
  ): Promise<number> {
    let resolved = await this.resolve(destVal);
    if (resolved instanceof PdfName) {
      resolved = namedDests.get(resolved.name) ?? null;
      resolved = await this.resolve(resolved);
    } else if (typeof resolved === "string") {
      const decoded = decodePdfString(resolved);
      resolved = namedDests.get(decoded) ?? namedDests.get(resolved) ?? null;
      resolved = await this.resolve(resolved);
    }

    if (resolved instanceof Map && resolved.has("D")) {
      resolved = await this.resolve(resolved.get("D") ?? null);
    }

    if (Array.isArray(resolved) && resolved.length > 0) {
      const pageRef = resolved[0];
      if (pageRef instanceof PdfRef) {
        return pageMap.get(pageRef.objNum) ?? -1;
      }
      if (typeof pageRef === "number" && Number.isInteger(pageRef)) {
        return pageRef >= 0 ? pageRef : -1;
      }
    }

    return -1;
  }
}

export function flattenReaderOutline(
  items: any,
  depth = 0,
  out: OutlineEntry[] = [],
): OutlineEntry[] {
  const list = waiveXrays(items);
  if (!list || typeof list.length !== "number") return out;
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item) continue;
    const title = String(item.title || "")
      .replace(/\s+/g, " ")
      .trim();
    const rawPageIndex =
      item.location?.position?.pageIndex ??
      item.location?.pageIndex ??
      item.position?.pageIndex ??
      item.pageIndex;
    const pageIndex =
      typeof rawPageIndex === "number" && Number.isInteger(rawPageIndex)
        ? rawPageIndex
        : -1;
    if (title) {
      out.push({ title, pageIndex, depth });
    }
    if (
      item.items &&
      typeof item.items.length === "number" &&
      item.items.length > 0
    ) {
      flattenReaderOutline(item.items, depth + 1, out);
    }
  }
  return out;
}

export async function extractPdfOutlineFromBytes(
  bytes: Uint8Array,
): Promise<OutlineEntry[]> {
  try {
    const doc = new PdfDocument(bytes);
    if (!(await doc.init())) return [];
    return await doc.extractOutline();
  } catch {
    return [];
  }
}

function binaryStringToBytes(raw: string): Uint8Array {
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i) & 0xff;
  }
  return out;
}

async function readFileBytes(path: string): Promise<Uint8Array | null> {
  try {
    const ioUtils = getSandboxGlobal("IOUtils");
    if (typeof ioUtils?.read === "function") {
      const result = waiveXrays(await ioUtils.read(path));
      if (result && typeof result.length === "number") {
        return new Uint8Array(result);
      }
    }
  } catch (error) {
    void logDebug(
      `PDF outline: IOUtils.read failed for ${path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  try {
    const zf = (Zotero as any).File;
    if (typeof zf?.getBinaryContentsAsync === "function") {
      const raw = await zf.getBinaryContentsAsync(path);
      if (typeof raw === "string" && raw.length) {
        return binaryStringToBytes(raw);
      }
    }
  } catch (error) {
    void logDebug(
      `PDF outline: getBinaryContentsAsync failed for ${path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  try {
    const zf = (Zotero as any).File;
    const file = zf?.pathToFile?.(path);
    if (file && typeof zf?.getBinaryContents === "function") {
      const raw = String(zf.getBinaryContents(file) || "");
      if (raw.length) return binaryStringToBytes(raw);
    }
  } catch (error) {
    void logDebug(
      `PDF outline: getBinaryContents failed for ${path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  return null;
}

export async function readAttachmentPdfBytes(
  attachment: Zotero.Item,
): Promise<Uint8Array | null> {
  const contentType = String(
    (attachment as any).attachmentContentType || "",
  ).toLowerCase();
  const filename = String(
    (attachment as any).attachmentFilename || "",
  ).toLowerCase();
  const isPdf =
    (attachment as any).isPDFAttachment?.() ||
    contentType.includes("pdf") ||
    filename.endsWith(".pdf");
  if (!isPdf) return null;

  const path =
    typeof (attachment as any).getFilePathAsync === "function"
      ? await (attachment as any).getFilePathAsync()
      : (attachment as any).getFilePath?.();
  if (!path) {
    void logDebug(
      `PDF outline: no local file path for attachment ${attachment.key}`,
    );
    return null;
  }

  const bytes = await readFileBytes(String(path));
  if (!bytes || !bytes.length) {
    void logWarn(
      `PDF outline: failed to read bytes for attachment ${attachment.key}`,
    );
    return null;
  }
  return bytes;
}

export async function loadAttachmentPdfDocument(
  attachment: Zotero.Item,
): Promise<PdfDocument | null> {
  const bytes = await readAttachmentPdfBytes(attachment);
  if (!bytes) return null;
  const doc = new PdfDocument(bytes);
  if (!(await doc.init())) {
    doc.dispose();
    return null;
  }
  return doc;
}

export async function getAttachmentOutline(
  attachment: Zotero.Item,
  sharedDocLoader?: () => Promise<PdfDocument | null>,
): Promise<OutlineEntry[]> {
  try {
    const readers = waiveXrays((Zotero as any).Reader?._readers);
    let reader: any;
    if (readers && typeof readers.length === "number") {
      for (let i = 0; i < readers.length; i++) {
        const candidate = readers[i];
        if (candidate?.itemID === attachment.id) {
          reader = candidate;
          break;
        }
      }
    }
    const readerOutline = waiveXrays(reader?._internalReader?._state?.outline);
    if (
      readerOutline &&
      typeof readerOutline.length === "number" &&
      readerOutline.length > 0
    ) {
      const flattened = flattenReaderOutline(readerOutline);
      if (flattened.some((entry) => entry.pageIndex >= 0)) {
        void logDebug(
          `PDF outline: attachment ${attachment.key} from open reader -> ${flattened.length} entries`,
        );
        return flattened;
      }
      void logDebug(
        `PDF outline: open reader outline for ${attachment.key} lacked page indices; falling back to PDF parsing`,
      );
    }
  } catch {
    // Ignore reader inspection failures and fall back to file parsing.
  }

  let ownedDoc: PdfDocument | null = null;
  try {
    const doc = sharedDocLoader
      ? await sharedDocLoader()
      : (ownedDoc = await loadAttachmentPdfDocument(attachment));
    if (!doc) return [];

    const outline = await doc.extractOutline();
    void logDebug(
      `PDF outline: attachment ${attachment.key} -> ${outline.length} entries`,
    );
    return outline;
  } catch (error) {
    void logWarn(
      `PDF outline: failed for attachment ${attachment.key}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return [];
  } finally {
    ownedDoc?.dispose();
  }
}

/**
 * Return the deepest outline heading covering `pageIndex` by picking the last
 * pre-order entry whose start page is at or before `pageIndex`.
 */
export function resolveChapterTitle(
  outline: OutlineEntry[],
  pageIndex: number,
): string | undefined {
  if (pageIndex < 0 || !outline.length) return undefined;
  let best: OutlineEntry | undefined;
  for (const entry of outline) {
    if (entry.pageIndex >= 0 && entry.pageIndex <= pageIndex) {
      best = entry;
    }
  }
  const title = best?.title?.trim();
  return title || undefined;
}

/**
 * Resolve the multi-level outline ancestry (`Chapter -> Section -> Context`)
 * for a zero-based `pageIndex` from pre-order `OutlineEntry` items.
 */
export function resolveOutlineHierarchy(
  outline: OutlineEntry[],
  pageIndex: number,
): AnnotationOutline | undefined {
  if (pageIndex < 0 || !outline.length) return undefined;

  let activeIndex = -1;
  for (let i = 0; i < outline.length; i++) {
    const entry = outline[i];
    if (entry.pageIndex >= 0 && entry.pageIndex <= pageIndex) {
      activeIndex = i;
    }
  }
  if (activeIndex < 0) return undefined;

  let minDepth = outline[0].depth;
  for (let i = 1; i < outline.length; i++) {
    if (outline[i].depth < minDepth) {
      minDepth = outline[i].depth;
    }
  }
  const depthOffset = minDepth > 0 ? minDepth : 0;

  const chain: OutlineEntry[] = [outline[activeIndex]];
  let currentMinDepth = outline[activeIndex].depth;
  for (let i = activeIndex - 1; i >= 0; i--) {
    const entry = outline[i];
    if (
      entry.depth < currentMinDepth &&
      (entry.pageIndex < 0 || entry.pageIndex <= pageIndex)
    ) {
      chain.unshift(entry);
      currentMinDepth = entry.depth;
    }
  }

  const hierarchy: AnnotationOutline = {};
  for (const entry of chain) {
    const title = entry.title?.trim();
    if (!title) continue;
    const normalizedDepth = entry.depth - depthOffset;
    if (normalizedDepth === 0) {
      hierarchy.chapter = title;
    } else if (normalizedDepth === 1) {
      hierarchy.section = title;
    } else if (normalizedDepth >= 2) {
      hierarchy.context = title;
    }
  }

  if (!hierarchy.chapter && !hierarchy.section && !hierarchy.context) {
    return undefined;
  }
  return hierarchy;
}
