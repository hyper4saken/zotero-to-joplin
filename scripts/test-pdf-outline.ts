import fs from "node:fs";
import { deflateSync } from "node:zlib";
import {
  inspectAttachmentPdf,
  inspectPdfBytes,
  type PdfAnnotationTarget,
} from "../src/modules/pdfInspection";
import { collectItemData } from "../src/modules/zoteroData";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function pageProbe(key: string, pageIndex: number): PdfAnnotationTarget {
  return {
    key,
    text: "",
    pageIndex,
    rects: [],
  };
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

// 1. Classic xref + nested outlines + GoTo action + UTF-16BE via inspectPdfBytes
const classicResult = await inspectPdfBytes(buildClassicPdf(true), [
  pageProbe("p0", 0),
  pageProbe("p1", 1),
  pageProbe("p2", 2),
  pageProbe("p3", 3),
  pageProbe("p4", 4),
]);
const classicOutline = classicResult.outline;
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
  classicResult.byKey.get("p0")?.outline === undefined,
  "page 0 before first chapter should be undefined",
);
assert(
  classicResult.byKey.get("p1")?.outline?.chapter === "Part [I]" &&
    classicResult.byKey.get("p1")?.outline?.section === "Chapter 1: Intro" &&
    classicResult.byKey.get("p1")?.outline?.context === "1.1 Background",
  "page 1 hierarchy mismatch",
);
assert(
  classicResult.byKey.get("p2")?.outline?.chapter === "Part [I]" &&
    classicResult.byKey.get("p2")?.outline?.section === "Chapter 1: Intro" &&
    classicResult.byKey.get("p2")?.outline?.context === "1.2 Scope",
  "page 2 should pick 1.2 Scope",
);
assert(
  classicResult.byKey.get("p3")?.outline?.chapter === "Chapter 2 — Methods" &&
    classicResult.byKey.get("p3")?.outline?.section === undefined &&
    classicResult.byKey.get("p3")?.outline?.context === undefined,
  "page 3 should pick Chapter 2 — Methods",
);
assert(
  classicResult.byKey.get("p4")?.outline?.chapter === "Chapter 2 — Methods",
  "page 4 should stay Chapter 2 — Methods",
);

// 2. No outlines
const noOutlineResult = await inspectPdfBytes(buildClassicPdf(false));
assert(
  noOutlineResult.outline.length === 0,
  "PDF without outlines should return empty list",
);

// 3. Compressed XRef stream + PNG predictor + ObjStm + Named Dests
const compressedResult = await inspectPdfBytes(buildCompressedXrefPdf(), [
  pageProbe("p0", 0),
  pageProbe("p1", 1),
  pageProbe("p2", 2),
]);
const compressedOutline = compressedResult.outline;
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
  compressedResult.byKey.get("p0")?.outline === undefined,
  "compressed page 0 should be undefined",
);
assert(
  compressedResult.byKey.get("p1")?.outline?.chapter === "Intro",
  "compressed page 1 should be Intro",
);
assert(
  compressedResult.byKey.get("p2")?.outline?.chapter === "Named Target",
  "compressed page 2 should be Named Target",
);

// 4. Reader outline inspection via inspectAttachmentPdf (NavLocation.position.pageIndex and legacy flat pageIndex)
{
  const prevZotero = (globalThis as any).Zotero;
  const mockReaderAttachment = {
    id: 77,
    key: "RDR77",
    attachmentContentType: "application/pdf",
    attachmentFilename: "reader.pdf",
    isPDFAttachment: () => true,
  } as any;

  const inspectWithReaderOutline = async (
    outline: unknown[],
    probes: PdfAnnotationTarget[],
  ) => {
    (globalThis as any).Zotero = {
      Reader: {
        _readers: [
          {
            itemID: 77,
            _internalReader: { _state: { outline } },
          },
        ],
      },
      File: {},
      Prefs: { get: () => false },
    };
    return inspectAttachmentPdf(mockReaderAttachment, probes);
  };

  try {
    const readerRes = await inspectWithReaderOutline(
      [
        {
          title: "Chapter 1",
          location: { position: { pageIndex: 1 } },
          items: [
            {
              title: "1.1 Section",
              location: { position: { pageIndex: 1 } },
            },
          ],
        },
      ],
      [pageProbe("p1", 1)],
    );
    assert(readerRes.outline.length === 2, "reader outline count mismatch");
    assert(
      readerRes.byKey.get("p1")?.outline?.chapter === "Chapter 1" &&
        readerRes.byKey.get("p1")?.outline?.section === "1.1 Section",
      "reader outline hierarchy mismatch",
    );

    const flatRes = await inspectWithReaderOutline(
      [{ title: "Legacy Flat", location: { pageIndex: 2 } }],
      [pageProbe("p2", 2)],
    );
    assert(
      flatRes.byKey.get("p2")?.outline?.chapter === "Legacy Flat",
      "legacy flat reader outline mismatch",
    );
  } finally {
    (globalThis as any).Zotero = prevZotero;
  }
}

// 5. Stored (BTYPE=0) deflate blocks inside zlib stream
const storedResult = await inspectPdfBytes(buildCompressedXrefPdf(true));
assert(
  storedResult.outline.length === 2 &&
    storedResult.outline[1].title === "Named Target",
  "stored deflate block outline mismatch",
);

// 6. Real sample PDF + mocked Zotero sandbox inspectAttachmentPdf + Code Block recovery
if (fs.existsSync("samples/pdf.pdf")) {
  const sampleBytes = new Uint8Array(fs.readFileSync("samples/pdf.pdf"));
  const sampleResult = await inspectPdfBytes(sampleBytes, [
    pageProbe("p3", 3),
    pageProbe("p44", 44),
    pageProbe("p45", 45),
    pageProbe("p51", 51),
    pageProbe("p52", 52),
  ]);
  const sampleOutline = sampleResult.outline;
  assert(
    sampleOutline.length === 926,
    `expected 926 sample outline items, got ${sampleOutline.length}`,
  );
  assert(
    sampleResult.byKey.get("p44")?.outline?.chapter ===
      "Chapter 1: Jakarta Servlets",
    `p.45 outline chapter mismatch: ${JSON.stringify(sampleResult.byKey.get("p44")?.outline)}`,
  );
  assert(
    sampleResult.byKey.get("p45")?.outline?.chapter ===
      "Chapter 1: Jakarta Servlets" &&
      sampleResult.byKey.get("p45")?.outline?.section ===
        "1-1. Setting Up a Jakarta EE Application Server" &&
      sampleResult.byKey.get("p45")?.outline?.context === "Solution",
    `p.46 outline mismatch: ${JSON.stringify(sampleResult.byKey.get("p45")?.outline)}`,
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
    const fromSandbox = await inspectAttachmentPdf(mockAttachment, [
      pageProbe("p44", 44),
    ]);
    assert(
      fromSandbox.outline.length === 926 &&
        fromSandbox.byKey.get("p44")?.outline?.chapter ===
          "Chapter 1: Jakarta Servlets",
      "inspectAttachmentPdf failed without DecompressionStream",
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
    const fromOpenReader = await inspectAttachmentPdf(mockAttachment, [
      pageProbe("p44", 44),
      pageProbe("p45", 45),
    ]);
    assert(
      fromOpenReader.byKey.get("p44")?.outline?.chapter ===
        "Chapter 1: Jakarta Servlets" &&
        fromOpenReader.byKey.get("p45")?.outline?.chapter ===
          "Chapter 1: Jakarta Servlets" &&
        fromOpenReader.byKey.get("p45")?.outline?.section === "Solution",
      "inspectAttachmentPdf failed with Zotero Reader NavLocation.position.pageIndex",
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
    const fromFallbackAfterBadReader = await inspectAttachmentPdf(
      mockAttachment,
      [pageProbe("p45", 45)],
    );
    assert(
      fromFallbackAfterBadReader.outline.length === 926 &&
        fromFallbackAfterBadReader.byKey.get("p45")?.outline?.context ===
          "Solution",
      "inspectAttachmentPdf failed to fall back when reader outline lacked page indices",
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
    const fromIoUtils = await inspectAttachmentPdf(mockAttachment, [
      pageProbe("p2", 2),
    ]);
    assert(
      fromIoUtils.outline.length === 2 &&
        fromIoUtils.byKey.get("p2")?.outline?.chapter === "Named Target",
      "inspectAttachmentPdf failed via MainWindow.IOUtils",
    );
  } finally {
    (globalThis as any).Zotero = prevZotero;
    (globalThis as any).DecompressionStream = prevDS;
  }

  // Code Block multi-line recovery directly through inspectPdfBytes
  const htmlCodeText =
    '<html>  <head> <title>Simple Math Servlet</title> </head> <body>  <h1>This is a simple Math Servlet</h1> <form method="POST" action="../MathServlet">  <label for="numa">Enter Number A: </label> <input type="text" id="numa" name="numa"/><br><br>  <label for="numb">Enter Number B: </label> <input type="text" id="numb" name="numb"/><br/><br/> <input type="submit" value="Submit Form"/> <input type="reset" value="Reset Form"/> </form> </body> </html>';
  const htmlCodeRects = [
    [35, 588, 70, 600],
    [53, 577, 90, 589],
    [53, 566, 235, 578],
    [53, 555, 95, 567],
    [53, 544, 90, 556],
    [71, 533, 275, 545],
    [71, 522, 300, 534],
    [89, 511, 285, 523],
    [89, 500, 325, 512],
    [183, 489, 380, 501],
    [179, 478, 425, 490],
    [89, 467, 290, 479],
    [89, 456, 280, 468],
    [71, 445, 115, 457],
    [53, 434, 95, 446],
    [35, 423, 75, 435],
  ];
  const codeRecovery = await inspectPdfBytes(sampleBytes, [
    {
      key: "CODE1",
      text: htmlCodeText,
      pageIndex: 59,
      format: { kind: "code", language: "html" },
      rects: htmlCodeRects,
    },
    {
      key: "NONCODE",
      text: htmlCodeText,
      pageIndex: 59,
      format: { kind: "plain" },
      rects: htmlCodeRects,
    },
  ]);
  const recoveredCode = codeRecovery.byKey.get("CODE1")?.codeText;
  assert(
    recoveredCode?.includes("<html>\n    <head>") &&
      recoveredCode.includes("<title>Simple Math Servlet</title>") &&
      recoveredCode.includes("\n</html>"),
    `Expected multi-line Code Block recovery via inspectPdfBytes, got: ${recoveredCode}`,
  );
  assert(
    codeRecovery.byKey.get("NONCODE")?.codeText === undefined,
    "Non-code Annotation Format should not run Code Block recovery",
  );
}

// Multi-level outline hierarchy resolution through inspectPdfBytes (synthetic PDFs)
interface SyntheticOutlineNode {
  title: string;
  pageIndex?: number;
  children?: SyntheticOutlineNode[];
}

function buildOutlineTreePdf(
  pageCount: number,
  roots: SyntheticOutlineNode[],
): Uint8Array {
  const objects: Array<{ id: number; body: string }> = [];
  const allocId = () => objects.length + 1;

  const catalogId = allocId();
  objects.push({ id: catalogId, body: "" });
  const pagesId = allocId();
  objects.push({ id: pagesId, body: "" });

  const pageIds: number[] = [];
  for (let i = 0; i < pageCount; i++) {
    const pageId = allocId();
    pageIds.push(pageId);
    objects.push({
      id: pageId,
      body: `<< /Type /Page /Parent ${pagesId} 0 R >>`,
    });
  }

  const outlinesId = allocId();
  objects.push({ id: outlinesId, body: "" });

  objects[catalogId - 1].body =
    `<< /Type /Catalog /Pages ${pagesId} 0 R /Outlines ${outlinesId} 0 R >>`;
  objects[pagesId - 1].body =
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  const buildNodes = (
    nodes: SyntheticOutlineNode[],
    parentId: number,
  ): { firstId?: number; lastId?: number } => {
    if (!nodes.length) return {};
    const nodeIds = nodes.map(() => {
      const id = allocId();
      objects.push({ id, body: "" });
      return id;
    });

    nodes.forEach((node, idx) => {
      const id = nodeIds[idx];
      const childRefs = buildNodes(node.children ?? [], id);
      const parts = [
        `/Title (${node.title})`,
        `/Parent ${parentId} 0 R`,
        ...(idx > 0 ? [`/Prev ${nodeIds[idx - 1]} 0 R`] : []),
        ...(idx + 1 < nodeIds.length ? [`/Next ${nodeIds[idx + 1]} 0 R`] : []),
        ...(childRefs.firstId
          ? [`/First ${childRefs.firstId} 0 R /Last ${childRefs.lastId} 0 R`]
          : []),
        ...(node.pageIndex !== undefined && node.pageIndex >= 0
          ? [`/Dest [${pageIds[node.pageIndex]} 0 R /Fit]`]
          : []),
      ];
      objects[id - 1].body = `<< ${parts.join(" ")} >>`;
    });

    return { firstId: nodeIds[0], lastId: nodeIds[nodeIds.length - 1] };
  };

  const rootRefs = buildNodes(roots, outlinesId);
  objects[outlinesId - 1].body = rootRefs.firstId
    ? `<< /Type /Outlines /First ${rootRefs.firstId} 0 R /Last ${rootRefs.lastId} 0 R >>`
    : `<< /Type /Outlines >>`;

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets[obj.id] = Buffer.byteLength(pdf, "latin1");
    pdf += `${obj.id} 0 obj\n${obj.body}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, "latin1"));
}

{
  const mainSyntheticPdf = buildOutlineTreePdf(16, [
    {
      title: "Part [I]",
      children: [
        {
          title: "Chapter 1: Intro",
          pageIndex: 2,
          children: [
            {
              title: "1.1 Background",
              pageIndex: 3,
              children: [{ title: "Sub-detail", pageIndex: 4 }],
            },
            { title: "1.2 Scope", pageIndex: 6 },
          ],
        },
        { title: "Chapter 2: Methods", pageIndex: 10 },
      ],
    },
    {
      title: "Part [II]",
      children: [{ title: "Chapter 3: Results", pageIndex: 15 }],
    },
  ]);

  const res = await inspectPdfBytes(mainSyntheticPdf, [
    pageProbe("neg", -1),
    pageProbe("p1", 1),
    pageProbe("p2", 2),
    pageProbe("p3", 3),
    pageProbe("p4", 4),
    pageProbe("p6", 6),
    pageProbe("p10", 10),
    pageProbe("p15", 15),
  ]);

  assert(
    res.byKey.get("p1")?.outline === undefined,
    "Pages before first resolved outline entry must return undefined",
  );
  assert(
    res.byKey.get("neg")?.outline === undefined,
    "Negative pageIndex must return undefined",
  );
  assert(
    res.byKey.get("p3")?.outline?.chapter === "Part [I]" &&
      res.byKey.get("p3")?.outline?.section === "Chapter 1: Intro" &&
      res.byKey.get("p3")?.outline?.context === "1.1 Background",
    "Deepest outline mismatch",
  );

  const ch1 = res.byKey.get("p2")?.outline;
  assert(
    ch1?.chapter === "Part [I]" &&
      ch1?.section === "Chapter 1: Intro" &&
      ch1?.context === undefined,
    `Unexpected ch1 hierarchy: ${JSON.stringify(ch1)}`,
  );

  const depth3 = res.byKey.get("p4")?.outline;
  assert(
    depth3?.chapter === "Part [I]" &&
      depth3?.section === "Chapter 1: Intro" &&
      depth3?.context === "Sub-detail",
    `Expected deepest context 'Sub-detail', got ${JSON.stringify(depth3)}`,
  );

  const sibling2 = res.byKey.get("p6")?.outline;
  assert(
    sibling2?.chapter === "Part [I]" &&
      sibling2?.section === "Chapter 1: Intro" &&
      sibling2?.context === "1.2 Scope",
    `Expected sibling context '1.2 Scope', got ${JSON.stringify(sibling2)}`,
  );

  const ch2 = res.byKey.get("p10")?.outline;
  assert(
    ch2?.chapter === "Part [I]" &&
      ch2?.section === "Chapter 2: Methods" &&
      ch2?.context === undefined,
    `Expected stale context cleared at Chapter 2, got ${JSON.stringify(ch2)}`,
  );

  const ch3 = res.byKey.get("p15")?.outline;
  assert(
    ch3?.chapter === "Part [II]" &&
      ch3?.section === "Chapter 3: Results" &&
      ch3?.context === undefined,
    `Expected Part [II] parent for Chapter 3, got ${JSON.stringify(ch3)}`,
  );

  const shiftedRes = await inspectPdfBytes(
    buildOutlineTreePdf(6, [
      {
        title: "",
        children: [
          {
            title: "Shifted Chapter",
            pageIndex: 1,
            children: [
              {
                title: "Shifted Section",
                pageIndex: 3,
                children: [{ title: "Shifted Sub", pageIndex: 5 }],
              },
            ],
          },
        ],
      },
    ]),
    [pageProbe("p5", 5)],
  );
  const minDepthCheck = shiftedRes.byKey.get("p5")?.outline;
  assert(
    minDepthCheck?.chapter === "Shifted Chapter" &&
      minDepthCheck?.section === "Shifted Section" &&
      minDepthCheck?.context === "Shifted Sub",
    `Unexpected minDepth > 0 normalization: ${JSON.stringify(minDepthCheck)}`,
  );

  const blankRes = await inspectPdfBytes(
    buildOutlineTreePdf(2, [
      {
        title: "Main Chapter",
        pageIndex: 0,
        children: [{ title: "   ", pageIndex: 1 }],
      },
    ]),
    [pageProbe("p1", 1)],
  );
  const blankCheck = blankRes.byKey.get("p1")?.outline;
  assert(
    blankCheck?.chapter === "Main Chapter" && blankCheck?.section === undefined,
    `Empty outline titles should be omitted: ${JSON.stringify(blankCheck)}`,
  );

  const onlyBlankRes = await inspectPdfBytes(
    buildOutlineTreePdf(1, [{ title: "  ", pageIndex: 0 }]),
    [pageProbe("p0", 0)],
  );
  assert(
    onlyBlankRes.byKey.get("p0")?.outline === undefined,
    "Outline with only whitespace title should resolve to undefined",
  );

  const nestedRes = (
    await inspectPdfBytes(
      buildOutlineTreePdf(5, [
        {
          title: "Book",
          children: [
            {
              title: "Part A",
              children: [{ title: "Chapter 1", pageIndex: 4 }],
            },
          ],
        },
      ]),
      [pageProbe("p4", 4)],
    )
  ).byKey.get("p4")?.outline;
  assert(
    nestedRes?.chapter === "Book" &&
      nestedRes?.section === "Part A" &&
      nestedRes?.context === "Chapter 1",
    `Nested unresolved ancestors mismatch: ${JSON.stringify(nestedRes)}`,
  );

  const futureRes = (
    await inspectPdfBytes(
      buildOutlineTreePdf(21, [
        {
          title: "Chapter A",
          pageIndex: 0,
          children: [
            {
              title: "Future Section",
              pageIndex: 20,
              children: [{ title: "Current Detail", pageIndex: 10 }],
            },
          ],
        },
      ]),
      [pageProbe("p10", 10)],
    )
  ).byKey.get("p10")?.outline;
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
  const sampleProbe = await inspectPdfBytes(sampleBytes, [
    pageProbe("p3", 3),
    pageProbe("p44", 44),
    pageProbe("p45", 45),
    pageProbe("p51", 51),
    pageProbe("p52", 52),
  ]);
  assert(
    sampleProbe.outline.length === 926,
    `Expected 926 entries in samples/pdf.pdf, got ${sampleProbe.outline.length}`,
  );

  assert(
    sampleProbe.byKey.get("p3")?.outline === undefined,
    "Page 3 precedes Table of Contents in samples/pdf.pdf",
  );

  const p44 = sampleProbe.byKey.get("p44")?.outline;
  assert(
    p44?.chapter === "Chapter 1: Jakarta Servlets" &&
      p44?.section === undefined &&
      p44?.context === undefined,
    `Unexpected samples/pdf.pdf page 44 hierarchy: ${JSON.stringify(p44)}`,
  );

  const p45 = sampleProbe.byKey.get("p45")?.outline;
  assert(
    p45?.chapter === "Chapter 1: Jakarta Servlets" &&
      p45?.section === "1-1. Setting Up a Jakarta EE Application Server" &&
      p45?.context === "Solution",
    `Unexpected samples/pdf.pdf page 45 hierarchy: ${JSON.stringify(p45)}`,
  );

  const p51 = sampleProbe.byKey.get("p51")?.outline;
  assert(
    p51?.chapter === "Chapter 1: Jakarta Servlets" &&
      p51?.section === "1-3. Packaging, Compiling, and Deploying a Servlet" &&
      p51?.context === "Quick Start",
    `Unexpected samples/pdf.pdf page 51 hierarchy: ${JSON.stringify(p51)}`,
  );

  const p52 = sampleProbe.byKey.get("p52")?.outline;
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
        !("chapter" in anns[0]),
      `Unexpected ANN44 outline: ${JSON.stringify(anns[0])}`,
    );
    assert(
      anns[2].outline?.chapter === "Chapter 1: Jakarta Servlets" &&
        anns[2].outline?.section ===
          "1-3. Packaging, Compiling, and Deploying a Servlet" &&
        anns[2].outline?.context === "Quick Start" &&
        !("chapter" in anns[2]),
      `Unexpected ANN51 outline: ${JSON.stringify(anns[2])}`,
    );
  } finally {
    (globalThis as any).Zotero = prevZotero;
  }
}

console.log("pdf outline test: OK");
