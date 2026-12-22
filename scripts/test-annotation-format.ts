import fs from "node:fs";
import { formatDocumentNote } from "../src/modules/formatter";
import { PluginSettings } from "../src/modules/types";
import { collectItemData } from "../src/modules/zoteroData";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

const YELLOW_HEADING = (count: number) =>
  `<h5 style="color:#8a6500;">🟡 ✦ Important Concepts · ${count}</h5>`;

const settings: PluginSettings = {
  joplinBaseUrl: "http://127.0.0.1:41184",
  joplinToken: "test-token",
  notebookName: "Zotero",
  exportLocationMode: "default",
  defaultLocationSource: "fixed",
  includeImages: true,
  includeAbstract: false,
  includeTags: true,
};

interface MockAnnotationInput {
  key: string;
  type?: string;
  text: string;
  comment?: string;
  pageLabel?: string;
  pageIndex?: number;
  tags?: string[];
}

async function exportWithMockZotero(
  annotations: MockAnnotationInput[],
): Promise<string> {
  const prevZotero = (globalThis as any).Zotero;

  const annotationItems = annotations.map((ann, idx) => ({
    key: ann.key,
    isAnnotation: () => true,
    annotationType: ann.type ?? "highlight",
    annotationText: ann.text,
    annotationComment: ann.comment ?? "",
    annotationColor: "#ffd400",
    annotationPageLabel: ann.pageLabel ?? String(idx + 1),
    annotationPosition: { pageIndex: ann.pageIndex ?? idx },
    annotationSortIndex: `0000${idx}|000001|00001`,
    getTags: () => (ann.tags ?? []).map((tag) => ({ tag })),
  }));

  const attachmentItem = {
    id: 20,
    key: "ATT00001",
    libraryID: 1,
    isFileAttachment: () => true,
    attachmentContentType: "application/pdf",
    attachmentFilename: "sample.pdf",
    getDisplayTitle: () => "sample.pdf",
    getAnnotations: () => annotationItems,
    getNotes: () => [],
  };

  const regularItem = {
    id: 10,
    key: "ITEM0001",
    version: 1,
    itemType: "book",
    libraryID: 1,
    isRegularItem: () => true,
    getField: (field: string) => (field === "title" ? "Sample Book" : ""),
    getCreators: () => [],
    getTags: () => [],
    getCollections: () => [],
    getAttachments: () => [20],
    getNotes: () => [],
  };

  try {
    (globalThis as any).Zotero = {
      Items: {
        get: (id: number) => (id === 20 ? attachmentItem : null),
      },
      Libraries: {
        get: () => ({ libraryType: "user" }),
      },
      CreatorTypes: {
        getName: () => "author",
      },
      Prefs: {
        get: () => false,
      },
      File: {},
    };

    const data = await collectItemData(regularItem as any);
    return formatDocumentNote(data, settings);
  } finally {
    (globalThis as any).Zotero = prevZotero;
  }
}

// 1. Plain Paragraph format via joplin:plain tag + internal tag omitted from Tags line
{
  const document = await exportWithMockZotero([
    {
      key: "ANNPLAIN1",
      text: "\r\nFirst line.\r\nSecond line.\r\n\r\n",
      comment: "Keep this comment.",
      pageLabel: "10",
      pageIndex: 9,
      tags: ["joplin:plain", "method"],
    },
  ]);

  const expectedSection = [
    "#### Unassigned / Front Matter",
    "",
    "<small>Annotations not associated with a PDF outline section</small>",
    "",
    YELLOW_HEADING(1),
    "",
    "**01.** First line.",
    "Second line.",
    "",
    "<small>📄 p. 10 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT00001?page=10&annotation=ANNPLAIN1)</small>",
    "",
    "Keep this comment.",
    "",
    "Tags: `method`",
  ].join("\n");

  assert(
    document.includes(expectedSection),
    `Plain paragraph mismatch in document note:\n${document}`,
  );
  assert(
    !document.includes("joplin:plain"),
    `Internal format tag leaked into document note:\n${document}`,
  );
}

// 1b. Seam 1 direct AnnotationData invariant: stripped user-only tags (including padded joplin:* tags) and sanitized Code Language
{
  const prevZotero = (globalThis as any).Zotero;
  try {
    (globalThis as any).Zotero = {
      Items: {
        get: (id: number) =>
          id === 20
            ? {
                id: 20,
                key: "ATT_SEAM1",
                libraryID: 1,
                isFileAttachment: () => true,
                attachmentContentType: "application/pdf",
                attachmentFilename: "seam.pdf",
                getDisplayTitle: () => "seam.pdf",
                getAnnotations: () => [
                  {
                    key: "ANN_SEAM1",
                    isAnnotation: () => true,
                    annotationType: "highlight",
                    annotationText: "code",
                    annotationComment: "",
                    annotationColor: "#ffd400",
                    annotationPageLabel: "1",
                    annotationPosition: { pageIndex: 0 },
                    annotationSortIndex: "00000|000001|00001",
                    getTags: () => [
                      { tag: " joplin:plain " },
                      { tag: "joplin:code: ts `js " },
                      { tag: "user-tag" },
                    ],
                  },
                ],
                getNotes: () => [],
              }
            : null,
      },
      Libraries: { get: () => ({ libraryType: "user" }) },
      CreatorTypes: { getName: () => "author" },
      Prefs: { get: () => false },
      File: {},
    };
    const collected = await collectItemData({
      id: 10,
      key: "ITEM_SEAM1",
      version: 1,
      itemType: "book",
      libraryID: 1,
      isRegularItem: () => true,
      getField: (field: string) => (field === "title" ? "Seam Book" : ""),
      getCreators: () => [],
      getTags: () => [],
      getCollections: () => [],
      getAttachments: () => [20],
      getNotes: () => [],
    } as any);
    const ann = collected.attachments[0].annotations[0];
    assert(
      ann.tags.length === 1 && ann.tags[0] === "user-tag",
      `Expected only user tags after collectItemData, got ${JSON.stringify(ann.tags)}`,
    );
    assert(
      ann.format?.kind === "code" && ann.format.language === "tsjs",
      `Expected sanitized code language 'tsjs', got ${JSON.stringify(ann.format)}`,
    );
  } finally {
    (globalThis as any).Zotero = prevZotero;
  }
}

// 2. Untyped Code Block via joplin:code tag
{
  const document = await exportWithMockZotero([
    {
      key: "ANNCODE1",
      text: "/JAVA_DEV/glassfish7/bin/asadmin start-domain domain1\r\necho done",
      comment: "Run from extracted directory.",
      pageLabel: "46",
      pageIndex: 45,
      tags: ["joplin:code", "setup"],
    },
  ]);

  const expectedSection = [
    "#### Unassigned / Front Matter",
    "",
    "<small>Annotations not associated with a PDF outline section</small>",
    "",
    YELLOW_HEADING(1),
    "",
    "**01.**",
    "",
    "```",
    "/JAVA_DEV/glassfish7/bin/asadmin start-domain domain1",
    "echo done",
    "```",
    "",
    "<small>📄 p. 46 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT00001?page=46&annotation=ANNCODE1)</small>",
    "",
    "Run from extracted directory.",
    "",
    "Tags: `setup`",
  ].join("\n");

  assert(
    document.includes(expectedSection),
    `Untyped code block mismatch:\n${document}`,
  );
  assert(
    !document.includes("joplin:code"),
    `Internal code tag leaked into document note:\n${document}`,
  );
}

// 3. Typed Code Block, Code Language sanitization, fence expansion, explicit Quote (joplin:quote), and Plain Paragraph default
{
  const document = await exportWithMockZotero([
    {
      key: "ANNPLAINDEFAULT1",
      type: "underline",
      text: "Default plain line 1\nDefault plain line 2",
      pageLabel: "1",
      pageIndex: 0,
      tags: ["reading"],
    },
    {
      key: "ANNQUOTE1",
      type: "highlight",
      text: "Explicit quote line 1\nExplicit quote line 2",
      pageLabel: "2",
      pageIndex: 1,
      tags: ["joplin:quote", "quoted"],
    },
    {
      key: "ANNCODE2",
      text: "echo 'hi'\n```bash\nnested\n```",
      comment: "Shell snippet with nested fence.",
      pageLabel: "3",
      pageIndex: 2,
      tags: ["joplin:code: bash `rm ", "shell"],
    },
  ]);

  const expectedDefaultPlain = [
    "**01.** Default plain line 1",
    "Default plain line 2",
    "",
    "<small>📄 p. 1 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT00001?page=1&annotation=ANNPLAINDEFAULT1)</small>",
    "",
    "Tags: `reading`",
  ].join("\n");

  const expectedQuote = [
    "**02.**",
    "",
    "> Explicit quote line 1",
    "> Explicit quote line 2",
    "",
    "<small>📄 p. 2 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT00001?page=2&annotation=ANNQUOTE1)</small>",
    "",
    "Tags: `quoted`",
  ].join("\n");

  const expectedCode = [
    "**03.**",
    "",
    "````bashrm",
    "echo 'hi'",
    "```bash",
    "nested",
    "```",
    "````",
    "",
    "<small>📄 p. 3 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT00001?page=3&annotation=ANNCODE2)</small>",
    "",
    "Shell snippet with nested fence.",
    "",
    "Tags: `shell`",
  ].join("\n");

  assert(
    document.includes(YELLOW_HEADING(3)),
    `Expected Important Concepts heading with count 3:\n${document}`,
  );

  assert(
    document.includes(expectedDefaultPlain),
    `Default plain paragraph mismatch:\n${document}`,
  );
  assert(
    document.includes(expectedQuote),
    `Explicit quote mismatch:\n${document}`,
  );
  assert(
    !document.includes("joplin:quote"),
    `Internal quote tag leaked into document note:\n${document}`,
  );
  assert(
    document.includes(expectedCode),
    `Typed code block with fence expansion mismatch:\n${document}`,
  );
  assert(
    !document.includes("joplin:code:"),
    `Internal typed code tag leaked into document note:\n${document}`,
  );

  // Direct formatter call with AnnotationData.format omitted defaults to Plain Paragraph
  const directUnformatted = formatDocumentNote(
    {
      key: "ITEMDIRECT",
      version: 1,
      itemType: "book",
      libraryID: 1,
      libraryType: "user",
      title: "Direct Formatter Fallback",
      creators: [],
      date: "",
      year: "",
      publicationTitle: "",
      journalAbbreviation: "",
      DOI: "",
      url: "",
      abstractNote: "",
      tags: [],
      collections: [],
      citekey: "",
      notes: [],
      itemURI: "zotero://select/library/items/ITEMDIRECT",
      attachments: [
        {
          key: "ATTDIRECT",
          title: "direct.pdf",
          contentType: "application/pdf",
          filename: "direct.pdf",
          uri: "zotero://open-pdf/library/items/ATTDIRECT",
          annotations: [
            {
              key: "ANNDIRECT1",
              type: "highlight",
              text: "\r\nDirect unformatted text.\r\n",
              comment: "",
              color: "#ffd400",
              pageLabel: "1",
              pageIndex: 0,
              sortIndex: "00000|000001|00001",
              tags: [],
            },
          ],
        },
      ],
    },
    settings,
  );
  assert(
    directUnformatted.includes(
      [
        "#### Unassigned / Front Matter",
        "",
        "<small>Annotations not associated with a PDF outline section</small>",
        "",
        YELLOW_HEADING(1),
        "",
        "**01.** Direct unformatted text.",
        "",
        "<small>📄 p. 1 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTDIRECT?page=1&annotation=ANNDIRECT1)</small>",
      ].join("\n"),
    ) && !directUnformatted.includes("> Direct unformatted text."),
    `Formatter fallback with undefined format should export as Plain Paragraph:\n${directUnformatted}`,
  );
}

// 4. Chapter header link stays above formatted block with whitespace-only body guard
{
  const prevZotero = (globalThis as any).Zotero;
  try {
    (globalThis as any).Zotero = {
      Items: {
        get: (id: number) =>
          id === 20
            ? {
                id: 20,
                key: "ATT00001",
                libraryID: 1,
                isFileAttachment: () => true,
                attachmentContentType: "application/pdf",
                attachmentFilename: "sample.pdf",
                getDisplayTitle: () => "sample.pdf",
                getAnnotations: () => [
                  {
                    key: "ANNCHAP1",
                    isAnnotation: () => true,
                    annotationType: "highlight",
                    annotationText: "asadmin start-domain",
                    annotationComment: "Chapter note",
                    annotationColor: "#ffd400",
                    annotationPageLabel: "46",
                    annotationPosition: { pageIndex: 45 },
                    annotationSortIndex: "00045|000001|00001",
                    getTags: () => [
                      { tag: "joplin:code:bash" },
                      { tag: "cli" },
                    ],
                  },
                  {
                    key: "ANNEMPTY1",
                    isAnnotation: () => true,
                    annotationType: "highlight",
                    annotationText: "   \r\n  ",
                    annotationComment: "",
                    annotationColor: "#ffd400",
                    annotationPageLabel: "47",
                    annotationPosition: { pageIndex: 46 },
                    annotationSortIndex: "00046|000001|00001",
                    getTags: () => [{ tag: "joplin:plain" }, { tag: "keep" }],
                  },
                ],
                getNotes: () => [],
              }
            : null,
      },
      Libraries: { get: () => ({ libraryType: "user" }) },
      CreatorTypes: { getName: () => "author" },
      Prefs: { get: () => false },
      File: {},
      Reader: {
        _readers: [
          {
            itemID: 20,
            _internalReader: {
              _state: {
                outline: [
                  {
                    title: "Solution",
                    location: { position: { pageIndex: 45 } },
                  },
                ],
              },
            },
          },
        ],
      },
    };

    const data = await collectItemData({
      id: 10,
      key: "ITEM0001",
      version: 1,
      itemType: "book",
      libraryID: 1,
      isRegularItem: () => true,
      getField: (field: string) => (field === "title" ? "Sample Book" : ""),
      getCreators: () => [],
      getTags: () => [],
      getCollections: () => [],
      getAttachments: () => [20],
      getNotes: () => [],
    } as any);

    const rendered = formatDocumentNote(data, settings);
    const expectedChapterCode = [
      "#### Solution",
      "",
      "<small>Pages 46–47 · 2 annotations</small>",
      "",
      YELLOW_HEADING(2),
      "",
      "**01.**",
      "",
      "```bash",
      "asadmin start-domain",
      "```",
      "",
      "<small>📄 p. 46 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT00001?page=46&annotation=ANNCHAP1)</small>",
      "",
      "Chapter note",
      "",
      "Tags: `cli`",
    ].join("\n");
    const expectedEmptyPlain = [
      "**02.**",
      "",
      "<small>📄 p. 47 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT00001?page=47&annotation=ANNEMPTY1)</small>",
      "",
      "Tags: `keep`",
    ].join("\n");

    assert(
      rendered.includes(expectedChapterCode),
      `Chapter header + code block mismatch:\n${rendered}`,
    );
    assert(
      rendered.includes(expectedEmptyPlain),
      `Whitespace-only plain annotation spacing mismatch:\n${rendered}`,
    );
  } finally {
    (globalThis as any).Zotero = prevZotero;
  }
}

// 5. Recover multi-line indented Code Block from PDF rects when Zotero flattened annotationText (headless samples/pdf.pdf)
if (fs.existsSync("samples/pdf.pdf")) {
  const sampleLat1 = fs.readFileSync("samples/pdf.pdf").toString("latin1");
  const prevZotero = (globalThis as any).Zotero;
  let pdfReadCount = 0;
  try {
    (globalThis as any).Zotero = {
      Items: {
        get: (id: number) =>
          id === 20
            ? {
                id: 20,
                key: "DKUX2EBZ",
                libraryID: 1,
                isFileAttachment: () => true,
                isPDFAttachment: () => true,
                attachmentContentType: "application/pdf",
                attachmentFilename: "pdf.pdf",
                getDisplayTitle: () => "pdf.pdf",
                getFilePathAsync: async () => "/fake/pdf.pdf",
                getAnnotations: () => [
                  {
                    key: "XGSB2JDE",
                    isAnnotation: () => true,
                    annotationType: "highlight",
                    annotationText:
                      '<html>  <head> <title>Simple Math Servlet</title> </head> <body>  <h1>This is a simple Math Servlet</h1> <form method="POST" action="../MathServlet">  <label for="numa">Enter Number A: </label> <input type="text" id="numa" name="numa"/><br><br>  <label for="numb">Enter Number B: </label> <input type="text" id="numb" name="numb"/><br/><br/> <input type="submit" value="Submit Form"/> <input type="reset" value="Reset Form"/> </form> </body> </html>',
                    annotationComment: "",
                    annotationColor: "#ffd400",
                    annotationPageLabel: "60",
                    annotationPosition: {
                      pageIndex: 59,
                      rects: [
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
                      ],
                    },
                    annotationSortIndex: "00059|000001|00001",
                    getTags: () => [{ tag: "joplin:code:html" }],
                  },
                  {
                    key: "HXWJ4K4F",
                    isAnnotation: () => true,
                    annotationType: "highlight",
                    annotationText:
                      'ackage org.jakartaeerecipe.chapter01.recipe01_06;  import jakarta.servlet.annotation.*; import jakarta.servlet.http.*; import jakarta.servlet.ServletException; import java.io.*;  @WebServlet(name="MathServlet", urlPatterns={"/MathServlet"}) public class MathServlet extends HttpServlet {  @Override public void doPost(HttpServletRequest req, HttpServletResponse res)  throws IOException, ServletException { res.setContentType("text/html");',
                    annotationComment: "",
                    annotationColor: "#ffd400",
                    annotationPageLabel: "60",
                    annotationPosition: {
                      pageIndex: 59,
                      rects: [
                        [40, 368, 270, 380],
                        [35, 346, 200, 358],
                        [35, 335, 175, 347],
                        [35, 324, 215, 336],
                        [35, 302, 120, 314],
                        [35, 280, 320, 292],
                        [35, 269, 250, 281],
                        [57, 258, 110, 270],
                        [62, 247, 375, 259],
                        [89, 236, 265, 248],
                        [71, 214, 230, 226],
                      ],
                    },
                    annotationSortIndex: "00059|000002|00001",
                    getTags: () => [{ tag: "joplin:code:java" }],
                  },
                ],
                getNotes: () => [],
              }
            : null,
      },
      Libraries: { get: () => ({ libraryType: "user" }) },
      CreatorTypes: { getName: () => "author" },
      Prefs: { get: () => false },
      File: {
        getBinaryContentsAsync: async () => {
          pdfReadCount++;
          return sampleLat1;
        },
      },
    };

    const data = await collectItemData({
      id: 10,
      key: "HL4UFWPC",
      version: 1,
      itemType: "book",
      libraryID: 1,
      isRegularItem: () => true,
      getField: (field: string) => (field === "title" ? "Sample Book" : ""),
      getCreators: () => [],
      getTags: () => [],
      getCollections: () => [],
      getAttachments: () => [20],
      getNotes: () => [],
    } as any);

    const rendered = formatDocumentNote(data, settings);
    const expectedHtmlBlock = [
      "```html",
      "<html>",
      "    <head>",
      "    <title>Simple Math Servlet</title>",
      "    </head>",
      "    <body>",
      "        <h1>This is a simple Math Servlet</h1>",
      '        <form method="POST" action="../MathServlet">',
      '            <label for="numa">Enter Number A: </label>',
      '            <input type="text" id="numa" name="numa"/><br><br>',
      '                                 <label for="numb">Enter Number B: </label>',
      '                                <input type="text" id="numb" name="numb"/><br/><br/>',
      '            <input type="submit" value="Submit Form"/>',
      '            <input type="reset" value="Reset Form"/>',
      "        </form>",
      "    </body>",
      "</html>",
      "```",
    ].join("\n");

    const expectedJavaBlock = [
      "```java",
      " ackage org.jakartaeerecipe.chapter01.recipe01_06;",
      "",
      "import jakarta.servlet.annotation.*;",
      "import jakarta.servlet.http.*;",
      "import jakarta.servlet.ServletException;",
      "",
      "import java.io.*;",
      "",
      '@WebServlet(name="MathServlet", urlPatterns={"/MathServlet"})',
      "public class MathServlet extends HttpServlet {",
      "     @Override",
      "      public void doPost(HttpServletRequest req, HttpServletResponse res)",
      "            throws IOException, ServletException {",
      "",
      '        res.setContentType("text/html");',
      "```",
    ].join("\n");

    assert(
      rendered.includes(expectedHtmlBlock),
      `Recovered HTML code block mismatch:\n${rendered}`,
    );
    assert(
      rendered.includes(expectedJavaBlock),
      `Recovered Java code block mismatch:\n${rendered}`,
    );
    assert(
      pdfReadCount === 1,
      `Expected PDF to be read once per attachment, got ${pdfReadCount}`,
    );
  } finally {
    (globalThis as any).Zotero = prevZotero;
  }
}

// 6. Open-reader PDF.js textContent recovery and fallback guard when PDF text mismatches
{
  const prevZotero = (globalThis as any).Zotero;
  try {
    (globalThis as any).Zotero = {
      Items: {
        get: (id: number) =>
          id === 20
            ? {
                id: 20,
                key: "ATT_OPEN",
                libraryID: 1,
                isFileAttachment: () => true,
                isPDFAttachment: () => true,
                attachmentContentType: "application/pdf",
                attachmentFilename: "open.pdf",
                getDisplayTitle: () => "open.pdf",
                getAnnotations: () => [
                  {
                    key: "ANN_OPEN_CODE",
                    isAnnotation: () => true,
                    annotationType: "highlight",
                    annotationText: "if (ok) { run(); }",
                    annotationComment: "",
                    annotationColor: "#ffd400",
                    annotationPageLabel: "1",
                    annotationPosition: {
                      pageIndex: 0,
                      rects: [
                        [35, 700, 120, 712],
                        [53, 688, 120, 700],
                        [35, 676, 60, 688],
                      ],
                    },
                    annotationSortIndex: "00000|000001|00001",
                    getTags: () => [{ tag: "joplin:code:ts" }],
                  },
                  {
                    key: "ANN_OPEN_MISMATCH",
                    isAnnotation: () => true,
                    annotationType: "highlight",
                    annotationText: "completely different fallback text",
                    annotationComment: "",
                    annotationColor: "#ffd400",
                    annotationPageLabel: "1",
                    annotationPosition: {
                      pageIndex: 0,
                      rects: [
                        [35, 700, 120, 712],
                        [53, 688, 120, 700],
                      ],
                    },
                    annotationSortIndex: "00000|000002|00001",
                    getTags: () => [{ tag: "joplin:code:ts" }],
                  },
                  {
                    key: "ANN_OPEN_PLAIN",
                    isAnnotation: () => true,
                    annotationType: "highlight",
                    annotationText: "if (ok) { run(); }",
                    annotationComment: "",
                    annotationColor: "#ffd400",
                    annotationPageLabel: "1",
                    annotationPosition: {
                      pageIndex: 0,
                      rects: [
                        [35, 700, 120, 712],
                        [53, 688, 120, 700],
                        [35, 676, 60, 688],
                      ],
                    },
                    annotationSortIndex: "00000|000003|00001",
                    getTags: () => [{ tag: "joplin:plain" }],
                  },
                ],
                getNotes: () => [],
              }
            : null,
      },
      Libraries: { get: () => ({ libraryType: "user" }) },
      CreatorTypes: { getName: () => "author" },
      Prefs: { get: () => false },
      File: {},
      Reader: {
        _readers: [
          {
            itemID: 20,
            _internalReader: {
              _lastView: {
                _iframeWindow: {
                  PDFViewerApplication: {
                    pdfDocument: {
                      getPage: async (pageNum: number) => {
                        assert(
                          pageNum === 1,
                          `Expected 1-based page 1, got ${pageNum}`,
                        );
                        return {
                          getTextContent: async () => ({
                            items: [
                              {
                                str: "if (ok) {",
                                transform: [9, 0, 0, 9, 36, 702],
                                width: 40.5,
                              },
                              {
                                str: "run();",
                                transform: [9, 0, 0, 9, 54, 690],
                                width: 27,
                              },
                              {
                                str: "}",
                                transform: [9, 0, 0, 9, 36, 678],
                                width: 4.5,
                              },
                            ],
                          }),
                        };
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    };

    const data = await collectItemData({
      id: 10,
      key: "ITEM_OPEN",
      version: 1,
      itemType: "book",
      libraryID: 1,
      isRegularItem: () => true,
      getField: (field: string) =>
        field === "title" ? "Open Reader Book" : "",
      getCreators: () => [],
      getTags: () => [],
      getCollections: () => [],
      getAttachments: () => [20],
      getNotes: () => [],
    } as any);

    const rendered = formatDocumentNote(data, settings);
    assert(
      rendered.includes(
        ["```ts", "if (ok) {", "    run();", "}", "```"].join("\n"),
      ),
      `Open-reader code recovery mismatch:\n${rendered}`,
    );
    assert(
      rendered.includes(
        ["```ts", "completely different fallback text", "```"].join("\n"),
      ),
      `Fallback guard should keep original text on mismatch:\n${rendered}`,
    );
    assert(
      rendered.includes("**03.** if (ok) { run(); }\n"),
      `Plain Paragraph should preserve original Zotero text:\n${rendered}`,
    );
  } finally {
    (globalThis as any).Zotero = prevZotero;
  }
}

// 6. Seam 1 via collectItemData(): non-highlight types, 3/8-digit hex, HTML escaping, and invalid color security
{
  const prevZotero = (globalThis as any).Zotero;
  try {
    const mockAnns = [
      {
        key: "S1_NOTE",
        isAnnotation: () => true,
        annotationType: "note",
        annotationText: "",
        annotationComment: "Standalone note content.",
        annotationColor: "#a28ae5",
        annotationPageLabel: "1",
        annotationPosition: { pageIndex: 0 },
        annotationSortIndex: "00000|000001|00001",
        getTags: () => [],
      },
      {
        key: "S1_IMG_BAD_COLOR",
        isAnnotation: () => true,
        annotationType: "image",
        annotationText: "",
        annotationComment: "Image with invalid color.",
        annotationColor: "red; background:url(x)",
        annotationPageLabel: "2",
        annotationPosition: { pageIndex: 1 },
        annotationSortIndex: "00001|000001|00001",
        getTags: () => [],
        image: "data:image/png;base64,AAAA",
      },
      {
        key: "S1_3HEX_XSS",
        isAnnotation: () => true,
        annotationType: "highlight",
        annotationText: "Three hex custom XSS.",
        annotationComment: "",
        annotationColor: "#abc",
        annotationPageLabel: "3",
        annotationPosition: { pageIndex: 2 },
        annotationSortIndex: "00002|000001|00001",
        getTags: () => [{ tag: "joplin:code:ts" }, { tag: "security" }],
      },
    ];
    const attItem = {
      id: 30,
      key: "ATT_S1_COLLECT",
      libraryID: 1,
      isFileAttachment: () => true,
      attachmentContentType: "application/pdf",
      attachmentFilename: "seam1-collect.pdf",
      getDisplayTitle: () => "seam1-collect.pdf",
      getAnnotations: () => mockAnns,
      getNotes: () => [],
    };
    const regItem = {
      id: 29,
      key: "ITEM_S1_COLLECT",
      version: 1,
      itemType: "journalArticle",
      libraryID: 1,
      isRegularItem: () => true,
      getField: (field: string) =>
        field === "title" ? "Seam 1 Collect Test" : "",
      getCreators: () => [],
      getTags: () => [],
      getCollections: () => [],
      getAttachments: () => [30],
      getNotes: () => [],
    };
    (globalThis as any).Zotero = {
      Items: { get: (id: number) => (id === 30 ? attItem : null) },
      Libraries: { get: () => ({ libraryType: "user" }) },
      CreatorTypes: { getName: () => "author" },
      Prefs: { get: () => false },
      File: {},
      Annotations: {
        toJSON: async (ann: any) => ({
          type: ann.annotationType,
          text: ann.annotationText,
          comment: ann.annotationComment,
          color: ann.annotationColor,
          pageLabel: ann.annotationPageLabel,
          position: ann.annotationPosition,
          sortIndex: ann.annotationSortIndex,
          tags: ann.getTags(),
          image: ann.image,
        }),
      },
    };

    const data = await collectItemData(regItem as any);
    const customSettings: PluginSettings = {
      ...settings,
      colorLabels: {
        "#a28ae5": "Methodology",
        "#abc": "Alert <b attr=\"1\"> & '2'",
      },
    };
    const out = formatDocumentNote(data, customSettings);

    assert(
      out.includes('<h5 style="color:#493e67;">Methodology · 1</h5>') &&
        out.includes(
          "<small>📄 p. 1 · Note · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_S1_COLLECT?page=1&annotation=S1_NOTE)</small>",
        ) &&
        out.includes('<h5 style="color:#495057;">📝 Notes · 1</h5>') &&
        out.includes(
          "<small>📄 p. 2 · Image · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_S1_COLLECT?page=2&annotation=S1_IMG_BAD_COLOR)</small>",
        ) &&
        out.includes(
          '<h5 style="color:#4d545c;">Alert &lt;b attr=&quot;1&quot;&gt; &amp; &#39;2&#39; · 1</h5>',
        ) &&
        out.includes("**01.**\n\n```ts\nThree hex custom XSS.\n```") &&
        out.includes("Tags: `security`") &&
        !out.includes("joplin:code:ts") &&
        !out.includes("background:url") &&
        !out.includes("Sticky Note"),
      `Seam 1 collectItemData() -> formatter mismatch:\n${out}`,
    );
  } finally {
    (globalThis as any).Zotero = prevZotero;
  }
}

console.log("annotation format test: OK");
