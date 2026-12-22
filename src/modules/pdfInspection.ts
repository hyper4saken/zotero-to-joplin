import { logDebug, logWarn } from "../utils/logger";
import type { AnnotationFormat, AnnotationOutline } from "./types";

export interface OutlineEntry {
  title: string;
  pageIndex: number;
  depth: number;
}

function waiveXrays<T>(value: T): T {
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

class PdfName {
  constructor(public readonly name: string) {}
}

class PdfRef {
  constructor(
    public readonly objNum: number,
    public readonly gen: number,
  ) {}
}

type PdfDict = Map<string, PdfValue>;
type PdfValue =
  null | boolean | number | string | PdfName | PdfRef | PdfValue[] | PdfDict;

interface PdfStream {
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

function bytesToLatin1(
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

function decodePdfString(raw: string): string {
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

class PdfTokenizer {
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

function isPdfStream(val: unknown): val is PdfStream {
  return (
    Boolean(val) &&
    typeof val === "object" &&
    "dict" in (val as any) &&
    "data" in (val as any)
  );
}

class PdfDocument {
  private xref = new Map<number, XrefEntry>();
  private objects = new Map<number, PdfValue | PdfStream>();
  private objStreams = new Map<
    number,
    { decoded: Uint8Array; offsets: Map<number, number> }
  >();
  private rootRef: PdfRef | null = null;
  private encrypted = false;
  private pageRefsCache: PdfRef[] | null = null;

  constructor(private readonly bytes: Uint8Array) {}

  dispose(): void {
    this.xref.clear();
    this.objects.clear();
    this.objStreams.clear();
    this.pageRefsCache = null;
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
    if (this.pageRefsCache) return this.pageRefsCache;
    if (!this.rootRef) return [];
    const root = await this.resolveDict(this.rootRef);
    if (!root) return [];
    const pagesRef = root.get("Pages") ?? null;
    const pageMap = await this.buildPageMap(pagesRef);
    const refs: PdfRef[] = [];
    for (const [objNum, pageIndex] of pageMap.entries()) {
      refs[pageIndex] = new PdfRef(objNum, 0);
    }
    this.pageRefsCache = refs;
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

function flattenReaderOutline(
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

async function readAttachmentPdfBytes(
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

async function loadAttachmentPdfDocument(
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

/**
 * Resolve the multi-level outline ancestry (`Chapter -> Section -> Context`)
 * for a zero-based `pageIndex` from pre-order `OutlineEntry` items.
 */
function resolveOutlineHierarchy(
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

interface PdfTextSpan {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CodeTextTarget {
  key: string;
  pageIndex: number;
  rects: number[][];
  fallbackText: string;
}

interface PdfFontDecoder {
  decode: (raw: string) => { text: string; widthEm: number };
  spaceWidthEm: number;
}

type Matrix = [number, number, number, number, number, number];

const IDENTITY_MATRIX: Matrix = [1, 0, 0, 1, 0, 0];

const WIN_ANSI_EXTRAS: Record<number, number> = {
  0x80: 0x20ac,
  0x82: 0x201a,
  0x83: 0x0192,
  0x84: 0x201e,
  0x85: 0x2026,
  0x86: 0x2020,
  0x87: 0x2021,
  0x88: 0x02c6,
  0x89: 0x2030,
  0x8a: 0x0160,
  0x8b: 0x2039,
  0x8c: 0x0152,
  0x8e: 0x017d,
  0x91: 0x2018,
  0x92: 0x2019,
  0x93: 0x201c,
  0x94: 0x201d,
  0x95: 0x2022,
  0x96: 0x2013,
  0x97: 0x2014,
  0x98: 0x02dc,
  0x99: 0x2122,
  0x9a: 0x0161,
  0x9b: 0x203a,
  0x9c: 0x0153,
  0x9e: 0x017e,
  0x9f: 0x0178,
};

const MAC_ROMAN_EXTRAS: Record<number, number> = {
  0x80: 0x00c4,
  0x81: 0x00c5,
  0x82: 0x00c7,
  0x83: 0x00c9,
  0x84: 0x00d1,
  0x85: 0x00d6,
  0x86: 0x00dc,
  0x87: 0x00e1,
  0x88: 0x00e0,
  0x89: 0x00e2,
  0x8a: 0x00e4,
  0x8b: 0x00e3,
  0x8c: 0x00e5,
  0x8d: 0x00e7,
  0x8e: 0x00e9,
  0x8f: 0x00e8,
  0x90: 0x00ea,
  0x91: 0x00eb,
  0x92: 0x00ed,
  0x93: 0x00ec,
  0x94: 0x00ee,
  0x95: 0x00ef,
  0x96: 0x00f1,
  0x97: 0x00f3,
  0x98: 0x00f2,
  0x99: 0x00f4,
  0x9a: 0x00f6,
  0x9b: 0x00f5,
  0x9c: 0x00fa,
  0x9d: 0x00f9,
  0x9e: 0x00fb,
  0x9f: 0x00fc,
  0xa0: 0x2020,
  0xa1: 0x00b0,
  0xa2: 0x00a2,
  0xa3: 0x00a3,
  0xa4: 0x00a7,
  0xa5: 0x2022,
  0xa6: 0x00b6,
  0xa7: 0x00df,
  0xa8: 0x00ae,
  0xa9: 0x00a9,
  0xaa: 0x2122,
  0xab: 0x00b4,
  0xac: 0x00a8,
  0xad: 0x2260,
  0xae: 0x00c6,
  0xaf: 0x00d8,
  0xb0: 0x221e,
  0xb1: 0x00b1,
  0xb2: 0x2264,
  0xb3: 0x2265,
  0xb4: 0x00a5,
  0xb5: 0x00b5,
  0xb6: 0x2202,
  0xb7: 0x2211,
  0xb8: 0x220f,
  0xb9: 0x03c0,
  0xba: 0x222b,
  0xbb: 0x00aa,
  0xbc: 0x00ba,
  0xbd: 0x03a9,
  0xbe: 0x00e6,
  0xbf: 0x00f8,
  0xc0: 0x00bf,
  0xc1: 0x00a1,
  0xc2: 0x00ac,
  0xc3: 0x221a,
  0xc4: 0x0192,
  0xc5: 0x2248,
  0xc6: 0x2206,
  0xc7: 0x00ab,
  0xc8: 0x00bb,
  0xc9: 0x2026,
  0xca: 0x00a0,
  0xcb: 0x00c0,
  0xcc: 0x00c3,
  0xcd: 0x00d5,
  0xce: 0x0152,
  0xcf: 0x0153,
  0xd0: 0x2013,
  0xd1: 0x2014,
  0xd2: 0x201c,
  0xd3: 0x201d,
  0xd4: 0x2018,
  0xd5: 0x2019,
  0xd6: 0x00f7,
  0xd7: 0x25ca,
  0xd8: 0x00ff,
  0xd9: 0x0178,
  0xda: 0x2044,
  0xdb: 0x20ac,
  0xdc: 0x2039,
  0xdd: 0x203a,
  0xde: 0xfb01,
  0xdf: 0xfb02,
  0xe0: 0x2021,
  0xe1: 0x00b7,
  0xe2: 0x201a,
  0xe3: 0x201e,
  0xe4: 0x2030,
  0xe5: 0x00c2,
  0xe6: 0x00ca,
  0xe7: 0x00c1,
  0xe8: 0x00cb,
  0xe9: 0x00c8,
  0xea: 0x00cd,
  0xeb: 0x00ce,
  0xec: 0x00cf,
  0xed: 0x00cc,
  0xee: 0x00d3,
  0xef: 0x00d4,
  0xf1: 0x00d2,
  0xf2: 0x00da,
  0xf3: 0x00db,
  0xf4: 0x00d9,
  0xf5: 0x0131,
  0xf6: 0x02c6,
  0xf7: 0x02dc,
  0xf8: 0x00af,
  0xf9: 0x02d8,
  0xfa: 0x02d9,
  0xfb: 0x02da,
  0xfc: 0x00b8,
  0xfd: 0x02dd,
  0xfe: 0x02db,
  0xff: 0x02c7,
};

const GLYPH_NAME_TO_TEXT: Record<string, string> = {
  space: " ",
  exclam: "!",
  quotedbl: '"',
  numbersign: "#",
  dollar: "$",
  percent: "%",
  ampersand: "&",
  quotesingle: "'",
  quoteright: "’",
  quoteleft: "‘",
  quotedblleft: "“",
  quotedblright: "”",
  parenleft: "(",
  parenright: ")",
  asterisk: "*",
  plus: "+",
  comma: ",",
  hyphen: "-",
  minus: "-",
  endash: "–",
  emdash: "—",
  period: ".",
  slash: "/",
  zero: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  colon: ":",
  semicolon: ";",
  less: "<",
  equal: "=",
  greater: ">",
  question: "?",
  at: "@",
  bracketleft: "[",
  backslash: "\\",
  bracketright: "]",
  asciicircum: "^",
  underscore: "_",
  grave: "`",
  braceleft: "{",
  bar: "|",
  braceright: "}",
  asciitilde: "~",
  bullet: "•",
  ellipsis: "…",
  fi: "fi",
  fl: "fl",
};

function glyphNameToText(name: string): string | null {
  if (name in GLYPH_NAME_TO_TEXT) return GLYPH_NAME_TO_TEXT[name];
  if (name.length === 1) return name;
  const uniMatch = name.match(/^uni([0-9A-Fa-f]{4})$/);
  if (uniMatch) return String.fromCharCode(parseInt(uniMatch[1], 16));
  const uMatch = name.match(/^u([0-9A-Fa-f]{4,6})$/);
  if (uMatch) return String.fromCodePoint(parseInt(uMatch[1], 16));
  return null;
}

function decodeCMapHexValue(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (!clean.length) return "";
  if (clean.length <= 2) {
    return String.fromCharCode(parseInt(clean, 16));
  }
  let out = "";
  for (let i = 0; i + 3 < clean.length; i += 4) {
    out += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16));
  }
  return out;
}

function parseToUnicodeCMap(bytes: Uint8Array): {
  map: Map<number, string>;
  twoByte: boolean;
} {
  const text = bytesToLatin1(bytes);
  const map = new Map<number, string>();
  let twoByte = false;

  const bfCharRe = /beginbfchar\s*([\s\S]*?)\s*endbfchar/g;
  for (const block of text.matchAll(bfCharRe)) {
    const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    for (const pair of block[1].matchAll(pairRe)) {
      if (pair[1].length > 2) twoByte = true;
      const code = parseInt(pair[1], 16);
      map.set(code, decodeCMapHexValue(pair[2]));
    }
  }

  const bfRangeRe = /beginbfrange\s*([\s\S]*?)\s*endbfrange/g;
  for (const block of text.matchAll(bfRangeRe)) {
    const rangeBody = block[1];
    const lineRe =
      /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([\s\S]*?)\])/g;
    for (const m of rangeBody.matchAll(lineRe)) {
      if (m[1].length > 2 || m[2].length > 2) twoByte = true;
      const start = parseInt(m[1], 16);
      const end = parseInt(m[2], 16);
      if (m[3] !== undefined) {
        const dstBase = decodeCMapHexValue(m[3]);
        if (!dstBase) continue;
        const lastIdx = dstBase.length - 1;
        const prefix = dstBase.slice(0, lastIdx);
        const startChar = dstBase.charCodeAt(lastIdx);
        for (let code = start; code <= end && code - start < 4096; code++) {
          map.set(
            code,
            prefix + String.fromCharCode(startChar + (code - start)),
          );
        }
      } else if (m[4] !== undefined) {
        const items = [...m[4].matchAll(/<([0-9A-Fa-f]+)>/g)];
        for (let i = 0; i < items.length && start + i <= end; i++) {
          map.set(start + i, decodeCMapHexValue(items[i][1]));
        }
      }
    }
  }

  return { map, twoByte };
}

function decodeByteWithBase(byte: number, base: "win" | "mac"): string {
  const table = base === "mac" ? MAC_ROMAN_EXTRAS : WIN_ANSI_EXTRAS;
  const mapped = table[byte];
  if (mapped !== undefined) return String.fromCharCode(mapped);
  return String.fromCharCode(byte);
}

async function buildFontDecoder(
  doc: PdfDocument,
  fontVal: PdfValue | null,
): Promise<PdfFontDecoder> {
  const fallback: PdfFontDecoder = {
    decode: (raw: string) => ({
      text: raw,
      widthEm: raw.length * 0.5,
    }),
    spaceWidthEm: 0.5,
  };

  const fontDict = await doc.resolveDict(fontVal);
  if (!fontDict) return fallback;

  let toUnicodeMap: Map<number, string> | null = null;
  let twoByte = false;
  const toUnicodeStream = await doc.resolveStream(
    fontDict.get("ToUnicode") ?? null,
  );
  if (toUnicodeStream) {
    const decoded = await doc.decompressStream(toUnicodeStream);
    if (decoded) {
      const parsed = parseToUnicodeCMap(decoded);
      if (parsed.map.size) {
        toUnicodeMap = parsed.map;
        twoByte = parsed.twoByte;
      }
    }
  }

  let baseEncoding: "win" | "mac" = "win";
  const differences = new Map<number, string>();
  const encodingVal = await doc.resolve(fontDict.get("Encoding") ?? null);
  if (encodingVal instanceof PdfName) {
    if (encodingVal.name === "MacRomanEncoding") baseEncoding = "mac";
  } else if (encodingVal instanceof Map) {
    const baseName = encodingVal.get("BaseEncoding");
    if (baseName instanceof PdfName && baseName.name === "MacRomanEncoding") {
      baseEncoding = "mac";
    }
    const diffs = await doc.resolve(encodingVal.get("Differences") ?? null);
    if (Array.isArray(diffs)) {
      let currentCode = 0;
      for (const entry of diffs) {
        if (typeof entry === "number") {
          currentCode = entry;
        } else if (entry instanceof PdfName) {
          const glyph = glyphNameToText(entry.name);
          if (glyph !== null) differences.set(currentCode, glyph);
          currentCode++;
        }
      }
    }
  }

  const subtype = fontDict.get("Subtype");
  if (subtype instanceof PdfName && subtype.name === "Type0" && !toUnicodeMap) {
    twoByte = true;
  }

  const firstChar = Number(fontDict.get("FirstChar") ?? 0);
  const rawWidths = await doc.resolve(fontDict.get("Widths") ?? null);
  const widths = Array.isArray(rawWidths)
    ? rawWidths.map((w) => (typeof w === "number" ? w : 500))
    : null;

  const charWidthEm = (code: number): number => {
    if (widths && code >= firstChar && code - firstChar < widths.length) {
      const w = widths[code - firstChar];
      if (w > 0) return w / 1000;
    }
    return 0.5;
  };

  const spaceWidthEm = charWidthEm(32);

  return {
    spaceWidthEm,
    decode: (raw: string) => {
      let text = "";
      let widthEm = 0;
      if (twoByte) {
        for (let i = 0; i + 1 < raw.length; i += 2) {
          const code = (raw.charCodeAt(i) << 8) | raw.charCodeAt(i + 1);
          const mapped = toUnicodeMap?.get(code);
          if (mapped !== undefined) {
            text += mapped;
          } else if (code >= 0x20 && code <= 0x7e) {
            text += String.fromCharCode(code);
          }
          widthEm += 0.5;
        }
      } else {
        for (let i = 0; i < raw.length; i++) {
          const code = raw.charCodeAt(i) & 0xff;
          const mapped =
            toUnicodeMap?.get(code) ??
            differences.get(code) ??
            decodeByteWithBase(code, baseEncoding);
          text += mapped;
          widthEm += charWidthEm(code);
        }
      }
      return { text, widthEm };
    },
  };
}

function multiplyMatrix(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

function translateMatrix(tx: number, ty: number, m: Matrix): Matrix {
  return multiplyMatrix([1, 0, 0, 1, tx, ty], m);
}

interface TextState {
  fontName: string;
  fontSize: number;
  tc: number;
  tw: number;
  th: number;
  leading: number;
  tm: Matrix;
  tlm: Matrix;
}

function createInitialTextState(): TextState {
  return {
    fontName: "",
    fontSize: 10,
    tc: 0,
    tw: 0,
    th: 100,
    leading: 0,
    tm: [...IDENTITY_MATRIX],
    tlm: [...IDENTITY_MATRIX],
  };
}

function parseContentStreamSpans(
  bytes: Uint8Array,
  fonts: Map<string, PdfFontDecoder>,
  initialCtm: Matrix = IDENTITY_MATRIX,
  formResolver?: (
    name: string,
    ctm: Matrix,
  ) => Promise<PdfTextSpan[] | undefined>,
): Promise<PdfTextSpan[]> {
  return runContentStream(bytes, fonts, initialCtm, formResolver);
}

async function runContentStream(
  bytes: Uint8Array,
  fonts: Map<string, PdfFontDecoder>,
  initialCtm: Matrix,
  formResolver?: (
    name: string,
    ctm: Matrix,
  ) => Promise<PdfTextSpan[] | undefined>,
): Promise<PdfTextSpan[]> {
  const tokenizer = new PdfTokenizer(bytes, 0);
  const operands: PdfValue[] = [];
  const ctmStack: Matrix[] = [];
  let ctm: Matrix = [...initialCtm];
  let ts = createInitialTextState();
  let inText = false;
  const spans: PdfTextSpan[] = [];

  const emitRawString = (raw: string) => {
    const font = fonts.get(ts.fontName);
    const decoded = font
      ? font.decode(raw)
      : { text: raw, widthEm: raw.length * 0.5 };
    const hScale = ts.th / 100;
    const render = multiplyMatrix(ts.tm, ctm);
    const x = render[4];
    const y = render[5];
    const textScaleX = Math.hypot(render[0], render[1]) || 1;
    const textScaleY = Math.hypot(render[2], render[3]) || 1;
    const height = Math.abs(ts.fontSize * textScaleY) || 10;

    let advanceTextSpace = decoded.widthEm * ts.fontSize * hScale;
    if (decoded.text.length > 0) {
      advanceTextSpace += decoded.text.length * ts.tc * hScale;
      const spaceCount = (decoded.text.match(/ /g) || []).length;
      advanceTextSpace += spaceCount * ts.tw * hScale;
    }

    const width = Math.abs(advanceTextSpace * textScaleX);
    if (decoded.text.length > 0) {
      spans.push({
        str: decoded.text,
        x,
        y,
        width,
        height,
      });
    }
    ts.tm = translateMatrix(advanceTextSpace, 0, ts.tm);
  };

  while (tokenizer.pos < bytes.length) {
    const nextByte = tokenizer.peekByte();
    if (nextByte < 0) break;

    if (
      nextByte === 0x28 || // (
      nextByte === 0x3c || // <
      nextByte === 0x5b || // [
      nextByte === 0x2f // /
    ) {
      operands.push(tokenizer.readValue());
      continue;
    }

    const token = tokenizer.readToken();
    if (!token) break;

    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(token)) {
      operands.push(Number(token));
      continue;
    }
    if (token === "true") {
      operands.push(true);
      continue;
    }
    if (token === "false") {
      operands.push(false);
      continue;
    }
    if (token === "null") {
      operands.push(null);
      continue;
    }

    // Operator execution
    switch (token) {
      case "q":
        ctmStack.push([...ctm]);
        break;
      case "Q":
        if (ctmStack.length) ctm = ctmStack.pop()!;
        break;
      case "cm":
        if (operands.length >= 6) {
          const n = operands.slice(-6).map(Number) as Matrix;
          ctm = multiplyMatrix(n, ctm);
        }
        break;
      case "BT":
        inText = true;
        ts = {
          ...ts,
          tm: [...IDENTITY_MATRIX],
          tlm: [...IDENTITY_MATRIX],
        };
        break;
      case "ET":
        inText = false;
        break;
      case "Tf":
        if (operands.length >= 2) {
          const nameVal = operands[operands.length - 2];
          const sizeVal = Number(operands[operands.length - 1]);
          if (nameVal instanceof PdfName) ts.fontName = nameVal.name;
          if (Number.isFinite(sizeVal)) ts.fontSize = sizeVal;
        }
        break;
      case "Tc":
        if (operands.length >= 1) ts.tc = Number(operands[operands.length - 1]);
        break;
      case "Tw":
        if (operands.length >= 1) ts.tw = Number(operands[operands.length - 1]);
        break;
      case "Tz":
        if (operands.length >= 1) ts.th = Number(operands[operands.length - 1]);
        break;
      case "TL":
        if (operands.length >= 1) {
          ts.leading = Number(operands[operands.length - 1]);
        }
        break;
      case "Tm":
        if (inText && operands.length >= 6) {
          const n = operands.slice(-6).map(Number) as Matrix;
          ts.tm = [...n];
          ts.tlm = [...n];
        }
        break;
      case "Td":
        if (inText && operands.length >= 2) {
          const tx = Number(operands[operands.length - 2]);
          const ty = Number(operands[operands.length - 1]);
          ts.tlm = translateMatrix(tx, ty, ts.tlm);
          ts.tm = [...ts.tlm];
        }
        break;
      case "TD":
        if (inText && operands.length >= 2) {
          const tx = Number(operands[operands.length - 2]);
          const ty = Number(operands[operands.length - 1]);
          ts.leading = -ty;
          ts.tlm = translateMatrix(tx, ty, ts.tlm);
          ts.tm = [...ts.tlm];
        }
        break;
      case "T*":
        if (inText) {
          ts.tlm = translateMatrix(0, -ts.leading, ts.tlm);
          ts.tm = [...ts.tlm];
        }
        break;
      case "Tj":
        if (inText && operands.length >= 1) {
          const raw = operands[operands.length - 1];
          if (typeof raw === "string") emitRawString(raw);
        }
        break;
      case "'":
        if (inText && operands.length >= 1) {
          ts.tlm = translateMatrix(0, -ts.leading, ts.tlm);
          ts.tm = [...ts.tlm];
          const raw = operands[operands.length - 1];
          if (typeof raw === "string") emitRawString(raw);
        }
        break;
      case '"':
        if (inText && operands.length >= 3) {
          ts.tw = Number(operands[operands.length - 3]);
          ts.tc = Number(operands[operands.length - 2]);
          ts.tlm = translateMatrix(0, -ts.leading, ts.tlm);
          ts.tm = [...ts.tlm];
          const raw = operands[operands.length - 1];
          if (typeof raw === "string") emitRawString(raw);
        }
        break;
      case "TJ":
        if (inText && operands.length >= 1) {
          const arr = operands[operands.length - 1];
          if (Array.isArray(arr)) {
            const hScale = ts.th / 100;
            for (const entry of arr) {
              if (typeof entry === "string") {
                emitRawString(entry);
              } else if (typeof entry === "number" && Number.isFinite(entry)) {
                const dx = -entry * 0.001 * ts.fontSize * hScale;
                ts.tm = translateMatrix(dx, 0, ts.tm);
              }
            }
          }
        }
        break;
      case "Do":
        if (formResolver && operands.length >= 1) {
          const xobjName = operands[operands.length - 1];
          if (xobjName instanceof PdfName) {
            const subSpans = await formResolver(xobjName.name, ctm);
            if (subSpans?.length) spans.push(...subSpans);
          }
        }
        break;
      case "BI":
        // Skip inline image binary payload until EI token
        while (tokenizer.pos < bytes.length) {
          const tok = tokenizer.readToken();
          if (tok === "EI" || !tok) break;
        }
        break;
      default:
        break;
    }
    operands.length = 0;
  }

  return spans;
}

async function resolvePageResources(
  doc: PdfDocument,
  pageDict: PdfDict,
): Promise<PdfDict | null> {
  let current: PdfDict | null = pageDict;
  for (let depth = 0; depth < 12 && current; depth++) {
    const res = await doc.resolveDict(current.get("Resources") ?? null);
    if (res) return res;
    current = await doc.resolveDict(current.get("Parent") ?? null);
  }
  return null;
}

async function buildResourceFonts(
  doc: PdfDocument,
  resources: PdfDict | null,
): Promise<Map<string, PdfFontDecoder>> {
  const fonts = new Map<string, PdfFontDecoder>();
  if (!resources) return fonts;
  const fontMap = await doc.resolveDict(resources.get("Font") ?? null);
  if (!fontMap) return fonts;
  for (const [name, val] of fontMap.entries()) {
    fonts.set(name, await buildFontDecoder(doc, val));
  }
  return fonts;
}

async function extractPageSpansFromDocument(
  doc: PdfDocument,
  pageRefs: PdfRef[],
  pageIndex: number,
): Promise<PdfTextSpan[]> {
  const pageRef = pageRefs[pageIndex];
  if (!pageRef) return [];
  const pageDict = await doc.resolveDict(pageRef);
  if (!pageDict) return [];

  const resources = await resolvePageResources(doc, pageDict);
  const fonts = await buildResourceFonts(doc, resources);
  const xObjects = resources
    ? await doc.resolveDict(resources.get("XObject") ?? null)
    : null;

  const contentsVal = await doc.resolve(pageDict.get("Contents") ?? null);
  const rawContents = pageDict.get("Contents") ?? null;
  const streamRefs: PdfValue[] = Array.isArray(contentsVal)
    ? contentsVal
    : rawContents
      ? [rawContents]
      : [];

  const chunks: Uint8Array[] = [];
  for (const item of streamRefs) {
    const stream = await doc.resolveStream(item);
    if (!stream) continue;
    const decoded = await doc.decompressStream(stream);
    if (decoded?.length) chunks.push(decoded);
  }
  if (!chunks.length) return [];

  const totalLen = chunks.reduce((acc, c) => acc + c.length + 1, 0);
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
    merged[offset++] = 0x0a;
  }

  const visitedForms = new Set<string>();
  const resolveForm = async (
    name: string,
    ctm: Matrix,
  ): Promise<PdfTextSpan[] | undefined> => {
    if (!xObjects || visitedForms.has(name) || visitedForms.size > 32) {
      return undefined;
    }
    const stream = await doc.resolveStream(xObjects.get(name) ?? null);
    if (!stream) return undefined;
    const subtype = stream.dict.get("Subtype");
    if (!(subtype instanceof PdfName) || subtype.name !== "Form") {
      return undefined;
    }
    const data = await doc.decompressStream(stream);
    if (!data?.length) return undefined;
    visitedForms.add(name);
    const formResources =
      (await doc.resolveDict(stream.dict.get("Resources") ?? null)) ??
      resources;
    const formFonts = await buildResourceFonts(doc, formResources);
    const rawMatrix = await doc.resolve(stream.dict.get("Matrix") ?? null);
    const formMatrix: Matrix =
      Array.isArray(rawMatrix) && rawMatrix.length >= 6
        ? (rawMatrix.slice(0, 6).map(Number) as Matrix)
        : IDENTITY_MATRIX;
    return parseContentStreamSpans(
      data,
      formFonts,
      multiplyMatrix(formMatrix, ctm),
    );
  };

  return parseContentStreamSpans(merged, fonts, IDENTITY_MATRIX, resolveForm);
}

interface NormalizedRect {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

function normalizeAndMergeRects(rawRects: number[][]): NormalizedRect[] {
  const rects: NormalizedRect[] = [];
  for (const rect of rawRects) {
    if (!Array.isArray(rect) || rect.length < 4) continue;
    const x1 = Number(rect[0]);
    const y1 = Number(rect[1]);
    const x2 = Number(rect[2]);
    const y2 = Number(rect[3]);
    if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
    rects.push({
      left: Math.min(x1, x2),
      right: Math.max(x1, x2),
      bottom: Math.min(y1, y2),
      top: Math.max(y1, y2),
    });
  }

  rects.sort((a, b) => {
    const midA = (a.bottom + a.top) / 2;
    const midB = (b.bottom + b.top) / 2;
    if (Math.abs(midA - midB) > 2) return midB - midA;
    return a.left - b.left;
  });

  const merged: NormalizedRect[] = [];
  for (const rect of rects) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const prevMid = (prev.bottom + prev.top) / 2;
      const curMid = (rect.bottom + rect.top) / 2;
      const minH = Math.min(prev.top - prev.bottom, rect.top - rect.bottom);
      if (Math.abs(prevMid - curMid) <= Math.max(2, minH * 0.45)) {
        prev.left = Math.min(prev.left, rect.left);
        prev.right = Math.max(prev.right, rect.right);
        prev.bottom = Math.min(prev.bottom, rect.bottom);
        prev.top = Math.max(prev.top, rect.top);
        continue;
      }
    }
    merged.push({ ...rect });
  }
  return merged;
}

interface ClippedSpan {
  text: string;
  x: number;
  endX: number;
  charWidth: number;
}

function clipSpanToRect(
  span: PdfTextSpan,
  rect: NormalizedRect,
): ClippedSpan | null {
  const text = span.str;
  if (!text) return null;
  const width = span.width;
  if (width <= 0) {
    if (span.x >= rect.left - 1 && span.x <= rect.right + 1) {
      return {
        text,
        x: span.x,
        endX: span.x,
        charWidth: Math.max(2, span.height * 0.5),
      };
    }
    return null;
  }

  const startX = span.x;
  const endX = span.x + width;
  if (endX < rect.left - 0.5 || startX > rect.right + 0.5) return null;

  const charWidth = width / text.length;
  if (startX >= rect.left - 0.5 && endX <= rect.right + 0.5) {
    return { text, x: startX, endX, charWidth };
  }

  let sliceStart = 0;
  let sliceEnd = text.length;
  while (
    sliceStart < sliceEnd &&
    startX + (sliceStart + 0.5) * charWidth < rect.left
  ) {
    sliceStart++;
  }
  while (
    sliceEnd > sliceStart &&
    startX + (sliceEnd - 0.5) * charWidth > rect.right
  ) {
    sliceEnd--;
  }
  const clipped = text.slice(sliceStart, sliceEnd);
  if (!clipped) return null;
  return {
    text: clipped,
    x: startX + sliceStart * charWidth,
    endX: startX + sliceEnd * charWidth,
    charWidth,
  };
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function normalizedCharBigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const lenRatio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
  if (lenRatio < 0.75) return 0;
  if (a.includes(b) || b.includes(a)) return lenRatio;
  if (a.length < 2 || b.length < 2) return 0;

  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const n = counts.get(bg) ?? 0;
    if (n > 0) {
      counts.set(bg, n - 1);
      matches++;
    }
  }
  return (2 * matches) / (a.length - 1 + (b.length - 1));
}

function matchesFallbackText(recovered: string, fallbackText: string): boolean {
  const normA = recovered.replace(/\s+/g, "");
  const normB = fallbackText.replace(/\s+/g, "");
  if (!normA || !normB) return false;
  return normalizedCharBigramSimilarity(normA, normB) >= 0.8;
}

function recoverCodeTextFromSpans(
  spans: PdfTextSpan[],
  rawRects: number[][],
  fallbackText: string,
): string | null {
  const rects = normalizeAndMergeRects(rawRects);
  if (!rects.length || !spans.length) return null;

  interface ExtractedLine {
    text: string;
    startX: number;
    midY: number;
    charWidths: number[];
  }

  const lines: ExtractedLine[] = [];
  for (const rect of rects) {
    const rectHeight = Math.max(4, rect.top - rect.bottom);
    const tol = Math.max(1.5, rectHeight * 0.25);

    const matched: ClippedSpan[] = [];
    for (const span of spans) {
      const spanMidY = span.y + span.height * 0.35;
      if (spanMidY < rect.bottom - tol || spanMidY > rect.top + tol) {
        continue;
      }
      const clipped = clipSpanToRect(span, rect);
      if (clipped) matched.push(clipped);
    }
    if (!matched.length) continue;

    matched.sort((a, b) => a.x - b.x);

    let lineText = "";
    let firstNonWsX: number | null = null;
    let prevEndX: number | null = null;
    const charWidths: number[] = [];

    for (const piece of matched) {
      const cw = piece.charWidth || 4.5;
      if (prevEndX !== null && piece.x - prevEndX > cw * 0.6) {
        if (lineText && !lineText.endsWith(" ")) {
          lineText += " ";
        }
      }
      const leadWs = piece.text.match(/^\s*/)?.[0].length ?? 0;
      if (firstNonWsX === null && leadWs < piece.text.length) {
        firstNonWsX = piece.x + leadWs * cw;
      }
      if (piece.text.trim()) {
        charWidths.push(cw);
      }
      lineText += piece.text;
      prevEndX = Math.max(prevEndX ?? piece.endX, piece.endX);
    }

    const trimmed = lineText.trim();
    if (!trimmed || firstNonWsX === null) continue;
    lines.push({
      text: trimmed,
      startX: firstNonWsX,
      midY: (rect.bottom + rect.top) / 2,
      charWidths,
    });
  }

  if (lines.length < 2) return null;

  const blockMinX = Math.min(...lines.map((l) => l.startX));
  const allCharWidths = lines.flatMap((l) => l.charWidths);
  const rawIndentUnit = median(allCharWidths) || 4.5;
  const indentUnit = Math.max(2.5, Math.min(12, rawIndentUnit));

  const steps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const dy = lines[i - 1].midY - lines[i].midY;
    if (dy > 1) steps.push(dy);
  }
  const typicalStep = median(steps);

  const outputLines: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (i > 0 && typicalStep > 0) {
      const dy = lines[i - 1].midY - lines[i].midY;
      if (dy > typicalStep * 1.55) {
        outputLines.push("");
      }
    }
    const line = lines[i];
    const indent = Math.min(
      120,
      Math.max(0, Math.round((line.startX - blockMinX) / indentUnit)),
    );
    outputLines.push(`${" ".repeat(indent)}${line.text}`);
  }

  const recovered = outputLines.join("\n");
  if (!recovered.includes("\n")) return null;
  if (!matchesFallbackText(recovered, fallbackText)) return null;
  return recovered;
}

export interface PdfAnnotationTarget {
  key: string;
  text: string;
  pageIndex: number;
  format?: AnnotationFormat;
  rects: number[][];
}

export interface PdfAnnotationInspection {
  outline?: AnnotationOutline;
  codeText?: string;
}

export interface PdfInspectionResult {
  outline: OutlineEntry[];
  byKey: Map<string, PdfAnnotationInspection>;
}

function findOpenZoteroReader(attachmentId: number): any | null {
  try {
    const readers = waiveXrays((Zotero as any).Reader?._readers);
    if (!readers || typeof readers.length !== "number") return null;
    for (let i = 0; i < readers.length; i++) {
      const candidate = readers[i];
      if (candidate?.itemID === attachmentId) {
        return candidate;
      }
    }
  } catch {
    // Ignore reader inspection failures.
  }
  return null;
}

function readOpenReaderOutline(
  reader: any,
  attachmentKey: string,
): OutlineEntry[] | null {
  if (!reader) return null;
  try {
    const readerOutline = waiveXrays(reader._internalReader?._state?.outline);
    if (
      readerOutline &&
      typeof readerOutline.length === "number" &&
      readerOutline.length > 0
    ) {
      const flattened = flattenReaderOutline(readerOutline);
      if (flattened.some((entry) => entry.pageIndex >= 0)) {
        void logDebug(
          `PDF outline: attachment ${attachmentKey} from open reader -> ${flattened.length} entries`,
        );
        return flattened;
      }
      void logDebug(
        `PDF outline: open reader outline for ${attachmentKey} lacked page indices; falling back to PDF parsing`,
      );
    }
  } catch {
    // Ignore reader inspection failures and fall back to file parsing.
  }
  return null;
}

async function readOpenReaderPageSpans(
  reader: any,
  pageIndex: number,
): Promise<PdfTextSpan[] | null> {
  if (!reader) return null;
  try {
    const internal = waiveXrays(reader._internalReader);
    const view = waiveXrays(internal?._lastView ?? internal?._primaryView);
    const iframeWin = waiveXrays(view?._iframeWindow);
    const app = waiveXrays(
      iframeWin?.wrappedJSObject?.PDFViewerApplication ??
        iframeWin?.PDFViewerApplication,
    );
    if (!app) return null;

    if (app.pdfLoadingTask?.promise) {
      await app.pdfLoadingTask.promise;
    }
    const pdfDocument = waiveXrays(app.pdfDocument);
    if (typeof pdfDocument?.getPage !== "function") return null;

    const page = waiveXrays(await pdfDocument.getPage(pageIndex + 1));
    if (typeof page?.getTextContent !== "function") return null;

    const textContent = waiveXrays(await page.getTextContent());
    const items = waiveXrays(textContent?.items);
    if (!items || typeof items.length !== "number") return null;

    const spans: PdfTextSpan[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || typeof item.str !== "string" || !item.str) continue;
      const tr = item.transform;
      const x = Number(tr?.[4] ?? 0);
      const y = Number(tr?.[5] ?? 0);
      const height = Math.abs(Number(tr?.[3] ?? tr?.[0] ?? 10)) || 10;
      const width = Math.abs(Number(item.width ?? 0));
      spans.push({ str: item.str, x, y, width, height });
    }
    return spans.length ? spans : null;
  } catch (error) {
    void logDebug(
      `PDF code text: open reader extraction failed on page ${pageIndex + 1}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return null;
  }
}

function selectCodeTargets(
  annotations: PdfAnnotationTarget[],
): CodeTextTarget[] {
  const targets: CodeTextTarget[] = [];
  for (const annotation of annotations) {
    if (
      annotation.format?.kind === "code" &&
      annotation.text &&
      !annotation.text.includes("\n") &&
      annotation.pageIndex >= 0 &&
      annotation.rects.length > 0
    ) {
      targets.push({
        key: annotation.key,
        pageIndex: annotation.pageIndex,
        rects: annotation.rects,
        fallbackText: annotation.text,
      });
    }
  }
  return targets;
}

async function recoverCodeAnnotations(
  targets: CodeTextTarget[],
  loadPageSpans: (pageIndex: number) => Promise<PdfTextSpan[] | null>,
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!targets.length) return result;

  const byPage = new Map<number, CodeTextTarget[]>();
  for (const target of targets) {
    if (target.pageIndex < 0 || !target.rects.length) continue;
    const list = byPage.get(target.pageIndex) ?? [];
    list.push(target);
    byPage.set(target.pageIndex, list);
  }

  for (const [pageIndex, pageTargets] of byPage.entries()) {
    const spans = await loadPageSpans(pageIndex);
    if (!spans?.length) continue;

    for (const target of pageTargets) {
      const recovered = recoverCodeTextFromSpans(
        spans,
        target.rects,
        target.fallbackText,
      );
      if (recovered) {
        result.set(target.key, recovered);
      }
    }
  }

  return result;
}

function buildInspectionByKey(
  outline: OutlineEntry[],
  annotations: PdfAnnotationTarget[],
  recoveredCodeText: Map<string, string>,
): Map<string, PdfAnnotationInspection> {
  const byKey = new Map<string, PdfAnnotationInspection>();

  for (const annotation of annotations) {
    const entry: PdfAnnotationInspection = {};
    if (outline.length) {
      const hierarchy = resolveOutlineHierarchy(outline, annotation.pageIndex);
      if (hierarchy) {
        entry.outline = hierarchy;
      }
    }

    const codeText = recoveredCodeText.get(annotation.key);
    if (codeText) {
      entry.codeText = codeText;
    }

    byKey.set(annotation.key, entry);
  }

  return byKey;
}

async function runPdfInspection(
  annotations: PdfAnnotationTarget[],
  loadOutline: () => Promise<OutlineEntry[]>,
  loadPageSpans: (pageIndex: number) => Promise<PdfTextSpan[] | null>,
): Promise<PdfInspectionResult> {
  let outline: OutlineEntry[];
  try {
    outline = await loadOutline();
  } catch {
    outline = [];
  }

  let recoveredCodeText = new Map<string, string>();
  const codeTargets = selectCodeTargets(annotations);
  if (codeTargets.length) {
    try {
      recoveredCodeText = await recoverCodeAnnotations(
        codeTargets,
        loadPageSpans,
      );
    } catch {
      // Keep Zotero original annotation text if PDF text recovery fails.
    }
  }

  return {
    outline,
    byKey: buildInspectionByKey(outline, annotations, recoveredCodeText),
  };
}

async function extractDocumentPageSpans(
  doc: PdfDocument,
  pageIndex: number,
): Promise<PdfTextSpan[] | null> {
  const pageRefs = await doc.getPageRefs();
  if (!pageRefs.length) return null;
  return extractPageSpansFromDocument(doc, pageRefs, pageIndex);
}

/**
 * Inspect an attachment PDF once (reusing any open reader state or lazily
 * sharing one parsed PdfDocument across outline and Code Block recovery) and
 * dispose the parsed document before returning.
 */
export async function inspectAttachmentPdf(
  attachment: Zotero.Item,
  annotations: PdfAnnotationTarget[] = [],
): Promise<PdfInspectionResult> {
  const openReader = findOpenZoteroReader(attachment.id);
  const sharedHolder: { doc: PdfDocument | null } = { doc: null };
  let docLoadAttempted = false;

  const getSharedPdfDoc = async (): Promise<PdfDocument | null> => {
    if (sharedHolder.doc) return sharedHolder.doc;
    if (docLoadAttempted) return null;
    docLoadAttempted = true;
    sharedHolder.doc = await loadAttachmentPdfDocument(attachment);
    return sharedHolder.doc;
  };

  try {
    return await runPdfInspection(
      annotations,
      async () => {
        const readerOutline = readOpenReaderOutline(openReader, attachment.key);
        if (readerOutline) return readerOutline;

        try {
          const doc = await getSharedPdfDoc();
          if (!doc) return [];
          const outline = await doc.extractOutline();
          void logDebug(
            `PDF outline: attachment ${attachment.key} -> ${outline.length} entries`,
          );
          return outline;
        } catch (error) {
          void logWarn(
            `PDF outline: failed for attachment ${attachment.key}`,
            error,
          );
          return [];
        }
      },
      async (pageIndex) => {
        const readerSpans = await readOpenReaderPageSpans(
          openReader,
          pageIndex,
        );
        if (readerSpans?.length) return readerSpans;

        const doc = await getSharedPdfDoc();
        if (!doc) return null;
        try {
          return await extractDocumentPageSpans(doc, pageIndex);
        } catch (error) {
          void logDebug(
            `PDF code text: headless extraction failed for ${attachment.key} page ${pageIndex + 1}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return null;
        }
      },
    );
  } finally {
    sharedHolder.doc?.dispose();
  }
}

/**
 * Inspect raw PDF bytes directly for Outline Headings and Code Block text
 * recovery using one managed PdfDocument lifecycle.
 */
export async function inspectPdfBytes(
  bytes: Uint8Array,
  annotations: PdfAnnotationTarget[] = [],
): Promise<PdfInspectionResult> {
  const doc = new PdfDocument(bytes);
  try {
    if (!(await doc.init())) {
      return { outline: [], byKey: new Map() };
    }

    return await runPdfInspection(
      annotations,
      () => doc.extractOutline(),
      (pageIndex) => extractDocumentPageSpans(doc, pageIndex),
    );
  } finally {
    doc.dispose();
  }
}
