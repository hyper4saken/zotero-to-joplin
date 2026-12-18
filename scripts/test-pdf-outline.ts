import fs from "node:fs";
import { deflateSync } from "node:zlib";
import {
  PdfDocument,
  extractPdfOutlineFromBytes,
  flattenReaderOutline,
  getAttachmentOutline,
  resolveChapterTitle,
  resolveOutlineHierarchy,
  type OutlineEntry,
} from "../src/modules/pdfOutline";
import { collectItemData } from "../src/modules/zoteroData";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function buildClassicPdf(withOutlines = true): Uint8Array {
  const objects: Array<{ id: number; body: string }> = [
    {
      id: 1,
      body: withOutlines
        ? "<< /Type /Catalog /Pages 2 0 R /Outlines 8 0 R >>"
        : "<< /Type /Catalog /Pages 2 0 R >>",
    },
    {
      id: 2,
      body: "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R 6 0 R 7 0 R] /Count 5 >>",
    },
    { id: 3, body: "<< /Type /Page /Parent 2 0 R >>" },
    { id: 4, body: "<< /Type /Page /Parent 2 0 R >>" },
    { id: 5, body: "<< /Type /Page /Parent 2 0 R >>" },
    { id: 6, body: "<< /Type /Page /Parent 2 0 R >>" },
    { id: 7, body: "<< /Type /Page /Parent 2 0 R >>" },
  ];

  if (withOutlines) {
    // UTF-16BE hex for "Chapter 2 — Methods"
    const utf16Text = "Chapter 2 \u2014 Methods";
    let hex = "FEFF";
    for (let i = 0; i < utf16Text.length; i++) {
      hex += utf16Text
        .charCodeAt(i)
        .toString(16)
        .padStart(4, "0")
        .toUpperCase();
    }

    objects.push(
      { id: 8, body: "<< /Type /Outlines /First 9 0 R /Last 13 0 R >>" },
      {
        id: 9,
        body: "<< /Title (Part [I]) /Parent 8 0 R /Next 13 0 R /First 10 0 R /Dest [4 0 R /Fit] >>",
      },
      {
        id: 10,
        body: "<< /Title (Chapter 1: Intro) /Parent 9 0 R /First 11 0 R /Dest [4 0 R /XYZ 0 700 0] >>",
      },
      {
        id: 11,
        body: "<< /Title (1.1 Background) /Parent 10 0 R /Next 12 0 R /A << /S /GoTo /D [4 0 R /Fit] >> >>",
      },
      {
        id: 12,
        body: "<< /Title (1.2 Scope) /Parent 10 0 R /Prev 11 0 R /Dest [5 0 R /Fit] >>",
      },
      {
        id: 13,
        body: `<< /Title <${hex}> /Parent 8 0 R /Prev 9 0 R /Dest [6 0 R /Fit] >>`,
      },
    );
  }

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets[obj.id] = Buffer.byteLength(pdf, "latin1");
    pdf += `${obj.id} 0 obj\n${obj.body}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, "latin1"));
}

function encodePngUp(raw: Uint8Array, columns: number): Uint8Array {
  const rows = raw.length / columns;
  const filtered = new Uint8Array(rows * (columns + 1));
  for (let r = 0; r < rows; r++) {
    const src = r * columns;
    const dst = r * (columns + 1);
    filtered[dst] = 2; // PNG Up filter
    for (let c = 0; c < columns; c++) {
      const prev = r > 0 ? raw[src - columns + c] : 0;
      filtered[dst + 1 + c] = (raw[src + c] - prev) & 0xff;
    }
  }
  return filtered;
}

function buildCompressedXrefPdf(uncompressed = false): Uint8Array {
  // Objects:
  // 1: Pages, 2: Page0, 3: Page1, 4: Page2 (in file directly)
  // 5: ObjStm containing:
  //    6: Catalog (/Names 7 0 R /Outlines 8 0 R)
  //    7: Names (/Dests << /Names [(sec-b) [4 0 R /Fit]] >>)
  //    8: Outlines (/First 9 0 R)
  //    9: Item A (/Dest [3 0 R /Fit] /Next 10 0 R)
  //   10: Item B (/Dest (sec-b))
  // 11: XRef stream (with FlateDecode + Predictor 12)
  const directObjects: Array<{ id: number; body: string }> = [
    { id: 1, body: "<< /Type /Pages /Kids [2 0 R 3 0 R 4 0 R] /Count 3 >>" },
    { id: 2, body: "<< /Type /Page /Parent 1 0 R >>" },
    { id: 3, body: "<< /Type /Page /Parent 1 0 R >>" },
    { id: 4, body: "<< /Type /Page /Parent 1 0 R >>" },
  ];

  const compressedBodies: Array<{ id: number; body: string }> = [
    {
      id: 6,
      body: "<< /Type /Catalog /Pages 1 0 R /Names 7 0 R /Outlines 8 0 R >>",
    },
    { id: 7, body: "<< /Dests << /Names [(sec-b) [4 0 R /Fit]] >> >>" },
    { id: 8, body: "<< /Type /Outlines /First 9 0 R >>" },
    {
      id: 9,
      body: "<< /Title (Intro) /Parent 8 0 R /Next 10 0 R /Dest [3 0 R /Fit] >>",
    },
    {
      id: 10,
      body: "<< /Title (Named Target) /Parent 8 0 R /Prev 9 0 R /Dest (sec-b) >>",
    },
  ];

  let stmHeader = "";
  let stmBody = "";
  for (const item of compressedBodies) {
    stmHeader += `${item.id} ${Buffer.byteLength(stmBody, "latin1")} `;
    stmBody += `${item.body}\n`;
  }
  const firstOffset = Buffer.byteLength(stmHeader, "latin1");
  const deflateOpts = uncompressed ? { level: 0 } : undefined;
  const objStmCompressed = deflateSync(
    Buffer.from(stmHeader + stmBody, "latin1"),
    deflateOpts,
  );

  const chunks: Buffer[] = [];
  let cursor = 0;
  const pushStr = (s: string) => {
    const b = Buffer.from(s, "latin1");
    chunks.push(b);
    cursor += b.length;
  };
  const pushBuf = (b: Buffer | Uint8Array) => {
    const buf = Buffer.from(b);
    chunks.push(buf);
    cursor += buf.length;
  };

  pushStr("%PDF-1.5\n");
  const inUseOffsets = new Map<number, number>();
  for (const obj of directObjects) {
    inUseOffsets.set(obj.id, cursor);
    pushStr(`${obj.id} 0 obj\n${obj.body}\nendobj\n`);
  }

  inUseOffsets.set(5, cursor);
  pushStr(
    `5 0 obj\n<< /Type /ObjStm /N ${compressedBodies.length} /First ${firstOffset} /Filter /FlateDecode /Length ${objStmCompressed.length} >>\nstream\n`,
  );
  pushBuf(objStmCompressed);
  pushStr("\nendstream\nendobj\n");

  const xrefOffset = cursor;
  // W = [1, 4, 1] -> 6 bytes per entry, objects 0..11 (12 entries)
  const columns = 6;
  const rawXref = new Uint8Array(12 * columns);
  const writeEntry = (idx: number, t: number, f1: number, f2: number) => {
    const base = idx * columns;
    rawXref[base] = t;
    rawXref[base + 1] = (f1 >>> 24) & 0xff;
    rawXref[base + 2] = (f1 >>> 16) & 0xff;
    rawXref[base + 3] = (f1 >>> 8) & 0xff;
    rawXref[base + 4] = f1 & 0xff;
    rawXref[base + 5] = f2 & 0xff;
  };

  writeEntry(0, 0, 0, 255);
  for (let id = 1; id <= 5; id++) {
    writeEntry(id, 1, inUseOffsets.get(id)!, 0);
  }
  compressedBodies.forEach((item, index) => {
    writeEntry(item.id, 2, 5, index);
  });
  writeEntry(11, 1, xrefOffset, 0);

  const xrefStreamData = deflateSync(
    encodePngUp(rawXref, columns),
    deflateOpts,
  );
  pushStr(
    `11 0 obj\n<< /Type /XRef /Size 12 /Root 6 0 R /W [1 4 1] /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns ${columns} >> /Length ${xrefStreamData.length} >>\nstream\n`,
  );
  pushBuf(xrefStreamData);
  pushStr(`\nendstream\nendobj\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return new Uint8Array(Buffer.concat(chunks));
}

// 1. Classic xref + nested outlines + GoTo action + UTF-16BE
const classicOutline = await extractPdfOutlineFromBytes(buildClassicPdf(true));
assert(
  classicOutline.length === 5,
  `expected 5 outline items, got ${classicOutline.length}`,
);
assert(
  classicOutline[0].title === "Part [I]" &&
    classicOutline[0].pageIndex === 1 &&
    classicOutline[0].depth === 0,
  "Part [I] mismatch",
);
assert(
  classicOutline[2].title === "1.1 Background" &&
    classicOutline[2].pageIndex === 1 &&
    classicOutline[2].depth === 2,
  "1.1 Background mismatch",
);
assert(
  classicOutline[4].title === "Chapter 2 — Methods" &&
    classicOutline[4].pageIndex === 3 &&
    classicOutline[4].depth === 0,
  `UTF-16BE title mismatch: ${classicOutline[4].title}`,
);

assert(
  resolveChapterTitle(classicOutline, 0) === undefined,
  "page 0 before first chapter should be undefined",
);
assert(
  resolveChapterTitle(classicOutline, 1) === "1.1 Background",
  "page 1 should pick deepest heading",
);
assert(
  resolveChapterTitle(classicOutline, 2) === "1.2 Scope",
  "page 2 should pick 1.2 Scope",
);
assert(
  resolveChapterTitle(classicOutline, 3) === "Chapter 2 — Methods",
  "page 3 should pick Chapter 2 — Methods",
);
assert(
  resolveChapterTitle(classicOutline, 4) === "Chapter 2 — Methods",
  "page 4 should stay Chapter 2 — Methods",
);

// 2. No outlines
const noOutline = await extractPdfOutlineFromBytes(buildClassicPdf(false));
assert(noOutline.length === 0, "PDF without outlines should return empty list");

// 3. Compressed XRef stream + PNG predictor + ObjStm + Named Dests
const compressedOutline = await extractPdfOutlineFromBytes(
  buildCompressedXrefPdf(),
);
assert(
  compressedOutline.length === 2,
  `expected 2 compressed outline items, got ${compressedOutline.length}`,
);
assert(
  compressedOutline[0].title === "Intro" &&
    compressedOutline[0].pageIndex === 1,
  "compressed Intro mismatch",
);
assert(
  compressedOutline[1].title === "Named Target" &&
    compressedOutline[1].pageIndex === 2,
  "compressed Named Target mismatch",
);
assert(
  resolveChapterTitle(compressedOutline, 0) === undefined,
  "compressed page 0 should be undefined",
);
assert(
  resolveChapterTitle(compressedOutline, 1) === "Intro",
  "compressed page 1 should be Intro",
);
assert(
  resolveChapterTitle(compressedOutline, 2) === "Named Target",
  "compressed page 2 should be Named Target",
);

// 4. Reader outline flattening (both Zotero NavLocation.position.pageIndex and flat pageIndex)
const readerOutline = flattenReaderOutline([
  {
    title: "Chapter 1",
    location: { position: { pageIndex: 1 } },
    items: [{ title: "1.1 Section", location: { position: { pageIndex: 1 } } }],
  },
]);
assert(readerOutline.length === 2, "reader outline count mismatch");
assert(
  resolveChapterTitle(readerOutline, 1) === "1.1 Section",
  "reader outline deepest heading mismatch",
);

const flatReaderOutline = flattenReaderOutline([
  {
    title: "Legacy Flat",
    location: { pageIndex: 2 },
  },
]);
assert(
  resolveChapterTitle(flatReaderOutline, 2) === "Legacy Flat",
  "legacy flat reader outline mismatch",
);

// 5. Stored (BTYPE=0) deflate blocks inside zlib stream
const storedOutline = await extractPdfOutlineFromBytes(
  buildCompressedXrefPdf(true),
);
assert(
  storedOutline.length === 2 && storedOutline[1].title === "Named Target",
  "stored deflate block outline mismatch",
);

// 6. Real sample PDF + mocked Zotero sandbox getAttachmentOutline
if (fs.existsSync("samples/pdf.pdf")) {
  const sampleBytes = new Uint8Array(fs.readFileSync("samples/pdf.pdf"));
  const sampleOutline = await extractPdfOutlineFromBytes(sampleBytes);
  assert(
    sampleOutline.length === 926,
    `expected 926 sample outline items, got ${sampleOutline.length}`,
  );
  assert(
    resolveChapterTitle(sampleOutline, 44) === "Chapter 1: Jakarta Servlets",
    `p.45 chapter mismatch: ${resolveChapterTitle(sampleOutline, 44)}`,
  );
  assert(
    resolveChapterTitle(sampleOutline, 45) === "Solution",
    `p.46 chapter mismatch: ${resolveChapterTitle(sampleOutline, 45)}`,
  );

  const sampleLat1 = Buffer.from(sampleBytes).toString("latin1");
  const prevZotero = (globalThis as any).Zotero;
  const prevDS = (globalThis as any).DecompressionStream;
  try {
    (globalThis as any).DecompressionStream = undefined;
    (globalThis as any).Zotero = {
      File: {
        getBinaryContentsAsync: async () => sampleLat1,
      },
      Prefs: { get: () => false },
    };
    const mockAttachment = {
      id: 99,
      key: "DKUX2EBZ",
      attachmentContentType: "application/pdf",
      attachmentFilename: "pdf.pdf",
      isPDFAttachment: () => true,
      getFilePathAsync: async () => "/fake/pdf.pdf",
    } as any;
    const fromSandbox = await getAttachmentOutline(mockAttachment);
    assert(
      fromSandbox.length === 926 &&
        resolveChapterTitle(fromSandbox, 44) === "Chapter 1: Jakarta Servlets",
      "getAttachmentOutline failed without DecompressionStream",
    );

    // Open reader with Zotero NavLocation.position.pageIndex should resolve directly
    (globalThis as any).Zotero = {
      Reader: {
        _readers: [
          {
            itemID: 99,
            _internalReader: {
              _state: {
                outline: [
                  {
                    title: "Chapter 1: Jakarta Servlets",
                    location: { position: { pageIndex: 44 } },
                    items: [
                      {
                        title: "Solution",
                        location: { position: { pageIndex: 45 } },
                      },
                    ],
                  },
                ],
              },
            },
          },
        ],
      },
      File: {},
      Prefs: { get: () => false },
    };
    const fromOpenReader = await getAttachmentOutline(mockAttachment);
    assert(
      resolveChapterTitle(fromOpenReader, 44) ===
        "Chapter 1: Jakarta Servlets" &&
        resolveChapterTitle(fromOpenReader, 45) === "Solution",
      "getAttachmentOutline failed with Zotero Reader NavLocation.position.pageIndex",
    );

    // Open reader whose outline lacks valid pageIndex must fall back to PDF file parsing
    (globalThis as any).Zotero = {
      Reader: {
        _readers: [
          {
            itemID: 99,
            _internalReader: {
              _state: {
                outline: [{ title: "Broken Heading", location: {} }],
              },
            },
          },
        ],
      },
      File: {
        getBinaryContentsAsync: async () => sampleLat1,
      },
      Prefs: { get: () => false },
    };
    const fromFallbackAfterBadReader =
      await getAttachmentOutline(mockAttachment);
    assert(
      fromFallbackAfterBadReader.length === 926 &&
        resolveChapterTitle(fromFallbackAfterBadReader, 45) === "Solution",
      "getAttachmentOutline failed to fall back when reader outline lacked page indices",
    );

    // Also verify MainWindow.IOUtils fallback when Zotero.File.getBinaryContentsAsync is absent
    const smallCompressed = buildCompressedXrefPdf();
    (globalThis as any).Zotero = {
      File: {},
      Prefs: { get: () => false },
      getMainWindow: () => ({
        IOUtils: {
          read: async () => new Uint8Array(smallCompressed),
        },
      }),
    };
    const fromIoUtils = await getAttachmentOutline(mockAttachment);
    assert(
      fromIoUtils.length === 2 &&
        resolveChapterTitle(fromIoUtils, 2) === "Named Target",
      "getAttachmentOutline failed via MainWindow.IOUtils",
    );
  } finally {
    (globalThis as any).Zotero = prevZotero;
    (globalThis as any).DecompressionStream = prevDS;
  }

  // Verify ObjStm caching keeps decompressStream calls bounded on large PDFs
  const cachedDoc = new PdfDocument(sampleBytes);
  let decompressCalls = 0;
  const origDecompress = cachedDoc.decompressStream.bind(cachedDoc);
  cachedDoc.decompressStream = async (stream) => {
    decompressCalls++;
    return origDecompress(stream);
  };
  assert(await cachedDoc.init(), "cachedDoc.init() failed");
  await cachedDoc.extractOutline();
  await cachedDoc.getPageRefs();
  assert(
    decompressCalls < 50,
    `Expected ObjStm caching to avoid repeated decompression, got ${decompressCalls} calls`,
  );
  cachedDoc.dispose();
}

// Multi-level outline hierarchy resolution (synthetic cases)
{
  const synthetic: OutlineEntry[] = [
    { title: "Part [I]", pageIndex: -1, depth: 0 },
    { title: "Chapter 1: Intro", pageIndex: 2, depth: 1 },
    { title: "1.1 Background", pageIndex: 3, depth: 2 },
    { title: "Sub-detail", pageIndex: 4, depth: 3 },
    { title: "1.2 Scope", pageIndex: 6, depth: 2 },
    { title: "Chapter 2: Methods", pageIndex: 10, depth: 1 },
    { title: "Part [II]", pageIndex: -1, depth: 0 },
    { title: "Chapter 3: Results", pageIndex: 15, depth: 1 },
  ];

  // Page before any entry with resolved pageIndex >= 0
  assert(
    resolveOutlineHierarchy(synthetic, 1) === undefined,
    "Pages before first resolved outline entry must return undefined",
  );
  assert(
    resolveOutlineHierarchy(synthetic, -1) === undefined,
    "Negative pageIndex must return undefined",
  );

  // Depth 1 child inherits unresolved pageIndex === -1 grouping parent
  const ch1 = resolveOutlineHierarchy(synthetic, 2);
  assert(
    ch1?.chapter === "Part [I]" &&
      ch1?.section === "Chapter 1: Intro" &&
      ch1?.context === undefined,
    `Unexpected ch1 hierarchy: ${JSON.stringify(ch1)}`,
  );

  // Deepest depth >= 2 context while preserving active chapter & section
  const depth3 = resolveOutlineHierarchy(synthetic, 4);
  assert(
    depth3?.chapter === "Part [I]" &&
      depth3?.section === "Chapter 1: Intro" &&
      depth3?.context === "Sub-detail",
    `Expected deepest context 'Sub-detail', got ${JSON.stringify(depth3)}`,
  );

  // Transition back to shallower depth >= 2 sibling
  const sibling2 = resolveOutlineHierarchy(synthetic, 6);
  assert(
    sibling2?.chapter === "Part [I]" &&
      sibling2?.section === "Chapter 1: Intro" &&
      sibling2?.context === "1.2 Scope",
    `Expected sibling context '1.2 Scope', got ${JSON.stringify(sibling2)}`,
  );

  // Transition back to depth 1 clears stale context
  const ch2 = resolveOutlineHierarchy(synthetic, 10);
  assert(
    ch2?.chapter === "Part [I]" &&
      ch2?.section === "Chapter 2: Methods" &&
      ch2?.context === undefined,
    `Expected stale context cleared at Chapter 2, got ${JSON.stringify(ch2)}`,
  );

  // New pageIndex === -1 grouping parent supersedes earlier grouping parent
  const ch3 = resolveOutlineHierarchy(synthetic, 15);
  assert(
    ch3?.chapter === "Part [II]" &&
      ch3?.section === "Chapter 3: Results" &&
      ch3?.context === undefined,
    `Expected Part [II] parent for Chapter 3, got ${JSON.stringify(ch3)}`,
  );

  // Outlines starting at minDepth > 0 normalize to depth 0 / 1 / >=2
  const shifted: OutlineEntry[] = [
    { title: "Shifted Chapter", pageIndex: 1, depth: 2 },
    { title: "Shifted Section", pageIndex: 3, depth: 3 },
    { title: "Shifted Sub", pageIndex: 5, depth: 4 },
  ];
  const minDepthCheck = resolveOutlineHierarchy(shifted, 5);
  assert(
    minDepthCheck?.chapter === "Shifted Chapter" &&
      minDepthCheck?.section === "Shifted Section" &&
      minDepthCheck?.context === "Shifted Sub",
    `Unexpected minDepth > 0 normalization: ${JSON.stringify(minDepthCheck)}`,
  );

  // Empty/whitespace titles are omitted
  const withBlankTitles: OutlineEntry[] = [
    { title: "Main Chapter", pageIndex: 0, depth: 0 },
    { title: "   ", pageIndex: 1, depth: 1 },
  ];
  const blankCheck = resolveOutlineHierarchy(withBlankTitles, 1);
  assert(
    blankCheck?.chapter === "Main Chapter" && blankCheck?.section === undefined,
    `Empty outline titles should be omitted: ${JSON.stringify(blankCheck)}`,
  );

  const onlyBlank = resolveOutlineHierarchy(
    [{ title: "  ", pageIndex: 0, depth: 0 }],
    0,
  );
  assert(
    onlyBlank === undefined,
    "Outline with only whitespace title should resolve to undefined",
  );

  // Nested unresolved (pageIndex === -1) ancestors
  const nestedUnresolved: OutlineEntry[] = [
    { title: "Book", pageIndex: -1, depth: 0 },
    { title: "Part A", pageIndex: -1, depth: 1 },
    { title: "Chapter 1", pageIndex: 4, depth: 2 },
  ];
  const nestedRes = resolveOutlineHierarchy(nestedUnresolved, 4);
  assert(
    nestedRes?.chapter === "Book" &&
      nestedRes?.section === "Part A" &&
      nestedRes?.context === "Chapter 1",
    `Nested unresolved ancestors mismatch: ${JSON.stringify(nestedRes)}`,
  );

  // Future-dated ancestor must be excluded when resolving page 10
  const futureAncestor: OutlineEntry[] = [
    { title: "Chapter A", pageIndex: 0, depth: 0 },
    { title: "Future Section", pageIndex: 20, depth: 1 },
    { title: "Current Detail", pageIndex: 10, depth: 2 },
  ];
  const futureRes = resolveOutlineHierarchy(futureAncestor, 10);
  assert(
    futureRes?.chapter === "Chapter A" &&
      futureRes?.section === undefined &&
      futureRes?.context === "Current Detail",
    `Future-dated ancestor should be excluded: ${JSON.stringify(futureRes)}`,
  );
}

// Multi-level outline hierarchy resolution on real samples/pdf.pdf + collectItemData Seam 1
if (fs.existsSync("samples/pdf.pdf")) {
  const sampleBytes = new Uint8Array(fs.readFileSync("samples/pdf.pdf"));
  const sampleOutline = await extractPdfOutlineFromBytes(sampleBytes);
  assert(
    sampleOutline.length === 926,
    `Expected 926 entries in samples/pdf.pdf, got ${sampleOutline.length}`,
  );

  assert(
    resolveOutlineHierarchy(sampleOutline, 3) === undefined,
    "Page 3 precedes Table of Contents in samples/pdf.pdf",
  );

  const p44 = resolveOutlineHierarchy(sampleOutline, 44);
  assert(
    p44?.chapter === "Chapter 1: Jakarta Servlets" &&
      p44?.section === undefined &&
      p44?.context === undefined,
    `Unexpected samples/pdf.pdf page 44 hierarchy: ${JSON.stringify(p44)}`,
  );

  const p45 = resolveOutlineHierarchy(sampleOutline, 45);
  assert(
    p45?.chapter === "Chapter 1: Jakarta Servlets" &&
      p45?.section === "1-1. Setting Up a Jakarta EE Application Server" &&
      p45?.context === "Solution",
    `Unexpected samples/pdf.pdf page 45 hierarchy: ${JSON.stringify(p45)}`,
  );

  const p51 = resolveOutlineHierarchy(sampleOutline, 51);
  assert(
    p51?.chapter === "Chapter 1: Jakarta Servlets" &&
      p51?.section === "1-3. Packaging, Compiling, and Deploying a Servlet" &&
      p51?.context === "Quick Start",
    `Unexpected samples/pdf.pdf page 51 hierarchy: ${JSON.stringify(p51)}`,
  );

  const p52 = resolveOutlineHierarchy(sampleOutline, 52);
  assert(
    p52?.chapter === "Chapter 1: Jakarta Servlets" &&
      p52?.section === "1-3. Packaging, Compiling, and Deploying a Servlet" &&
      p52?.context === "How It Works",
    `Unexpected samples/pdf.pdf page 52 hierarchy: ${JSON.stringify(p52)}`,
  );

  // Seam 1: collectItemData integration with real samples/pdf.pdf outline & unsorted annotations
  const prevZotero = (globalThis as any).Zotero;
  try {
    const annEarly = {
      key: "ANN44",
      isAnnotation: () => true,
      annotationType: "highlight",
      annotationText: "Servlet container overview",
      annotationComment: "",
      annotationColor: "#ffd400",
      annotationPageLabel: "45",
      annotationSortIndex: "00001|000010|00001",
      annotationPosition: JSON.stringify({ pageIndex: 44 }),
      getTags: () => [],
    };
    const annLate = {
      key: "ANN51",
      isAnnotation: () => true,
      annotationType: "highlight",
      annotationText: "Build with Maven",
      annotationComment: "",
      annotationColor: "#2ea8e5",
      annotationPageLabel: "52",
      annotationSortIndex: "00002|000010|00001",
      annotationPosition: JSON.stringify({ pageIndex: 51 }),
      getTags: () => [{ tag: "deploy" }],
    };
    const annEarlySecond = {
      key: "ANN44B",
      isAnnotation: () => true,
      annotationType: "note",
      annotationText: "",
      annotationComment: "Follow-up note",
      annotationColor: "#ffd400",
      annotationPageLabel: "45",
      annotationSortIndex: "00001|000020|00001",
      annotationPosition: JSON.stringify({ pageIndex: 44 }),
      getTags: () => [],
    };

    const mockAttachment = {
      id: 200,
      key: "ATT200",
      libraryID: 1,
      itemType: "attachment",
      attachmentFilename: "sample.pdf",
      attachmentContentType: "application/pdf",
      isFileAttachment: () => true,
      getFilePathAsync: async () => "/tmp/sample.pdf",
      // Return annotations intentionally out of reading order to assert sorting
      getAnnotations: () => [annLate, annEarlySecond, annEarly],
      getNotes: () => [],
    };
    const mockParentItem = {
      id: 100,
      key: "ITEM100",
      version: 7,
      libraryID: 1,
      itemType: "book",
      getField: (field: string) =>
        field === "title" ? "Jakarta EE Recipes" : "",
      getCreators: () => [{ firstName: "Josh", lastName: "Juneau" }],
      getTags: () => [],
      getCollections: () => [],
      getNotes: () => [],
      getAttachments: () => [200],
    };

    const itemsById = new Map<number, any>([
      [100, mockParentItem],
      [200, mockAttachment],
    ]);
    const sampleLatin1 = Buffer.from(sampleBytes).toString("latin1");

    (globalThis as any).Zotero = {
      Items: { get: (id: number) => itemsById.get(id) },
      Libraries: { get: () => ({ libraryType: "user" }) },
      Collections: { get: () => null },
      Annotations: {
        toJSON: async (ann: any) => ({
          type: ann.annotationType,
          text: ann.annotationText,
          comment: ann.annotationComment,
          color: ann.annotationColor,
          pageLabel: ann.annotationPageLabel,
          sortIndex: ann.annotationSortIndex,
          position: JSON.parse(ann.annotationPosition),
        }),
      },
      File: {
        getBinaryContentsAsync: async () => sampleLatin1,
      },
      Prefs: { get: () => false },
    };

    const collected = await collectItemData(mockParentItem as any);
    assert(
      collected.attachments.length === 1,
      "Expected 1 attachment from collectItemData",
    );
    const anns = collected.attachments[0].annotations;
    assert(
      anns.map((a) => a.key).join(",") === "ANN44,ANN44B,ANN51",
      `Expected reading order ANN44,ANN44B,ANN51, got ${anns.map((a) => a.key).join(",")}`,
    );
    assert(
      anns[0].outline?.chapter === "Chapter 1: Jakarta Servlets" &&
        anns[0].outline?.section === undefined &&
        anns[0].chapter === "Chapter 1: Jakarta Servlets",
      `Unexpected ANN44 outline/chapter: ${JSON.stringify(anns[0])}`,
    );
    assert(
      anns[2].outline?.chapter === "Chapter 1: Jakarta Servlets" &&
        anns[2].outline?.section ===
          "1-3. Packaging, Compiling, and Deploying a Servlet" &&
        anns[2].outline?.context === "Quick Start" &&
        anns[2].chapter === "Quick Start",
      `Unexpected ANN51 outline/chapter: ${JSON.stringify(anns[2])}`,
    );
  } finally {
    (globalThis as any).Zotero = prevZotero;
  }
}

console.log("pdf outline test: OK");
