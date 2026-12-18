import { logDebug } from "../utils/logger";
import {
  PdfDict,
  PdfDocument,
  PdfName,
  PdfRef,
  PdfTokenizer,
  PdfValue,
  bytesToLatin1,
  loadAttachmentPdfDocument,
  waiveXrays,
} from "./pdfOutline";

export interface PdfTextSpan {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CodeTextTarget {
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

export function recoverCodeTextFromSpans(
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

async function getOpenReaderPageSpans(
  attachmentId: number,
  pageIndex: number,
): Promise<PdfTextSpan[] | null> {
  try {
    const readers = waiveXrays((Zotero as any).Reader?._readers);
    if (!readers || typeof readers.length !== "number") return null;

    let reader: any;
    for (let i = 0; i < readers.length; i++) {
      const candidate = readers[i];
      if (candidate?.itemID === attachmentId) {
        reader = candidate;
        break;
      }
    }
    if (!reader) return null;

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

export async function extractCodeAnnotationsText(
  attachment: Zotero.Item,
  targets: CodeTextTarget[],
  sharedDocLoader?: () => Promise<PdfDocument | null>,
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
  if (!byPage.size) return result;

  let doc: PdfDocument | null = null;
  const ownedHolder: { doc: PdfDocument | null } = { doc: null };
  let pageRefs: PdfRef[] | null = null;
  let pdfLoadAttempted = false;

  const ensureDoc = async (): Promise<boolean> => {
    if (doc && pageRefs) return true;
    if (pdfLoadAttempted) return false;
    pdfLoadAttempted = true;
    try {
      const candidate = sharedDocLoader
        ? await sharedDocLoader()
        : (ownedHolder.doc = await loadAttachmentPdfDocument(attachment));
      if (!candidate) return false;
      const refs = await candidate.getPageRefs();
      if (!refs.length) return false;
      doc = candidate;
      pageRefs = refs;
      return true;
    } catch {
      return false;
    }
  };

  try {
    for (const [pageIndex, pageTargets] of byPage.entries()) {
      let spans = await getOpenReaderPageSpans(attachment.id, pageIndex);
      if (!spans?.length && (await ensureDoc()) && doc && pageRefs) {
        try {
          spans = await extractPageSpansFromDocument(doc, pageRefs, pageIndex);
        } catch (error) {
          void logDebug(
            `PDF code text: headless extraction failed for ${attachment.key} page ${pageIndex + 1}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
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
  } finally {
    ownedHolder.doc?.dispose();
  }

  return result;
}
