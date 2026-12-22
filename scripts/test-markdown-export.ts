import fs from "node:fs";
import { formatDocumentNote } from "../src/modules/formatter";
import { t } from "../src/modules/i18n";
import {
  HeadingSlugTracker,
  scanMarkdownHeadings,
} from "../src/modules/markdownSlug";
import {
  AnnotationData,
  AttachmentData,
  ItemData,
  PluginSettings,
} from "../src/modules/types";
import { collectItemData } from "../src/modules/zoteroData";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

function categoryHeading(color: string, label: string, count: number): string {
  return `<h5 style="color:${color};">${label} · ${count}</h5>`;
}

function makeTestAnnotation(
  overrides: Partial<AnnotationData> &
    Pick<AnnotationData, "key" | "pageIndex" | "sortIndex">,
): AnnotationData {
  return {
    type: "highlight",
    text: "",
    comment: "",
    color: "",
    pageLabel: overrides.pageIndex >= 0 ? String(overrides.pageIndex + 1) : "",
    tags: [],
    ...overrides,
  };
}

function makeTestAttachment(
  key: string,
  title: string,
  annotations: AnnotationData[],
): AttachmentData {
  return {
    key,
    title,
    contentType: "application/pdf",
    filename: title,
    uri: `zotero://open-pdf/library/items/${key}`,
    annotations,
  };
}

function makeTestItem(
  key: string,
  title: string,
  attachments: AttachmentData[],
  overrides: Partial<ItemData> = {},
): ItemData {
  return {
    key,
    version: 1,
    itemType: "book",
    libraryID: 1,
    libraryType: "user",
    title,
    creators: [],
    date: "2026",
    year: "2026",
    publicationTitle: "",
    journalAbbreviation: "",
    DOI: "",
    url: "",
    abstractNote: "",
    tags: [],
    collections: [],
    citekey: "",
    itemURI: `zotero://select/library/items/${key}`,
    notes: [],
    attachments,
    ...overrides,
  };
}

function testLinearize(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function testContrastRatio(bgHex: string, fgHex: string): number {
  const parse = (hex: string): [number, number, number] => [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
  const lum = ([r, g, b]: [number, number, number]) =>
    0.2126 * testLinearize(r) +
    0.7152 * testLinearize(g) +
    0.0722 * testLinearize(b);
  const l1 = lum(parse(bgHex));
  const l2 = lum(parse(fgHex));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const baseSettings: PluginSettings = {
  joplinBaseUrl: "http://127.0.0.1:41184",
  joplinToken: "test-token",
  notebookName: "Zotero",
  exportLocationMode: "default",
  defaultLocationSource: "fixed",
  includeImages: true,
  includeAbstract: true,
  includeTags: true,
  includeStudyNotes: true,
  colorLabels: {
    "#ffd400": "Key Concept",
    "#ff6666": "Critique",
  },
};

// 1. Single-attachment formatting, deep outline, metadata, empty-slug outline chapter,
//    and document-wide slug collisions across Zotero Notes & TOC
{
  const item: ItemData = {
    key: "ITEMDOC1",
    version: 10,
    itemType: "book",
    libraryID: 1,
    libraryType: "user",
    title: "Spring in Action",
    creators: [{ firstName: "Craig", lastName: "Walls", name: "Craig Walls" }],
    date: "2022",
    year: "2022",
    publicationTitle: "Manning",
    journalAbbreviation: "",
    DOI: "10.1000/test",
    url: "https://example.com/book",
    abstractNote: "Spring overview.",
    tags: ["java", "spring"],
    collections: ["Architecture"],
    citekey: "walls2022spring",
    itemURI: "zotero://select/library/items/ITEMDOC1",
    notes: [
      {
        key: "NOTE1",
        title: "Summary",
        html: "",
        markdown: [
          "# Overview",
          "",
          "```markdown",
          "# Overview",
          "```",
          "",
          "Core container notes.",
        ].join("\n"),
        uri: "zotero://select/library/items/NOTE1",
      },
    ],
    attachments: [
      {
        key: "ATTACH01",
        title: "spring-in-action.pdf",
        contentType: "application/pdf",
        filename: "spring-in-action.pdf",
        uri: "zotero://open-pdf/library/items/ATTACH01",
        annotations: [
          {
            key: "ANNPRE01",
            type: "highlight",
            text: "Preface note before Chapter 1.",
            comment: "",
            color: "#ffd400",
            pageLabel: "12",
            pageIndex: 11,
            sortIndex: "00011|000001|00001",
            tags: [],
            format: { kind: "quote" },
          },
          {
            key: "ANN00001",
            type: "highlight",
            text: "Spring Core provides foundational mechanisms.",
            comment: "Important foundational quote.",
            color: "#FFD400",
            pageLabel: "32",
            pageIndex: 31,
            outline: {
              chapter: "Part I: Foundational Spring",
              section: "Chapter 1: Getting Started",
              context: "1.1 Discovering Spring Core",
            },
            sortIndex: "00031|000001|00001",
            tags: ["core", "spring"],
            format: { kind: "quote" },
          },
          {
            key: "ANN00002",
            type: "underline",
            text: "Plain second note on the same page.",
            comment: "",
            color: "",
            pageLabel: "32",
            pageIndex: 31,
            outline: {
              chapter: "Part I: Foundational Spring",
              section: "Chapter 1: Getting Started",
              context: "1.2 Initializing Beans",
            },
            sortIndex: "00031|000002|00001",
            tags: [],
            format: { kind: "plain" },
          },
          {
            key: "ANN00003",
            type: "highlight",
            text: 'const fence = "```ts";\n\nfunction run() {\n    return fence;\n}',
            comment: "",
            color: "#2ea8e5",
            pageLabel: "35",
            pageIndex: 34,
            outline: {
              chapter: "Part I: Foundational Spring",
              section: "Chapter 1: Getting Started",
            },
            sortIndex: "00034|000001|00001",
            tags: [],
            format: { kind: "code", language: "ts" },
          },
          {
            key: "ANN00004",
            type: "ink",
            text: "",
            comment: "Flow sketch",
            color: "#ff6666",
            pageLabel: "50",
            pageIndex: 49,
            outline: {
              chapter: "Chapter 2: Developing Web Applications",
              section: "Overview",
            },
            sortIndex: "00049|000001|00001",
            tags: ["diagram"],
            imageDataUri: "data:image/png;base64,BBBB",
          },
          {
            key: "ANN00005",
            type: "highlight",
            text: "Divider chapter section.",
            comment: "",
            color: "#2ea8e5",
            pageLabel: "",
            pageIndex: -1,
            outline: { chapter: "---" },
            sortIndex: "00060|000001|00001",
            tags: [],
          },
        ],
      },
    ],
  };

  const doc = formatDocumentNote(item, baseSettings);
  const docWithoutNotes = formatDocumentNote(
    { ...item, notes: [] },
    baseSettings,
  );

  // TOC in document note with Zotero Notes vs without Zotero Notes (#overview-2 vs #overview),
  // plus Unassigned / Front Matter placed last in TOC
  assert(
    doc.includes(
      [
        "### Table of Contents",
        "",
        "- [Part I: Foundational Spring](#part-i-foundational-spring)",
        "  - [Chapter 1: Getting Started](#chapter-1-getting-started)",
        "- [Chapter 2: Developing Web Applications](#chapter-2-developing-web-applications)",
        "  - [Overview](#overview-2)",
        "- ---",
        "- [Unassigned / Front Matter](#unassigned-front-matter)",
      ].join("\n"),
    ),
    `Unexpected document TOC:\n${doc}`,
  );
  assert(
    docWithoutNotes.includes("  - [Overview](#overview)\n"),
    `Expected note-free Overview slug '#overview', got:\n${docWithoutNotes}`,
  );
  assert(
    !doc.includes("(#)"),
    `Empty-slug heading must not emit broken (#) link:\n${doc}`,
  );

  // Chapter -> Section -> Category headings -> numbered annotations + Unassigned / Front Matter at end
  assert(
    doc.includes(
      [
        "#### Part I: Foundational Spring",
        "",
        "<small>Pages 32–35 · 3 annotations</small>",
        "",
        "##### Chapter 1: Getting Started",
        "",
        "<small>Pages 32–35 · 3 annotations</small>",
        "",
        categoryHeading("#8a6500", "🟡 ✦ Key Concept", 1),
        "",
        "**01. 1.1 Discovering Spring Core**",
        "",
        "> Spring Core provides foundational mechanisms.",
        "",
        "<small>📄 p. 32 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTACH01?page=32&annotation=ANN00001)</small>",
        "",
        "Important foundational quote.",
        "",
        "Tags: `core`, `spring`",
        "",
        categoryHeading("#495057", "📝 Notes", 2),
        "",
        "**01. 1.2 Initializing Beans**",
        "",
        "Plain second note on the same page.",
        "",
        "<small>📄 p. 32 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTACH01?page=32&annotation=ANN00002)</small>",
        "",
        "**02.**",
        "",
        "````ts",
        'const fence = "```ts";',
        "",
        "function run() {",
        "    return fence;",
        "}",
        "````",
        "",
        "<small>📄 p. 35 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTACH01?page=35&annotation=ANN00003)</small>",
      ].join("\n"),
    ),
    `Missing Chapter -> Section -> Category -> numbered annotation sequence:\n${doc}`,
  );

  assert(
    countOccurrences(doc, "#### Part I: Foundational Spring") === 1,
    "Chapter heading must not duplicate across annotations",
  );
  assert(
    countOccurrences(doc, "##### Chapter 1: Getting Started") === 1,
    "Section heading must not duplicate across annotations",
  );

  // Mapped colorLabels hides raw hex; user tags render cleanly
  assert(
    !doc.includes("#FFD400") && !doc.includes("Category:"),
    "Mapped color label must not leak raw hex or Category prefix",
  );
  assert(
    doc.includes(
      [
        categoryHeading("#b52e2e", "🔴 ❓ Critique", 1),
        "",
        "**01.**",
        "",
        "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:ANN00004}})",
        "",
        "<small>📄 p. 50 · Ink · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTACH01?page=50&annotation=ANN00004)</small>",
        "",
        "Flow sketch",
        "",
        "Tags: `diagram`",
      ].join("\n"),
    ),
    `Ink annotation rendering mismatch:\n${doc}`,
  );
  assert(
    doc.includes(
      [
        "#### ---",
        "",
        "<small>1 annotation</small>",
        "",
        "**01.** Divider chapter section.",
        "",
        "<small>[↗ Open in Zotero](zotero://open-pdf/library/items/ATTACH01?page=1&annotation=ANN00005)</small>",
      ].join("\n"),
    ),
    `Empty-slug outline chapter + missing page number fallback mismatch:\n${doc}`,
  );
  assert(
    doc.includes(
      [
        "#### Unassigned / Front Matter",
        "",
        "<small>Annotations not associated with a PDF outline section</small>",
        "",
        categoryHeading("#8a6500", "🟡 ✦ Key Concept", 1),
        "",
        "**01.**",
        "",
        "> Preface note before Chapter 1.",
        "",
        "<small>📄 p. 12 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTACH01?page=12&annotation=ANNPRE01)</small>",
      ].join("\n"),
    ),
    `Unassigned / Front Matter section mismatch:\n${doc}`,
  );
  assert(
    doc.includes(
      "---\n\n<small>Generated from Zotero · Exported to Joplin</small>",
    ) && !doc.includes('<a href="zotero://'),
    "Footer missing or raw HTML <a href='zotero://'> emitted",
  );

  // Formatter boundary: pure managed block, no Personal Notes, only minimal allowed HTML tags
  assert(
    !doc.includes("## My Study Notes"),
    "Formatters must never emit Personal Notes section",
  );
  const docWithoutAllowedHtml = doc
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<h5 style="color:#[0-9a-f]{6};">[^<]*<\/h5>/g, "")
    .replace(/<small>[^<]*<\/small>/g, "");
  assert(
    !/<[a-z][^>]*>/i.test(docWithoutAllowedHtml),
    `Output should not emit HTML tags outside <h5 style="color:..."> and <small>:\n${doc}`,
  );
}

// 2. Multi-attachment TOC nesting + excluding un-outlined attachment + zero-outline TOC omission
{
  const multiItem: ItemData = {
    key: "ITEMMULTI",
    version: 1,
    itemType: "journalArticle",
    libraryID: 1,
    libraryType: "user",
    title: "Multi PDF Study",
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
    itemURI: "zotero://select/library/items/ITEMMULTI",
    notes: [],
    attachments: [
      {
        key: "ATT_MAIN",
        title: "main-paper.pdf",
        contentType: "application/pdf",
        filename: "main-paper.pdf",
        uri: "zotero://open-pdf/library/items/ATT_MAIN",
        annotations: [
          {
            key: "A1",
            type: "highlight",
            text: "Intro quote",
            comment: "",
            color: "#ffd400",
            pageLabel: "1",
            pageIndex: 0,
            outline: { chapter: "1 Introduction", section: "1.1 Motivation" },
            sortIndex: "00000|000001|00001",
            tags: [],
          },
        ],
      },
      {
        key: "ATT_NO_OUTLINE",
        title: "slides.pdf",
        contentType: "application/pdf",
        filename: "slides.pdf",
        uri: "zotero://open-pdf/library/items/ATT_NO_OUTLINE",
        annotations: [
          {
            key: "A2",
            type: "highlight",
            text: "Slide note",
            comment: "",
            color: "#2ea8e5",
            pageLabel: "3",
            pageIndex: 2,
            sortIndex: "00002|000001|00001",
            tags: [],
          },
        ],
      },
      {
        key: "ATT_APP",
        title: "appendix.pdf",
        contentType: "application/pdf",
        filename: "appendix.pdf",
        uri: "zotero://open-pdf/library/items/ATT_APP",
        annotations: [
          {
            key: "A3",
            type: "highlight",
            text: "Proof quote",
            comment: "",
            color: "#ffd400",
            pageLabel: "10",
            pageIndex: 9,
            outline: { chapter: "A Proofs" },
            sortIndex: "00009|000001|00001",
            tags: [],
          },
        ],
      },
    ],
  };

  const docMulti = formatDocumentNote(multiItem, baseSettings);
  assert(
    docMulti.includes(
      [
        "### Table of Contents",
        "",
        "- [main-paper.pdf](#main-paperpdf)",
        "  - [1 Introduction](#1-introduction)",
        "    - [1.1 Motivation](#11-motivation)",
        "- [appendix.pdf](#appendixpdf)",
        "  - [A Proofs](#a-proofs)",
      ].join("\n"),
    ),
    `Multi-attachment TOC mismatch:\n${docMulti}`,
  );
  assert(
    !docMulti.includes("- [slides.pdf]"),
    "Attachment without outline headings must not appear in TOC",
  );
  assert(
    docMulti.includes("### [slides.pdf]") &&
      docMulti.includes("#### Unassigned / Front Matter") &&
      docMulti.includes("**01.** Slide note"),
    "Un-outlined attachment must still render its annotations under Unassigned / Front Matter",
  );

  const noOutlineItem: ItemData = {
    ...multiItem,
    attachments: [multiItem.attachments[1]],
  };
  const docNoOutline = formatDocumentNote(noOutlineItem, baseSettings);
  assert(
    !docNoOutline.includes("### Table of Contents"),
    "TOC must be omitted when no attachment has outline headings",
  );
}

// 3. Seam 1 end-to-end: collectItemData() with real samples/pdf.pdf -> formatDocumentNote()
if (fs.existsSync("samples/pdf.pdf")) {
  const sampleLat1 = fs.readFileSync("samples/pdf.pdf").toString("latin1");
  const prevZotero = (globalThis as any).Zotero;
  try {
    const mockAnns = [
      {
        key: "ANN_TOC",
        isAnnotation: () => true,
        annotationType: "highlight",
        annotationText: "Table of contents entry",
        annotationComment: "",
        annotationColor: "#ffd400",
        annotationPageLabel: "v",
        annotationPosition: JSON.stringify({ pageIndex: 4 }),
        annotationSortIndex: "00004|000001|00001",
        getTags: () => [],
      },
      {
        key: "ANN_DEEP",
        isAnnotation: () => true,
        annotationType: "highlight",
        annotationText: "Deploy the WAR package.",
        annotationComment: "Check server port.",
        annotationColor: "FFD400",
        annotationPageLabel: "52",
        annotationPosition: JSON.stringify({ pageIndex: 51 }),
        annotationSortIndex: "00051|000001|00001",
        getTags: () => [{ tag: "deploy" }],
      },
    ];

    const attItem = {
      id: 200,
      key: "ATTSAMP",
      libraryID: 1,
      itemType: "attachment",
      attachmentFilename: "jakarta-ee.pdf",
      attachmentContentType: "application/pdf",
      isFileAttachment: () => true,
      getFilePathAsync: async () => "/fake/jakarta-ee.pdf",
      getAnnotations: () => mockAnns,
      getNotes: () => [],
    };
    const parentItem = {
      id: 100,
      key: "ITEMSAMP",
      version: 3,
      libraryID: 1,
      itemType: "book",
      getField: (f: string) => (f === "title" ? "Jakarta EE Recipes" : ""),
      getCreators: () => [{ firstName: "Josh", lastName: "Juneau" }],
      getTags: () => [],
      getCollections: () => [],
      getAttachments: () => [200],
      getNotes: () => [],
    };
    const byId = new Map<number, any>([
      [100, parentItem],
      [200, attItem],
    ]);

    (globalThis as any).Zotero = {
      Items: { get: (id: number) => byId.get(id) },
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
      File: { getBinaryContentsAsync: async () => sampleLat1 },
      Prefs: { get: () => false },
    };

    const collected = await collectItemData(parentItem as any);
    const renderedDoc = formatDocumentNote(collected, baseSettings);

    // PDF outline titled "Table of Contents" collides with ### Table of Contents -> #table-of-contents-2
    assert(
      renderedDoc.includes("- [Table of Contents](#table-of-contents-2)"),
      `Expected PDF 'Table of Contents' outline slug to disambiguate to '#table-of-contents-2':\n${renderedDoc}`,
    );
    assert(
      renderedDoc.includes(
        [
          "#### Chapter 1: Jakarta Servlets",
          "",
          "<small>Page 52 · 1 annotation</small>",
          "",
          "##### 1-3. Packaging, Compiling, and Deploying a Servlet",
          "",
          "<small>Page 52 · 1 annotation</small>",
          "",
          categoryHeading("#8a6500", "🟡 ✦ Key Concept", 1),
          "",
          "**01. Quick Start**",
          "",
          "Deploy the WAR package.",
          "",
          "<small>📄 p. 52 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTSAMP?page=52&annotation=ANN_DEEP)</small>",
          "",
          "Check server port.",
          "",
          "Tags: `deploy`",
        ].join("\n"),
      ),
      `Seam 1 deep outline formatting mismatch:\n${renderedDoc}`,
    );
  } finally {
    (globalThis as any).Zotero = prevZotero;
  }
}

// 4. Heading-like lines inside annotation comments render as paragraphs and never reserve heading slugs
{
  const commentHeadingItem: ItemData = {
    key: "ITEMCMT1",
    version: 1,
    itemType: "journalArticle",
    libraryID: 1,
    libraryType: "user",
    title: "Comment Slug Safety",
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
    itemURI: "zotero://select/library/items/ITEMCMT1",
    notes: [],
    attachments: [
      {
        key: "ATTCMT",
        title: "notes.pdf",
        contentType: "application/pdf",
        filename: "notes.pdf",
        uri: "zotero://open-pdf/library/items/ATTCMT",
        annotations: [
          {
            key: "ANNCMT1",
            type: "highlight",
            text: "Quoted passage.",
            comment: [
              "Leading context.",
              "",
              "# Important observation",
              "",
              "## Secondary note",
              "",
              "```python",
              "# code comment",
              "```",
              "",
              "Closing line.",
            ].join("\n"),
            color: "#ffd400",
            pageLabel: "3",
            pageIndex: 2,
            outline: { chapter: "1 Introduction" },
            sortIndex: "00002|000001|00001",
            tags: [],
          },
          {
            key: "ANNCMT2",
            type: "highlight",
            text: "Target section passage.",
            comment: "",
            color: "#2ea8e5",
            pageLabel: "8",
            pageIndex: 7,
            outline: { chapter: "Important observation" },
            sortIndex: "00007|000001|00001",
            tags: [],
          },
        ],
      },
    ],
  };

  const rendered = formatDocumentNote(commentHeadingItem, baseSettings);

  assert(
    !rendered.includes("\n# Important observation\n") &&
      !rendered.includes("\n## Secondary note\n"),
    `Comment lines must not emit raw ATX headings:\n${rendered}`,
  );
  assert(
    rendered.includes(
      [
        "Leading context.",
        "",
        "\\# Important observation",
        "",
        "\\## Secondary note",
        "",
        "```python",
        "# code comment",
        "```",
        "",
        "Closing line.",
      ].join("\n"),
    ),
    `Multiline comment should escape heading-like lines as paragraphs while keeping fenced code:\n${rendered}`,
  );
  assert(
    rendered.includes("- [Important observation](#important-observation)") &&
      !rendered.includes("#important-observation-2"),
    `Comment must not reserve '#important-observation' before subsequent outline heading:\n${rendered}`,
  );
  const scannedTexts = scanMarkdownHeadings(rendered.split(/\r?\n/)).map(
    (h) => h.text,
  );
  assert(
    !scannedTexts.includes("Secondary note") &&
      scannedTexts.filter((t) => t === "Important observation").length === 1,
    `Scanned headings should exclude comment lines: ${JSON.stringify(scannedTexts)}`,
  );
}

// 5. Line starting with '#' between inline backticks interrupts a CommonMark paragraph as an ATX heading,
//    so formatCommentLines escapes it alongside any outside '#' line while keeping outline TOC slugs exact.
{
  const backtickCommentItem: ItemData = {
    key: "ITEMCMT2",
    version: 1,
    itemType: "journalArticle",
    libraryID: 1,
    libraryType: "user",
    title: "Backtick Comment Heading Safety",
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
    itemURI: "zotero://select/library/items/ITEMCMT2",
    notes: [],
    attachments: [
      {
        key: "ATTCMT2",
        title: "notes2.pdf",
        contentType: "application/pdf",
        filename: "notes2.pdf",
        uri: "zotero://open-pdf/library/items/ATTCMT2",
        annotations: [
          {
            key: "ANNBT1",
            type: "highlight",
            text: "Quoted excerpt.",
            comment: [
              "Here is an example:",
              "",
              "`",
              "# this is code, not a heading",
              "`",
              "",
              "# Genuine outside heading",
              "",
              "End of example.",
            ].join("\n"),
            color: "#ffd400",
            pageLabel: "2",
            pageIndex: 1,
            outline: { chapter: "1 Overview" },
            sortIndex: "00001|000001|00001",
            tags: [],
          },
          {
            key: "ANNBT2",
            type: "highlight",
            text: "Follow-up excerpt.",
            comment: "",
            color: "#2ea8e5",
            pageLabel: "5",
            pageIndex: 4,
            outline: { chapter: "this is code, not a heading" },
            sortIndex: "00004|000001|00001",
            tags: [],
          },
          {
            key: "ANNBT3",
            type: "highlight",
            text: "Closing excerpt.",
            comment: "",
            color: "#2ea8e5",
            pageLabel: "7",
            pageIndex: 6,
            outline: { chapter: "Genuine outside heading" },
            sortIndex: "00006|000001|00001",
            tags: [],
          },
        ],
      },
    ],
  };

  const rendered = formatDocumentNote(backtickCommentItem, baseSettings);

  assert(
    !rendered.includes("\n# this is code, not a heading\n") &&
      !rendered.includes("\n# Genuine outside heading\n"),
    `ATX lines between single backticks or outside must be escaped so CommonMark block parsing cannot promote them to headings:\n${rendered}`,
  );
  assert(
    rendered.includes(
      [
        "Here is an example:",
        "",
        "`",
        "\\# this is code, not a heading",
        "`",
        "",
        "\\# Genuine outside heading",
        "",
        "End of example.",
      ].join("\n"),
    ),
    `Expected escaped heading-like lines in comment:\n${rendered}`,
  );
  assert(
    rendered.includes(
      "- [this is code, not a heading](#this-is-code-not-a-heading)",
    ) &&
      !rendered.includes("#this-is-code-not-a-heading-2") &&
      rendered.includes(
        "- [Genuine outside heading](#genuine-outside-heading)",
      ) &&
      !rendered.includes("#genuine-outside-heading-2"),
    `Comment must not reserve outline heading slugs:\n${rendered}`,
  );
  const scannedTexts = scanMarkdownHeadings(rendered.split(/\r?\n/)).map(
    (h) => h.text,
  );
  assert(
    scannedTexts.filter((t) => t === "this is code, not a heading").length ===
      1 &&
      scannedTexts.filter((t) => t === "Genuine outside heading").length === 1,
    `Only the real PDF outline headings should be scanned: ${JSON.stringify(scannedTexts)}`,
  );
}

// 6. Semantic Category rendering in formatDocumentNote:
//    built-in defaults when colorLabels is undefined, case/hash normalization, custom overrides,
//    explicit {} opt-out, unmapped fallback preserving trimmed casing/prefix, and blank color omission
{
  const categoryItem: ItemData = {
    key: "ITEMCAT1",
    version: 1,
    itemType: "journalArticle",
    libraryID: 1,
    libraryType: "user",
    title: "Semantic Categories Test",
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
    itemURI: "zotero://select/library/items/ITEMCAT1",
    notes: [],
    attachments: [
      {
        key: "ATTCAT1",
        title: "categories.pdf",
        contentType: "application/pdf",
        filename: "categories.pdf",
        uri: "zotero://open-pdf/library/items/ATTCAT1",
        annotations: [
          {
            key: "C_YELLOW",
            type: "highlight",
            text: "Yellow default.",
            comment: "",
            color: "FFD400",
            pageLabel: "1",
            pageIndex: 0,
            sortIndex: "00000|000001|00001",
            tags: [],
          },
          {
            key: "C_YELLOW_LOWER",
            type: "highlight",
            text: "Yellow lowercase hash.",
            comment: "",
            color: "#ffd400",
            pageLabel: "1",
            pageIndex: 0,
            sortIndex: "00000|000001|00002",
            tags: [],
          },
          {
            key: "C_YELLOW_BARE_LOWER",
            type: "highlight",
            text: "Yellow bare lowercase.",
            comment: "",
            color: "ffd400",
            pageLabel: "1",
            pageIndex: 0,
            sortIndex: "00000|000001|00003",
            tags: [],
          },
          {
            key: "C_GREEN",
            type: "underline",
            text: "Green default.",
            comment: "",
            color: "#5FB236",
            pageLabel: "2",
            pageIndex: 1,
            sortIndex: "00001|000001|00001",
            tags: [],
          },
          {
            key: "C_BLUE",
            type: "highlight",
            text: "Blue default.",
            comment: "",
            color: "2ea8e5",
            pageLabel: "3",
            pageIndex: 2,
            sortIndex: "00002|000001|00001",
            tags: [],
          },
          {
            key: "C_RED",
            type: "highlight",
            text: "Red default.",
            comment: "",
            color: "#ff6666",
            pageLabel: "4",
            pageIndex: 3,
            sortIndex: "00003|000001|00001",
            tags: [],
          },
          {
            key: "C_RED_UPPER_BARE",
            type: "highlight",
            text: "Red bare uppercase.",
            comment: "",
            color: "FF6666",
            pageLabel: "4",
            pageIndex: 3,
            sortIndex: "00003|000001|00002",
            tags: [],
          },
          {
            key: "C_UNMAPPED_LOWER",
            type: "highlight",
            text: "Unmapped lowercase hash.",
            comment: "",
            color: "#aabbcc",
            pageLabel: "5",
            pageIndex: 4,
            sortIndex: "00004|000001|00000",
            tags: [],
          },
          {
            key: "C_UNMAPPED_HASH",
            type: "highlight",
            text: "Unmapped with hash.",
            comment: "",
            color: " #AABBCC ",
            pageLabel: "5",
            pageIndex: 4,
            sortIndex: "00004|000001|00001",
            tags: [],
          },
          {
            key: "C_UNMAPPED_BARE",
            type: "highlight",
            text: "Unmapped bare hex.",
            comment: "",
            color: "aabbdd",
            pageLabel: "6",
            pageIndex: 5,
            sortIndex: "00005|000001|00001",
            tags: [],
          },
          {
            key: "C_BLANK",
            type: "underline",
            text: "Colorless annotation.",
            comment: "Still keeps comment.",
            color: "   ",
            pageLabel: "7",
            pageIndex: 6,
            sortIndex: "00006|000001|00001",
            tags: [],
          },
          {
            key: "C_MISSING",
            type: "highlight",
            text: "Missing color annotation.",
            comment: "Missing color comment.",
            color: undefined as unknown as string,
            pageLabel: "8",
            pageIndex: 7,
            sortIndex: "00007|000001|00001",
            tags: ["no-color"],
          },
        ],
      },
    ],
  };

  const unsetColorSettings: PluginSettings = {
    ...baseSettings,
    colorLabels: undefined,
  };
  const output = formatDocumentNote(categoryItem, unsetColorSettings);

  for (const expectedHeading of [
    categoryHeading("#347b25", "🟢 ◆ Definitions", 1),
    categoryHeading("#8a6500", "🟡 ✦ Important Concepts", 3),
    categoryHeading("#176b9a", "🔵 ⚗ Examples", 1),
    categoryHeading("#b52e2e", "🔴 ❓ Questions / Problems", 2),
    categoryHeading("#495057", "📝 Notes", 5),
  ]) {
    assert(
      output.includes(expectedHeading),
      `Missing '${expectedHeading}' in document output:\n${output}`,
    );
  }
  assert(
    output.includes(
      "<small>📄 p. 2 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTCAT1?page=2&annotation=C_GREEN)</small>",
    ) &&
      output.includes(
        [
          "**04.** Colorless annotation.",
          "",
          "<small>📄 p. 7 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTCAT1?page=7&annotation=C_BLANK)</small>",
          "",
          "Still keeps comment.",
        ].join("\n"),
      ) &&
      output.includes(
        [
          "**05.** Missing color annotation.",
          "",
          "<small>📄 p. 8 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTCAT1?page=8&annotation=C_MISSING)</small>",
          "",
          "Missing color comment.",
          "",
          "Tags: `no-color`",
        ].join("\n"),
      ),
    `Blank/missing/unmapped color handling mismatch:\n${output}`,
  );
  assert(
    !/Type:\s*[^|\n]+\s*\|\s*Color:/i.test(output) &&
      !output.includes("Category:") &&
      !output.includes("Type: ") &&
      !output.includes("Color: ") &&
      !output.includes("FFD400") &&
      !output.includes("#ffd400") &&
      !output.includes("ffd400") &&
      !output.includes("#5FB236") &&
      !output.includes("2ea8e5") &&
      !output.includes("#ff6666") &&
      !output.includes("FF6666"),
    `Mapped colors must not leak raw hex, Category prefix, or legacy Type/Color metadata:\n${output}`,
  );

  // Verify original annotation.color values were not mutated
  assert(
    categoryItem.attachments[0].annotations[0].color === "FFD400" &&
      categoryItem.attachments[0].annotations.some(
        (a) => a.color === " #AABBCC ",
      ),
    "Annotation color values must remain unmutated internally",
  );

  // Custom user-defined mappings (with case/hash variation) replace defaults without merging
  // and keep custom labels verbatim (no guessed pluralization)
  const customSettings: PluginSettings = {
    ...baseSettings,
    colorLabels: {
      " #ffd400 ": "Crucial Idea",
      "5FB236": "Custom Proof",
    },
  };
  const customOutput = formatDocumentNote(categoryItem, customSettings);
  assert(
    customOutput.includes(categoryHeading("#8a6500", "🟡 ✦ Crucial Idea", 3)) &&
      customOutput.includes(
        categoryHeading("#347b25", "🟢 ◆ Custom Proof", 1),
      ) &&
      customOutput.includes(categoryHeading("#495057", "📝 Notes", 8)) &&
      !customOutput.includes("Important Concepts") &&
      !customOutput.includes("Definitions") &&
      !customOutput.includes("Examples") &&
      !customOutput.includes("Questions / Problems"),
    `Custom colorLabels should override without merging defaults:\n${customOutput}`,
  );

  // Explicit {} disables all built-in defaults; uncategorized annotations render without category heading
  const optOutSettings: PluginSettings = {
    ...baseSettings,
    colorLabels: {},
  };
  const optOutOutput = formatDocumentNote(categoryItem, optOutSettings);
  assert(
    !optOutOutput.includes('<h5 style="color:') &&
      optOutOutput.includes("**01.** Yellow default.") &&
      optOutOutput.includes("**12.** Missing color annotation.") &&
      !optOutOutput.includes("Important Concept") &&
      !optOutOutput.includes("Category:") &&
      !/Type:\s*[^|\n]+\s*\|\s*Color:/i.test(optOutOutput),
    `Explicit {} should disable all built-in defaults:\n${optOutOutput}`,
  );
}

// 7. Localized non-highlight annotation type indicators (Underline, Note, Image, Ink)
//    and omission for highlight / empty / unrecognized types
{
  assert(
    t("doc.annotationType.underline") === "Underline" &&
      t("doc.annotationType.note") === "Note" &&
      t("doc.annotationType.image") === "Image" &&
      t("doc.annotationType.ink") === "Ink" &&
      t("doc.categoryInline") === "Category" &&
      t("doc.typeInline") === "Type" &&
      t("doc.colorInline") === "Color",
    "Expected annotationType and retained inline i18n keys to resolve cleanly",
  );

  const typeItem: ItemData = {
    key: "ITEMTYPE1",
    version: 1,
    itemType: "journalArticle",
    libraryID: 1,
    libraryType: "user",
    title: "Annotation Type Badges Test",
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
    itemURI: "zotero://select/library/items/ITEMTYPE1",
    notes: [],
    attachments: [
      {
        key: "ATTTYPE1",
        title: "types.pdf",
        contentType: "application/pdf",
        filename: "types.pdf",
        uri: "zotero://open-pdf/library/items/ATTTYPE1",
        annotations: [
          {
            key: "T_HL_COL",
            type: "highlight",
            text: "Colored highlight.",
            comment: "",
            color: "#ffd400",
            pageLabel: "1",
            pageIndex: 0,
            sortIndex: "00000|000001|00001",
            tags: [],
          },
          {
            key: "T_HL_NONE",
            type: "highlight",
            text: "Colorless highlight.",
            comment: "Highlight comment.",
            color: "",
            pageLabel: "2",
            pageIndex: 1,
            sortIndex: "00001|000001|00001",
            tags: [],
          },
          {
            key: "T_UL_COL",
            type: "underline",
            text: "Colored underline.",
            comment: "",
            color: "#5fb236",
            pageLabel: "3",
            pageIndex: 2,
            sortIndex: "00002|000001|00001",
            tags: [],
          },
          {
            key: "T_UL_NONE",
            type: "underline",
            text: "Colorless underline.",
            comment: "Underline comment.",
            color: "",
            pageLabel: "4",
            pageIndex: 3,
            sortIndex: "00003|000001|00001",
            tags: [],
          },
          {
            key: "T_NOTE_COL",
            type: "note",
            text: "",
            comment: "Colored note.",
            color: "#2ea8e5",
            pageLabel: "5",
            pageIndex: 4,
            sortIndex: "00004|000001|00001",
            tags: [],
          },
          {
            key: "T_NOTE_NONE",
            type: "note",
            text: "",
            comment: "Colorless note.",
            color: "",
            pageLabel: "6",
            pageIndex: 5,
            sortIndex: "00005|000001|00001",
            tags: [],
          },
          {
            key: "T_IMG_COL",
            type: "image",
            text: "",
            comment: "Colored image.",
            color: "#ff6666",
            pageLabel: "7",
            pageIndex: 6,
            sortIndex: "00006|000001|00001",
            tags: [],
            imageDataUri: "data:image/png;base64,AAAA",
          },
          {
            key: "T_IMG_NONE",
            type: "image",
            text: "",
            comment: "Colorless image.",
            color: "",
            pageLabel: "8",
            pageIndex: 7,
            sortIndex: "00007|000001|00001",
            tags: [],
            imageDataUri: "data:image/png;base64,BBBB",
          },
          {
            key: "T_INK_COL",
            type: "ink",
            text: "",
            comment: "Colored ink.",
            color: "#ffd400",
            pageLabel: "9",
            pageIndex: 8,
            sortIndex: "00008|000001|00001",
            tags: [],
            imageDataUri: "data:image/png;base64,CCCC",
          },
          {
            key: "T_INK_NONE",
            type: "ink",
            text: "",
            comment: "Colorless ink.",
            color: "",
            pageLabel: "10",
            pageIndex: 9,
            sortIndex: "00009|000001|00001",
            tags: [],
            imageDataUri: "data:image/png;base64,DDDD",
          },
          {
            key: "T_EMPTY_TYPE",
            type: "",
            text: "Empty type colorless.",
            comment: "No badge expected.",
            color: "",
            pageLabel: "11",
            pageIndex: 10,
            sortIndex: "00010|000001|00001",
            tags: [],
          },
          {
            key: "T_UNKNOWN_TYPE",
            type: "unknown-custom",
            text: "Unrecognized type colored.",
            comment: "Only category badge expected.",
            color: "#5fb236",
            pageLabel: "12",
            pageIndex: 11,
            sortIndex: "00011|000001|00001",
            tags: [],
          },
          {
            key: "T_UNKNOWN_NONE",
            type: "unknown-custom",
            text: "Unrecognized type colorless.",
            comment: "No badge expected.",
            color: "",
            pageLabel: "13",
            pageIndex: 12,
            sortIndex: "00012|000001|00001",
            tags: [],
          },
        ],
      },
    ],
  };

  const defaultSettings: PluginSettings = {
    ...baseSettings,
    colorLabels: undefined,
  };
  const output = formatDocumentNote(typeItem, defaultSettings);

  assert(
    !output.includes("Sticky Note") &&
      !output.includes("Type: ") &&
      !output.includes("· Highlight ·") &&
      !output.includes(">Highlight<") &&
      !output.includes(">highlight<"),
    `Forbidden legacy Type prefix, Sticky Note label, or Highlight indicator emitted:\n${output}`,
  );

  const expectedBlocks = [
    // Colored highlight: no type label in <small>
    [
      "**01.** Colored highlight.",
      "",
      "<small>📄 p. 1 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=1&annotation=T_HL_COL)</small>",
    ].join("\n"),
    // Colorless highlight: under Notes · 5, no type label
    [
      "**01.** Colorless highlight.",
      "",
      "<small>📄 p. 2 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=2&annotation=T_HL_NONE)</small>",
      "",
      "Highlight comment.",
    ].join("\n"),
    // Colored underline: Underline in <small>
    [
      "**01.** Colored underline.",
      "",
      "<small>📄 p. 3 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=3&annotation=T_UL_COL)</small>",
    ].join("\n"),
    // Colorless underline: Underline in <small>
    [
      "**02.** Colorless underline.",
      "",
      "<small>📄 p. 4 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=4&annotation=T_UL_NONE)</small>",
      "",
      "Underline comment.",
    ].join("\n"),
    // Colored note: Note in <small>
    [
      "**01.**",
      "",
      "<small>📄 p. 5 · Note · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=5&annotation=T_NOTE_COL)</small>",
      "",
      "Colored note.",
    ].join("\n"),
    // Colorless note: Note in <small>
    [
      "**03.**",
      "",
      "<small>📄 p. 6 · Note · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=6&annotation=T_NOTE_NONE)</small>",
      "",
      "Colorless note.",
    ].join("\n"),
    // Colored image: Image in <small>
    [
      "**01.**",
      "",
      "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:T_IMG_COL}})",
      "",
      "<small>📄 p. 7 · Image · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=7&annotation=T_IMG_COL)</small>",
      "",
      "Colored image.",
    ].join("\n"),
    // Colorless image: Image in <small>
    [
      "**04.**",
      "",
      "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:T_IMG_NONE}})",
      "",
      "<small>📄 p. 8 · Image · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=8&annotation=T_IMG_NONE)</small>",
      "",
      "Colorless image.",
    ].join("\n"),
    // Colored ink: Ink in <small>
    [
      "**02.**",
      "",
      "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:T_INK_COL}})",
      "",
      "<small>📄 p. 9 · Ink · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=9&annotation=T_INK_COL)</small>",
      "",
      "Colored ink.",
    ].join("\n"),
    // Colorless ink: Ink in <small>
    [
      "**05.**",
      "",
      "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:T_INK_NONE}})",
      "",
      "<small>📄 p. 10 · Ink · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=10&annotation=T_INK_NONE)</small>",
      "",
      "Colorless ink.",
    ].join("\n"),
    // Empty type colorless
    [
      "**06.** Empty type colorless.",
      "",
      "<small>📄 p. 11 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=11&annotation=T_EMPTY_TYPE)</small>",
      "",
      "No badge expected.",
    ].join("\n"),
    // Unrecognized type colored: no type label in <small>
    [
      "**02.** Unrecognized type colored.",
      "",
      "<small>📄 p. 12 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=12&annotation=T_UNKNOWN_TYPE)</small>",
      "",
      "Only category badge expected.",
    ].join("\n"),
    // Unrecognized type colorless: no type label in <small>
    [
      "**07.** Unrecognized type colorless.",
      "",
      "<small>📄 p. 13 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=13&annotation=T_UNKNOWN_NONE)</small>",
      "",
      "No badge expected.",
    ].join("\n"),
  ];

  for (const block of expectedBlocks) {
    assert(
      output.includes(block),
      `Missing expected annotation type block:\n${block}\n\nActual:\n${output}`,
    );
  }
}

// 8. Seam 1 Ticket 03 coverage: deterministic 3/4/6/8-digit color generation,
//    WCAG AA (>= 4.5:1) contrast verification on emitted CSS, HTML escaping,
//    invalid CSS color security payloads, and full content preservation across both modes
{
  const seam1Item: ItemData = {
    key: "ITEM_SEAM1_T03",
    version: 3,
    itemType: "journalArticle",
    libraryID: 1,
    libraryType: "user",
    title: "Seam 1 Contrast & Security",
    creators: [],
    date: "2026",
    year: "2026",
    publicationTitle: "",
    journalAbbreviation: "",
    DOI: "",
    url: "",
    abstractNote: "",
    tags: ["security", "wcag"],
    collections: [],
    citekey: "",
    itemURI: "zotero://select/library/items/ITEM_SEAM1_T03",
    notes: [],
    attachments: [
      {
        key: "ATT_S1",
        title: "seam1.pdf",
        contentType: "application/pdf",
        filename: "seam1.pdf",
        uri: "zotero://open-pdf/library/items/ATT_S1",
        annotations: [
          // 3, 4, 6, 8-digit hex inputs + alpha compositing
          {
            key: "D_3HEX",
            type: "highlight",
            text: "Three digit hex.",
            comment: "",
            color: "#abc",
            pageLabel: "1",
            pageIndex: 0,
            sortIndex: "00000|000001|00001",
            tags: [],
          },
          {
            key: "D_4HEX",
            type: "highlight",
            text: "Four digit hex with alpha.",
            comment: "",
            color: "#abcd",
            pageLabel: "1",
            pageIndex: 0,
            sortIndex: "00000|000001|00002",
            tags: [],
          },
          {
            key: "D_6HEX_MAPPED",
            type: "highlight",
            text: "Custom mapped non-default 6-digit hex.",
            comment: "",
            color: "#a28ae5",
            pageLabel: "1",
            pageIndex: 0,
            sortIndex: "00000|000001|00003",
            tags: [],
          },
          {
            key: "D_8HEX_RED_ALPHA",
            type: "highlight",
            text: "Eight digit red alpha.",
            comment: "",
            color: "#ff000080",
            pageLabel: "2",
            pageIndex: 1,
            sortIndex: "00001|000001|00001",
            tags: [],
          },
          {
            key: "D_8HEX_TRANSPARENT",
            type: "highlight",
            text: "Fully transparent hex.",
            comment: "",
            color: "#00000000",
            pageLabel: "2",
            pageIndex: 1,
            sortIndex: "00001|000001|00002",
            tags: [],
          },
          {
            key: "D_WHITE",
            type: "highlight",
            text: "Pure white hex.",
            comment: "",
            color: "#ffffff",
            pageLabel: "2",
            pageIndex: 1,
            sortIndex: "00001|000001|00003",
            tags: [],
          },
          {
            key: "D_BLACK",
            type: "highlight",
            text: "Pure black hex.",
            comment: "",
            color: "#000000",
            pageLabel: "2",
            pageIndex: 1,
            sortIndex: "00001|000001|00004",
            tags: [],
          },
          {
            key: "D_YELLOW_ALPHA",
            type: "highlight",
            text: "Alpha yellow uses dynamic shading.",
            comment: "",
            color: "#ffd40080",
            pageLabel: "3",
            pageIndex: 2,
            sortIndex: "00002|000001|00001",
            tags: [],
          },
          {
            key: "D_YELLOW_OPAQUE8",
            type: "highlight",
            text: "Opaque 8-digit yellow uses exact reference.",
            comment: "",
            color: "#ffd400ff",
            pageLabel: "3",
            pageIndex: 2,
            sortIndex: "00002|000001|00002",
            tags: [],
          },
          // HTML escaping & multiline labels
          {
            key: "SEC_XSS",
            type: "highlight",
            text: "XSS label check.",
            comment: "Safe comment.",
            color: "#5fb236",
            pageLabel: "4",
            pageIndex: 3,
            sortIndex: "00003|000001|00001",
            tags: ["safe-tag"],
            format: { kind: "plain" },
          },
          {
            key: "SEC_QUOTES",
            type: "highlight",
            text: "Attribute quotes & newline check.",
            comment: "",
            color: "#2ea8e5",
            pageLabel: "4",
            pageIndex: 3,
            sortIndex: "00003|000001|00002",
            tags: [],
          },
          // Invalid CSS color security payloads (must omit category heading and style attribute)
          {
            key: "INV_WORD",
            type: "highlight",
            text: "Invalid named word.",
            comment: "After invalid word.",
            color: "not-a-color",
            pageLabel: "5",
            pageIndex: 4,
            sortIndex: "00004|000001|00001",
            tags: [],
          },
          {
            key: "INV_5HEX",
            type: "highlight",
            text: "Invalid 5-digit hex.",
            comment: "",
            color: "#12345",
            pageLabel: "5",
            pageIndex: 4,
            sortIndex: "00004|000001|00002",
            tags: [],
          },
          {
            key: "INV_7HEX",
            type: "highlight",
            text: "Invalid 7-digit hex.",
            comment: "",
            color: "#1234567",
            pageLabel: "5",
            pageIndex: 4,
            sortIndex: "00004|000001|00003",
            tags: [],
          },
          {
            key: "INV_NONHEX",
            type: "highlight",
            text: "Invalid z-hex.",
            comment: "",
            color: "#zzzzzz",
            pageLabel: "5",
            pageIndex: 4,
            sortIndex: "00004|000001|00004",
            tags: [],
          },
          {
            key: "INV_CSS_INJECT",
            type: "underline",
            text: "CSS injection payload on underline.",
            comment: "Keeps Underline pill only.",
            color: "red; background:url(javascript:alert(1))",
            pageLabel: "5",
            pageIndex: 4,
            sortIndex: "00004|000001|00005",
            tags: [],
          },
        ],
      },
    ],
  };

  const securitySettings: PluginSettings = {
    ...baseSettings,
    colorLabels: {
      "#abc": "Three Hex",
      "#abcd": "Four Hex Alpha",
      "#ff000080": "Eight Hex Red Alpha",
      "#00000000": "Transparent Hex",
      "#ffffff": "White Hex",
      "#000000": "Black Hex",
      "#ffd40080": "Alpha Yellow",
      "#ffd400ff": "Opaque Yellow 8",
      "#a28ae5": "Purple Concept",
      "#5fb236":
        "<script>alert(1)</script> & \"Quoted\" 'Single'\nLine2\r\nLine3",
      "#2ea8e5": '" onclick="alert(1)" > <img src=x>',
      "not-a-color": "ShouldNeverRender",
      "#12345": "Bad5Hex",
    },
  };

  const output = formatDocumentNote(seam1Item, securitySettings);

  // Verify deterministic dynamic hex colors & exact opaque reference lookup in <h5> headings
  for (const expected of [
    categoryHeading("#4d545c", "Three Hex", 1),
    categoryHeading("#51585f", "Four Hex Alpha", 1),
    categoryHeading("#493e67", "Purple Concept", 1),
    categoryHeading("#733939", "Eight Hex Red Alpha", 1),
    categoryHeading("#737373", "Transparent Hex", 1),
    categoryHeading("#737373", "White Hex", 1),
    categoryHeading("#000000", "Black Hex", 1),
    categoryHeading("#736939", "Alpha Yellow", 1),
    categoryHeading("#8a6500", "Opaque Yellow 8", 1),
  ]) {
    assert(
      output.includes(expected),
      `Missing expected deterministic heading '${expected}':\n${output}`,
    );
  }

  // Verify HTML escaping & collapsed newlines inside <h5>
  assert(
    output.includes(
      categoryHeading(
        "#347b25",
        "🟢 ◆ &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Quoted&quot; &#39;Single&#39; Line2 Line3",
        1,
      ),
    ) &&
      output.includes(
        categoryHeading(
          "#176b9a",
          "🔵 ⚗ &quot; onclick=&quot;alert(1)&quot; &gt; &lt;img src=x&gt;",
          1,
        ),
      ) &&
      !output.includes("<script>") &&
      !output.includes("<img src=x>") &&
      !output.includes('onclick="alert(1)"'),
    `HTML escaping or newline collapsing failed:\n${output}`,
  );

  // Verify invalid CSS colors never enter style="..." and fall back to Notes
  for (const forbidden of [
    "not-a-color",
    "#12345",
    "#1234567",
    "#zzzzzz",
    "javascript:alert",
    "background:url",
    "ShouldNeverRender",
    "Bad5Hex",
  ]) {
    assert(
      !output.includes(forbidden),
      `Invalid CSS color or unrendered label '${forbidden}' leaked:\n${output}`,
    );
  }

  // Verify invalid-color highlight & underline land under Notes · 5 cleanly
  assert(
    output.includes(categoryHeading("#495057", "📝 Notes", 5)) &&
      output.includes(
        [
          "**01.** Invalid named word.",
          "",
          "<small>📄 p. 5 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_S1?page=5&annotation=INV_WORD)</small>",
          "",
          "After invalid word.",
        ].join("\n"),
      ) &&
      output.includes(
        [
          "**05.** CSS injection payload on underline.",
          "",
          "<small>📄 p. 5 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_S1?page=5&annotation=INV_CSS_INJECT)</small>",
          "",
          "Keeps Underline pill only.",
        ].join("\n"),
      ) &&
      output.includes("**01.** XSS label check.") &&
      output.includes("Tags: `safe-tag`") &&
      !output.includes("joplin:plain"),
    `Invalid-color spacing or plain-format/tag preservation failed:\n${output}`,
  );
}

// 9. Focused WCAG AA (>= 4.5:1) domain regression for category heading colors:
//    - Exhaustive over all 4,096 3-digit hex colors (#000-#fff)
//    - Boundary sweep across 4-, 6-, and 8-digit extremal RGB corners ({0,255}^3 x alpha)
//      and reference-adjacent alpha values (0xfe vs 0xff), verifying every emitted heading
//      color achieves >= 4.5:1 contrast against white via formatDocumentNote(), plus Underline metadata label
{
  const domainColors: string[] = [];
  for (let i = 0; i < 4096; i++) {
    domainColors.push(`#${i.toString(16).padStart(3, "0")}`);
  }
  const corners = ["00", "ff"];
  const alphaNibbles = ["0", "1", "4", "8", "c", "e", "f"];
  for (const r of corners) {
    for (const g of corners) {
      for (const b of corners) {
        domainColors.push(`#${r}${g}${b}`);
        for (const a of alphaNibbles) {
          domainColors.push(`#${r[0]}${g[0]}${b[0]}${a}`);
        }
        for (const a8 of ["00", "01", "40", "80", "fe", "ff"]) {
          domainColors.push(`#${r}${g}${b}${a8}`);
        }
      }
    }
  }
  domainColors.push(
    "#ffd400",
    "#ffd400fe",
    "#ffd400ff",
    "#5fb236",
    "#5fb236fe",
    "#2ea8e5",
    "#2ea8e5fe",
    "#ff6666",
    "#ff6666fe",
    "#fffffe",
    "#010101",
    "#7f7f7f",
  );

  const headingColorRe =
    /<h5 style="color:(#[0-9a-f]{6});">[^<]*Contrast Check · 1<\/h5>/;
  for (const color of domainColors) {
    const domainItem = makeTestItem(
      "ITEM_WCAG",
      "WCAG Domain Check",
      [
        makeTestAttachment("ATT_WCAG", "domain.pdf", [
          makeTestAnnotation({
            key: "ANN_WCAG",
            text: "Contrast sample",
            color,
            pageIndex: 0,
            sortIndex: "00000|000001|00001",
          }),
        ]),
      ],
      { itemType: "journalArticle", date: "", year: "" },
    );
    const rendered = formatDocumentNote(domainItem, {
      ...baseSettings,
      colorLabels: { [color]: "Contrast Check" },
    });
    const match = rendered.match(headingColorRe);
    assert(
      match,
      `Expected Contrast Check heading color for ${color} in rendered output`,
    );
    const ratio = testContrastRatio("#ffffff", match![1]);
    assert(
      ratio >= 4.5,
      `WCAG domain contrast failure for ${color}: (#ffffff, ${match![1]}) ratio=${ratio.toFixed(4)} < 4.5`,
    );
  }

  const underlineItem = makeTestItem(
    "ITEM_UNDERLINE",
    "Underline Type Check",
    [
      makeTestAttachment("ATT_UL", "underline.pdf", [
        makeTestAnnotation({
          key: "ANN_UL",
          type: "underline",
          text: "Underlined sample",
          pageIndex: 0,
          sortIndex: "00000|000001|00001",
        }),
      ]),
    ],
    { itemType: "journalArticle", date: "", year: "" },
  );
  const underlineRendered = formatDocumentNote(underlineItem, baseSettings);
  assert(
    underlineRendered.includes(
      "- **Zotero**: [Open in Zotero](zotero://select/library/items/ITEM_UNDERLINE)",
    ) &&
      underlineRendered.includes(
        "### [underline.pdf](zotero://open-pdf/library/items/ATT_UL)",
      ) &&
      underlineRendered.includes(
        "<small>📄 p. 1 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_UL?page=1&annotation=ANN_UL)</small>",
      ),
    `Expected localized Underline metadata line and URIs in rendered output:\n${underlineRendered}`,
  );
}

// 10. Duplicate chapter & subchapter names, category ordering, restarted numbering,
//     reading-order preservation within categories, and Quote fallback priority (Q2)
{
  const structuredItem = makeTestItem(
    "ITEM_STRUCT",
    "Structured Study Notebook",
    [
      makeTestAttachment("ATT_STRUCT", "Wendler - Guide.pdf", [
        makeTestAnnotation({
          key: "U1",
          text: "Front matter general note.",
          pageIndex: 1,
          sortIndex: "00001|000001|00001",
        }),
        makeTestAnnotation({
          key: "C1_S1_Q",
          text: "Red question in Sec 1.",
          color: "#ff6666",
          pageIndex: 3,
          outline: {
            chapter: "Chapter 1: Foundations",
            section: "Exercises",
          },
          sortIndex: "00003|000001|00001",
        }),
        makeTestAnnotation({
          key: "C1_S1_D1",
          text: "First definition.",
          color: "#5fb236",
          pageIndex: 3,
          outline: {
            chapter: "Chapter 1: Foundations",
            section: "Exercises",
          },
          sortIndex: "00003|000002|00001",
        }),
        makeTestAnnotation({
          key: "C1_S1_D2",
          text: "Second definition.",
          color: "#5fb236",
          pageIndex: 5,
          outline: {
            chapter: "Chapter 1: Foundations",
            section: "Exercises",
          },
          sortIndex: "00005|000001|00001",
        }),
        makeTestAnnotation({
          key: "C1_S1_QUOTE_COLORED",
          text: "Colored quote stays in Important Concepts.",
          color: "#ffd400",
          pageIndex: 5,
          outline: {
            chapter: "Chapter 1: Foundations",
            section: "Exercises",
          },
          sortIndex: "00005|000002|00001",
          format: { kind: "quote" },
        }),
        makeTestAnnotation({
          key: "C1_S1_QUOTE_UNMAPPED",
          text: "Unmapped color with quote format falls back to Quotes.",
          color: "#aabbcc",
          pageIndex: 5,
          outline: {
            chapter: "Chapter 1: Foundations",
            section: "Exercises",
          },
          sortIndex: "00005|000003|00001",
          format: { kind: "quote" },
        }),
        makeTestAnnotation({
          key: "C1_S1_UNCUT",
          text: "Uncategorized plain note.",
          color: "#aabbcc",
          pageIndex: 5,
          outline: {
            chapter: "Chapter 1: Foundations",
            section: "Exercises",
          },
          sortIndex: "00005|000004|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "C2_EX",
          text: "Second chapter duplicate Exercises section.",
          color: "#2ea8e5",
          pageIndex: 15,
          outline: { chapter: "Chapter 2: Practice", section: "Exercises" },
          sortIndex: "00015|000001|00001",
        }),
        makeTestAnnotation({
          key: "C3_DUP",
          text: "Duplicate chapter title later in book.",
          color: "#ffd400",
          pageIndex: 19,
          outline: { chapter: "Chapter 1: Foundations" },
          sortIndex: "00019|000001|00001",
        }),
      ]),
    ],
    {
      creators: [
        {
          firstName: "Daniel",
          lastName: "Wendler",
          name: "Daniel Wendler",
          role: "author",
        },
      ],
      date: "2024",
      year: "2024",
      collections: ["SelfImprovement"],
    },
  );

  const structSettings: PluginSettings = {
    ...baseSettings,
    colorLabels: undefined,
  };
  const docStruct = formatDocumentNote(structuredItem, structSettings);

  // TOC preserves chapter/subchapter hierarchy, duplicate slugs (#exercises-2, #chapter-1-foundations-2), and Unassigned last
  assert(
    docStruct.includes(
      [
        "### Table of Contents",
        "",
        "- [Chapter 1: Foundations](#chapter-1-foundations)",
        "  - [Exercises](#exercises)",
        "- [Chapter 2: Practice](#chapter-2-practice)",
        "  - [Exercises](#exercises-2)",
        "- [Chapter 1: Foundations](#chapter-1-foundations-2)",
        "- [Unassigned / Front Matter](#unassigned-front-matter)",
      ].join("\n"),
    ),
    `Duplicate chapter/subchapter TOC mismatch:\n${docStruct}`,
  );

  // Category order inside Chapter 1 -> Exercises: Definitions -> Important Concepts -> Questions / Problems -> Quotes -> Notes
  const defsIdx = docStruct.indexOf(
    categoryHeading("#347b25", "🟢 ◆ Definitions", 2),
  );
  const impIdx = docStruct.indexOf(
    categoryHeading("#8a6500", "🟡 ✦ Important Concepts", 1),
  );
  const qpIdx = docStruct.indexOf(
    categoryHeading("#b52e2e", "🔴 ❓ Questions / Problems", 1),
  );
  const quotesIdx = docStruct.indexOf(
    categoryHeading("#495057", "❝ Quotes", 1),
  );
  const notesIdx = docStruct.indexOf(categoryHeading("#495057", "📝 Notes", 1));
  assert(
    defsIdx > 0 &&
      defsIdx < impIdx &&
      impIdx < qpIdx &&
      qpIdx < quotesIdx &&
      quotesIdx < notesIdx,
    `Semantic category priority order mismatch:\n${docStruct}`,
  );

  // Numbering restarts per category and reading order is preserved inside Definitions
  assert(
    docStruct.includes(
      [
        categoryHeading("#347b25", "🟢 ◆ Definitions", 2),
        "",
        "**01.** First definition.",
        "",
        "<small>📄 p. 4 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_STRUCT?page=4&annotation=C1_S1_D1)</small>",
        "",
        "**02.** Second definition.",
        "",
        "<small>📄 p. 6 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_STRUCT?page=6&annotation=C1_S1_D2)</small>",
      ].join("\n"),
    ),
    `Numbering or reading order inside Definitions mismatch:\n${docStruct}`,
  );

  // Colored quote stays in Important Concepts; unmapped quote falls back to Quotes
  assert(
    docStruct.includes(
      [
        categoryHeading("#8a6500", "🟡 ✦ Important Concepts", 1),
        "",
        "**01.**",
        "",
        "> Colored quote stays in Important Concepts.",
      ].join("\n"),
    ) &&
      docStruct.includes(
        [
          categoryHeading("#495057", "❝ Quotes", 1),
          "",
          "**01.**",
          "",
          "> Unmapped color with quote format falls back to Quotes.",
        ].join("\n"),
      ),
    `Quote priority/fallback mismatch:\n${docStruct}`,
  );

  // Unassigned with only uncategorized annotations emits no category heading
  assert(
    docStruct.includes(
      [
        "#### Unassigned / Front Matter",
        "",
        "<small>Annotations not associated with a PDF outline section</small>",
        "",
        "**01.** Front matter general note.",
        "",
        "<small>📄 p. 2 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_STRUCT?page=2&annotation=U1)</small>",
      ].join("\n"),
    ),
    `Uncategorized Unassigned section should omit category heading:\n${docStruct}`,
  );

  // Setext safety: every '---' line is preceded by a blank line
  const docLines = docStruct.split("\n");
  for (let i = 0; i < docLines.length; i++) {
    if (docLines[i] === "---") {
      assert(
        i > 0 && docLines[i - 1] === "",
        `Line ${i + 1} '---' must be preceded by a blank line to prevent Setext heading parsing`,
      );
    }
  }
}

// 11. Content-preserving annotation numbering & image layout regressions:
//     - Bold opening text, normal opening text, multiline & multiple paragraphs
//     - Lists and fenced code blocks inside Plain Paragraph
//     - Image/ink with outline context, without text/title, and with comments
//     - All supported annotation types & formats preserving original Markdown content
{
  const layoutOutline = {
    chapter: "Chapter 1: Jakarta Servlets",
    section: "1-2. Running Servlets",
  };
  const layoutItem = makeTestItem(
    "ITEM_LAYOUT",
    "Annotation Layout Preservation",
    [
      makeTestAttachment("ATT_LAYOUT", "recipes.pdf", [
        // Plain with outline.context = "Solution"
        makeTestAnnotation({
          key: "L_CTX_PLAIN",
          text: "Decompress the downloaded files within a directory on your workstation.",
          color: "#ffd400",
          pageIndex: 45,
          outline: { ...layoutOutline, context: "Solution" },
          sortIndex: "00045|000001|00001",
          format: { kind: "plain" },
        }),
        // Image with outline.context = "Solution" + comment
        makeTestAnnotation({
          key: "L_CTX_IMG",
          type: "image",
          comment: "GlassFish directory layout",
          color: "#ffd400",
          pageIndex: 45,
          outline: { ...layoutOutline, context: "Solution" },
          sortIndex: "00045|000002|00001",
          tags: ["diagram"],
          imageDataUri: "data:image/png;base64,AAAA",
        }),
        // Bold opening text in annotation.text itself (multi-paragraph)
        makeTestAnnotation({
          key: "L_BOLD_OPEN",
          text: "**Solution**\n\nRun `asadmin start-domain` with *default* settings.",
          color: "#ffd400",
          pageIndex: 46,
          outline: layoutOutline,
          sortIndex: "00046|000001|00001",
          format: { kind: "plain" },
        }),
        // Bold lead-in label followed by normal text on the same line
        makeTestAnnotation({
          key: "L_BOLD_INLINE",
          type: "underline",
          text: "**Key Rule:** preserve **all** [Markdown](https://example.com) formatting.",
          color: "#ffd400",
          pageIndex: 46,
          outline: layoutOutline,
          sortIndex: "00046|000002|00001",
          format: { kind: "plain" },
        }),
        // Normal opening text with multiple paragraphs and italic/code formatting
        makeTestAnnotation({
          key: "L_NORMAL_MULTI",
          text: "First normal paragraph with *italic* text.\n\nSecond paragraph with `inlineCode()` and a [link](https://example.com).",
          color: "#ffd400",
          pageIndex: 47,
          outline: layoutOutline,
          sortIndex: "00047|000001|00001",
          format: { kind: "plain" },
        }),
        // List inside Plain Paragraph (must not corrupt list syntax)
        makeTestAnnotation({
          key: "L_LIST",
          text: "- First bullet item\n- Second bullet item\n  - Nested bullet",
          color: "#ffd400",
          pageIndex: 48,
          outline: layoutOutline,
          sortIndex: "00048|000001|00001",
          format: { kind: "plain" },
        }),
        // Fenced code block inside Plain Paragraph (must not inject prefix onto ``` line)
        makeTestAnnotation({
          key: "L_FENCED_PLAIN",
          text: "```bash\nasadmin start-domain domain1\n```",
          color: "#ffd400",
          pageIndex: 49,
          outline: layoutOutline,
          sortIndex: "00049|000001|00001",
          format: { kind: "plain" },
        }),
        // Image without text or context (must not invent an artificial title)
        makeTestAnnotation({
          key: "L_IMG_NOTEXT",
          type: "image",
          comment: "Caption in comment only",
          color: "#ffd400",
          pageIndex: 50,
          outline: layoutOutline,
          sortIndex: "00050|000001|00001",
          imageDataUri: "data:image/png;base64,BBBB",
        }),
        // Ink with outline.context
        makeTestAnnotation({
          key: "L_INK_CTX",
          type: "ink",
          color: "#ffd400",
          pageIndex: 51,
          outline: { ...layoutOutline, context: "Architecture Sketch" },
          sortIndex: "00051|000001|00001",
          imageDataUri: "data:image/png;base64,CCCC",
        }),
        // Quote with outline.context (mapped color -> Important Concepts)
        makeTestAnnotation({
          key: "L_QUOTE_CTX",
          text: "Servlets respond to requests.\nSecond quoted line.",
          color: "#ffd400",
          pageIndex: 52,
          outline: { ...layoutOutline, context: "Core Definition" },
          sortIndex: "00052|000001|00001",
          format: { kind: "quote" },
        }),
        // Code Block with outline.context
        makeTestAnnotation({
          key: "L_CODE_CTX",
          text: '@WebServlet("/math")\npublic class MathServlet {}',
          color: "#ffd400",
          pageIndex: 53,
          outline: { ...layoutOutline, context: "Servlet Example" },
          sortIndex: "00053|000001|00001",
          format: { kind: "code", language: "java" },
        }),
        // Note annotation with outline.context
        makeTestAnnotation({
          key: "L_NOTE_CTX",
          type: "note",
          comment: "Remember to check web.xml.",
          color: "#ffd400",
          pageIndex: 54,
          outline: { ...layoutOutline, context: "Deployment Note" },
          sortIndex: "00054|000001|00001",
        }),
      ]),
    ],
  );

  const layoutSettings: PluginSettings = {
    ...baseSettings,
    colorLabels: undefined,
  };
  const renderedLayout = formatDocumentNote(layoutItem, layoutSettings);

  // 1. Plain + contextText merges number cleanly: **01. Solution**
  assert(
    renderedLayout.includes(
      [
        "**01. Solution**",
        "",
        "Decompress the downloaded files within a directory on your workstation.",
        "",
        "<small>📄 p. 46 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_LAYOUT?page=46&annotation=L_CTX_PLAIN)</small>",
      ].join("\n"),
    ),
    `Plain + contextText layout mismatch:\n${renderedLayout}`,
  );

  // 2. Image + contextText merges number cleanly: **02. Solution** + comment
  assert(
    renderedLayout.includes(
      [
        "**02. Solution**",
        "",
        "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:L_CTX_IMG}})",
        "",
        "<small>📄 p. 46 · Image · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_LAYOUT?page=46&annotation=L_CTX_IMG)</small>",
        "",
        "GlassFish directory layout",
        "",
        "Tags: `diagram`",
      ].join("\n"),
    ),
    `Image + contextText layout mismatch:\n${renderedLayout}`,
  );

  // 3. Bold opening text in annotation.text keeps bold and merges number cleanly
  assert(
    renderedLayout.includes(
      [
        "**03. Solution**",
        "",
        "Run `asadmin start-domain` with *default* settings.",
      ].join("\n"),
    ) &&
      renderedLayout.includes(
        "**04. Key Rule:** preserve **all** [Markdown](https://example.com) formatting.",
      ),
    `Bold opening text layout mismatch:\n${renderedLayout}`,
  );

  // 4. Normal opening text stays normal and preserves multiple paragraphs + inline formatting
  assert(
    renderedLayout.includes(
      [
        "**05.** First normal paragraph with *italic* text.",
        "",
        "Second paragraph with `inlineCode()` and a [link](https://example.com).",
      ].join("\n"),
    ),
    `Normal multiline paragraph layout mismatch:\n${renderedLayout}`,
  );

  // 5. Lists and fenced code blocks inside Plain Paragraph keep their Markdown block structure intact
  assert(
    renderedLayout.includes(
      [
        "**06.**",
        "",
        "- First bullet item",
        "- Second bullet item",
        "  - Nested bullet",
      ].join("\n"),
    ) &&
      renderedLayout.includes(
        ["**07.**", "", "```bash", "asadmin start-domain domain1", "```"].join(
          "\n",
        ),
      ),
    `List / fenced code block inside Plain Paragraph broken:\n${renderedLayout}`,
  );

  // 6. Image without text or context emits **08.** with no artificial title + keeps comment
  assert(
    renderedLayout.includes(
      [
        "**08.**",
        "",
        "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:L_IMG_NOTEXT}})",
        "",
        "<small>📄 p. 51 · Image · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_LAYOUT?page=51&annotation=L_IMG_NOTEXT)</small>",
        "",
        "Caption in comment only",
      ].join("\n"),
    ),
    `Image without text layout mismatch:\n${renderedLayout}`,
  );

  // 7. Ink, Quote, Code Block, and Note with contextText all keep **NN. Context** consistently
  assert(
    renderedLayout.includes(
      [
        "**09. Architecture Sketch**",
        "",
        "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:L_INK_CTX}})",
        "",
        "<small>📄 p. 52 · Ink · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_LAYOUT?page=52&annotation=L_INK_CTX)</small>",
      ].join("\n"),
    ) &&
      renderedLayout.includes(
        [
          "**10. Core Definition**",
          "",
          "> Servlets respond to requests.",
          "> Second quoted line.",
        ].join("\n"),
      ) &&
      renderedLayout.includes(
        [
          "**11. Servlet Example**",
          "",
          "```java",
          '@WebServlet("/math")',
          "public class MathServlet {}",
          "```",
        ].join("\n"),
      ) &&
      renderedLayout.includes(
        [
          "**12. Deployment Note**",
          "",
          "<small>📄 p. 55 · Note · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_LAYOUT?page=55&annotation=L_NOTE_CTX)</small>",
          "",
          "Remember to check web.xml.",
        ].join("\n"),
      ),
    `Ink/Quote/Code/Note context numbering layout mismatch:\n${renderedLayout}`,
  );

  // 8. Ensure no disconnected '**0N.** **' sequences were emitted
  assert(
    !/\*\*\d{2}\.\*\*\s+\*\*/.test(renderedLayout) &&
      !/\*\*\d{2}\.\*\*\n\n\*\*/.test(renderedLayout),
    `Separated numbering and bold title detected:\n${renderedLayout}`,
  );
}

// 12. Corrections regression suite:
//     - Leading 0-3 whitespace before bold opening text vs 4-space/tab indented code
//     - Complete Markdown block & inline detection in rendered output
//     - outline.context combined with bold opening text
//     - TOC collision parity (Option A): annotation '# Introduction' preserved verbatim,
//       later '#### Introduction' chapter receives '#introduction-2' in both TOC and Joplin DOM slugs
{
  const blocksOutline = { chapter: "Chapter 1: Blocks & Whitespace" };
  const correctionsItem = makeTestItem(
    "ITEM_CORR",
    "Layout Corrections & TOC Parity",
    [
      makeTestAttachment("ATT_CORR", "handbook.pdf", [
        makeTestAnnotation({
          key: "M01",
          text: "  **Solution**\n\nAfter two leading spaces.",
          color: "#ffd400",
          pageIndex: 9,
          outline: blocksOutline,
          sortIndex: "00009|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M02",
          text: "   **Key Rule:** Keep *italics*.",
          color: "#ffd400",
          pageIndex: 9,
          outline: blocksOutline,
          sortIndex: "00009|000002|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M03",
          text: "    **indented bold not merged**",
          color: "#ffd400",
          pageIndex: 10,
          outline: blocksOutline,
          sortIndex: "00010|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M04",
          text: "\t**tab indented bold not merged**",
          color: "#ffd400",
          pageIndex: 10,
          outline: blocksOutline,
          sortIndex: "00010|000002|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M05",
          text: "> Blockquote",
          color: "#ffd400",
          pageIndex: 11,
          outline: blocksOutline,
          sortIndex: "00011|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M06",
          text: "# Introduction",
          color: "#ffd400",
          pageIndex: 11,
          outline: blocksOutline,
          sortIndex: "00011|000002|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M07",
          text: "1. Ordered item",
          color: "#ffd400",
          pageIndex: 12,
          outline: blocksOutline,
          sortIndex: "00012|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M08",
          text: "1) Alternative ordered item",
          color: "#ffd400",
          pageIndex: 12,
          outline: blocksOutline,
          sortIndex: "00012|000002|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M09",
          text: "* Bullet item",
          color: "#ffd400",
          pageIndex: 13,
          outline: blocksOutline,
          sortIndex: "00013|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M10",
          text: "+ Bullet item",
          color: "#ffd400",
          pageIndex: 13,
          outline: blocksOutline,
          sortIndex: "00013|000002|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M11",
          text: "~~~bash\necho hello\n~~~",
          color: "#ffd400",
          pageIndex: 14,
          outline: blocksOutline,
          sortIndex: "00014|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M12",
          text: "---",
          color: "#ffd400",
          pageIndex: 14,
          outline: blocksOutline,
          sortIndex: "00014|000002|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M13",
          text: "    indented code",
          color: "#ffd400",
          pageIndex: 15,
          outline: blocksOutline,
          sortIndex: "00015|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M14",
          text: "*italic text*",
          color: "#ffd400",
          pageIndex: 15,
          outline: blocksOutline,
          sortIndex: "00015|000002|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M15",
          text: "***bold italic text***",
          color: "#ffd400",
          pageIndex: 16,
          outline: blocksOutline,
          sortIndex: "00016|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M16",
          text: "**Important Detail**\n\nSubsequent paragraph.",
          color: "#ffd400",
          pageIndex: 17,
          outline: { ...blocksOutline, context: "Solution" },
          sortIndex: "00017|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "M17_INTRO",
          text: "Actual PDF chapter content.",
          color: "#5fb236",
          pageIndex: 24,
          outline: { chapter: "Introduction" },
          sortIndex: "00024|000001|00001",
          format: { kind: "plain" },
        }),
      ]),
    ],
  );

  const corrSettings: PluginSettings = {
    ...baseSettings,
    colorLabels: undefined,
  };
  const docCorr = formatDocumentNote(correctionsItem, corrSettings);

  // Leading 0-3 whitespace before bold merges cleanly; 4 spaces & tab stay indented code
  assert(
    docCorr.includes("**01. Solution**\n\nAfter two leading spaces.") &&
      docCorr.includes("**02. Key Rule:** Keep *italics*.") &&
      docCorr.includes("**03.**\n\n    **indented bold not merged**") &&
      docCorr.includes("**04.**\n\n\t**tab indented bold not merged**"),
    `Leading whitespace bold handling mismatch:\n${docCorr}`,
  );

  // Complete Markdown block & inline detection in rendered output
  for (const expectedBlock of [
    "**05.**\n\n> Blockquote",
    "**06.**\n\n# Introduction",
    "**07.**\n\n1. Ordered item",
    "**08.**\n\n1) Alternative ordered item",
    "**09.**\n\n* Bullet item",
    "**10.**\n\n+ Bullet item",
    "**11.**\n\n~~~bash\necho hello\n~~~",
    "**12.**\n\n---",
    "**13.**\n\n    indented code",
    "**14.** *italic text*",
    "**15.** ***bold italic text***",
  ]) {
    assert(
      docCorr.includes(expectedBlock),
      `Missing expected Markdown block/inline rendering '${expectedBlock}':\n${docCorr}`,
    );
  }

  // outline.context combined with bold opening text + subsequent paragraph
  assert(
    docCorr.includes(
      "**16. Solution**\n\n**Important Detail**\n\nSubsequent paragraph.",
    ) &&
      countOccurrences(docCorr, "**16. Solution**") === 1 &&
      countOccurrences(docCorr, "**Important Detail**") === 1,
    `outline.context + bold opening text mismatch:\n${docCorr}`,
  );

  // TOC collision parity (Option A): annotation '# Introduction' preserved verbatim,
  // and TOC links to the actual chapter's Joplin slug ('#introduction-2')
  const corrLines = docCorr.split("\n");
  const slugTracker = new HeadingSlugTracker();
  const slugByLine = new Map<number, string>();
  for (const heading of scanMarkdownHeadings(corrLines)) {
    slugByLine.set(heading.lineIndex, slugTracker.register(heading.text));
  }
  const chapterIntroLine = corrLines.indexOf("#### Introduction");
  assert(
    chapterIntroLine !== -1 &&
      slugByLine.get(chapterIntroLine) === "introduction-2",
    `Expected '#### Introduction' to receive Joplin slug 'introduction-2':\n${docCorr}`,
  );
  assert(
    docCorr.includes("- [Introduction](#introduction-2)") &&
      docCorr.includes("**06.**\n\n# Introduction"),
    `TOC collision parity failed:\n${docCorr}`,
  );
}

// 13. Ticket 01 edge cases at the formatter seam:
//     - Orphan section-only outline promoted to H4 chapter and top-level TOC entry
//     - Mixed Roman-numeral pageLabel + pageIndex+1 fallback range ('Pages ii–8')
//     - Single-page pageIndex+1 fallback ('Page 4') when pageLabel is blank
{
  const outlinePageEdgeItem = makeTestItem(
    "ITEM_T01_EDGE",
    "Ticket 01 Outline & Page Edge Cases",
    [
      makeTestAttachment("ATT_T01", "methods.pdf", [
        makeTestAnnotation({
          key: "ORPHAN_1",
          text: "Roman numeral front page note.",
          pageLabel: "ii",
          pageIndex: 1,
          outline: { section: "Standalone Methods" },
          sortIndex: "00001|000001|00001",
        }),
        makeTestAnnotation({
          key: "ORPHAN_2",
          text: "Numeric fallback page eight note.",
          pageLabel: "",
          pageIndex: 7,
          outline: { section: "Standalone Methods" },
          sortIndex: "00007|000001|00001",
        }),
        makeTestAnnotation({
          key: "SINGLE_FALLBACK",
          text: "Single page index fallback.",
          pageLabel: "",
          pageIndex: 3,
          outline: { chapter: "Single Page Chapter" },
          sortIndex: "00010|000001|00001",
        }),
      ]),
    ],
    { itemType: "journalArticle" },
  );

  const rendered = formatDocumentNote(outlinePageEdgeItem, baseSettings);
  assert(
    rendered.includes(
      [
        "### Table of Contents",
        "",
        "- [Standalone Methods](#standalone-methods)",
        "- [Single Page Chapter](#single-page-chapter)",
      ].join("\n"),
    ),
    `Orphan section-only TOC promotion mismatch:\n${rendered}`,
  );
  assert(
    rendered.includes(
      [
        "#### Standalone Methods",
        "",
        "<small>Pages ii–8 · 2 annotations</small>",
        "",
        "**01.** Roman numeral front page note.",
        "",
        "<small>📄 p. ii · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_T01?page=2&annotation=ORPHAN_1)</small>",
        "",
        "**02.** Numeric fallback page eight note.",
        "",
        "<small>📄 p. 8 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_T01?page=8&annotation=ORPHAN_2)</small>",
      ].join("\n"),
    ),
    `Orphan section promotion / mixed Roman+fallback range mismatch:\n${rendered}`,
  );
  assert(
    rendered.includes(
      [
        "#### Single Page Chapter",
        "",
        "<small>Page 4 · 1 annotation</small>",
        "",
        "**01.** Single page index fallback.",
        "",
        "<small>📄 p. 4 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_T01?page=4&annotation=SINGLE_FALLBACK)</small>",
      ].join("\n"),
    ),
    `Single pageIndex+1 fallback mismatch:\n${rendered}`,
  );
}

// 14. Ticket 02 edge cases at the formatter seam:
//     - Per-section category isolation (categories never flattened across chapters)
//     - All 5 built-in categories + multiple custom labels in first-appearance order + Notes last
//     - Colorless Quote fallback + custom-color "Quote" mapping combined under Quotes
//     - Distinct colors mapped to the same built-in label merge under one category heading
//     - Custom label "toString" (prototype-key safe)
{
  const ch1Outline = { chapter: "Chapter 1" };
  const categoryIsolationItem = makeTestItem(
    "ITEM_T02_EDGE",
    "Ticket 02 Category Isolation & Quote Merge",
    [
      makeTestAttachment("ATT_T02", "categories.pdf", [
        makeTestAnnotation({
          key: "T02_CH1_CUSTOM_A",
          text: "First custom label.",
          color: "#112233",
          pageIndex: 0,
          outline: ch1Outline,
          sortIndex: "00000|000001|00001",
        }),
        makeTestAnnotation({
          key: "T02_CH1_CUSTOM_B",
          text: "Custom label matching Object.prototype key.",
          color: "#abcdef",
          pageIndex: 0,
          outline: ch1Outline,
          sortIndex: "00000|000002|00001",
        }),
        makeTestAnnotation({
          key: "T02_CH1_UNCAT",
          text: "Colorless plain in mixed chapter.",
          pageIndex: 0,
          outline: ch1Outline,
          sortIndex: "00000|000003|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "T02_CH1_Q1",
          text: "Colorless quote fallback.",
          pageIndex: 1,
          outline: ch1Outline,
          sortIndex: "00001|000001|00001",
          format: { kind: "quote" },
        }),
        makeTestAnnotation({
          key: "T02_CH1_Q2",
          text: "Custom purple mapped to Quote.",
          color: "#9b59b6",
          pageIndex: 1,
          outline: ch1Outline,
          sortIndex: "00001|000002|00001",
          format: { kind: "quote" },
        }),
        makeTestAnnotation({
          key: "T02_CH1_QP",
          text: "Question item.",
          color: "#ff6666",
          pageIndex: 1,
          outline: ch1Outline,
          sortIndex: "00001|000003|00001",
        }),
        makeTestAnnotation({
          key: "T02_CH1_EX",
          text: "Example item.",
          color: "#2ea8e5",
          pageIndex: 2,
          outline: ch1Outline,
          sortIndex: "00002|000001|00001",
        }),
        makeTestAnnotation({
          key: "T02_CH1_IMP",
          text: "Important item.",
          color: "#ffd400",
          pageIndex: 2,
          outline: ch1Outline,
          sortIndex: "00002|000002|00001",
        }),
        makeTestAnnotation({
          key: "T02_CH1_DEF1",
          text: "Ch1 definition primary.",
          color: "#5fb236",
          pageIndex: 2,
          outline: ch1Outline,
          sortIndex: "00002|000003|00001",
        }),
        makeTestAnnotation({
          key: "T02_CH1_DEF2",
          text: "Ch1 definition alternate color.",
          color: "#445566",
          pageIndex: 3,
          outline: ch1Outline,
          sortIndex: "00003|000001|00001",
        }),
        makeTestAnnotation({
          key: "T02_CH2_DEF",
          text: "Ch2 definition restarts at 01.",
          color: "#5fb236",
          pageIndex: 9,
          outline: { chapter: "Chapter 2" },
          sortIndex: "00009|000001|00001",
        }),
      ]),
    ],
  );

  const t02Settings: PluginSettings = {
    ...baseSettings,
    colorLabels: {
      "#5fb236": "Definition",
      "#445566": "Definitions",
      "#ffd400": "Important Concept",
      "#2ea8e5": "Example",
      "#ff6666": "Question / Problem",
      "#9b59b6": "Quote",
      "#112233": "CustomAlpha",
      "#abcdef": "toString",
    },
  };

  const rendered = formatDocumentNote(categoryIsolationItem, t02Settings);
  const ch1Def = rendered.indexOf(
    categoryHeading("#347b25", "🟢 ◆ Definitions", 2),
  );
  const ch1Imp = rendered.indexOf(
    categoryHeading("#8a6500", "🟡 ✦ Important Concepts", 1),
  );
  const ch1Ex = rendered.indexOf(
    categoryHeading("#176b9a", "🔵 ⚗ Examples", 1),
  );
  const ch1Qp = rendered.indexOf(
    categoryHeading("#b52e2e", "🔴 ❓ Questions / Problems", 1),
  );
  const ch1Quotes = rendered.indexOf(categoryHeading("#495057", "❝ Quotes", 2));
  const ch1CustomA = rendered.indexOf("CustomAlpha · 1</h5>");
  const ch1CustomB = rendered.indexOf("toString · 1</h5>");
  const ch1Notes = rendered.indexOf(categoryHeading("#495057", "📝 Notes", 1));
  assert(
    ch1Def > 0 &&
      ch1Def < ch1Imp &&
      ch1Imp < ch1Ex &&
      ch1Ex < ch1Qp &&
      ch1Qp < ch1Quotes &&
      ch1Quotes < ch1CustomA &&
      ch1CustomA < ch1CustomB &&
      ch1CustomB < ch1Notes,
    `Per-section priority order (all 5 built-ins < CustomAlpha < toString < Notes) mismatch:\n${rendered}`,
  );
  assert(
    rendered.includes(
      [
        categoryHeading("#347b25", "🟢 ◆ Definitions", 2),
        "",
        "**01.** Ch1 definition primary.",
        "",
        "<small>📄 p. 3 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_T02?page=3&annotation=T02_CH1_DEF1)</small>",
        "",
        "**02.** Ch1 definition alternate color.",
        "",
        "<small>📄 p. 4 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_T02?page=4&annotation=T02_CH1_DEF2)</small>",
      ].join("\n"),
    ),
    `Distinct colors mapped to Definition should merge into Definitions · 2:\n${rendered}`,
  );
  assert(
    rendered.includes(
      [
        categoryHeading("#495057", "❝ Quotes", 2),
        "",
        "**01.**",
        "",
        "> Colorless quote fallback.",
        "",
        "<small>📄 p. 2 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_T02?page=2&annotation=T02_CH1_Q1)</small>",
        "",
        "**02.**",
        "",
        "> Custom purple mapped to Quote.",
        "",
        "<small>📄 p. 2 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_T02?page=2&annotation=T02_CH1_Q2)</small>",
      ].join("\n"),
    ),
    `Merged Quotes (colorless fallback + custom hex Quote) mismatch:\n${rendered}`,
  );
  assert(
    rendered.includes(
      `${categoryHeading("#347b25", "🟢 ◆ Definitions", 2)}\n\n**01.**`,
    ) &&
      rendered.includes(
        `${categoryHeading("#347b25", "🟢 ◆ Definitions", 1)}\n\n**01.**`,
      ),
    `Expected Definitions to group per chapter and restart at 01. in both chapters:\n${rendered}`,
  );
}

// 15. Ticket 03 edge cases at the formatter seam:
//     - Whitespace-padded bold delimiter ('** padded **') not falsely merged
//     - Inline code span & Markdown link opening text stay inline after '**NN.** '
//     - Ink annotation without context emits '**NN.**' without invented title + preserves comment/tags
{
  const t03Outline = { chapter: "Chapter 1" };
  const contentLayoutEdgeItem = makeTestItem(
    "ITEM_T03_EDGE",
    "Ticket 03 Content & Ink Edge Cases",
    [
      makeTestAttachment("ATT_T03", "content.pdf", [
        makeTestAnnotation({
          key: "T03_PADDED_BOLD",
          text: "** padded ** remains intact.",
          pageIndex: 4,
          outline: t03Outline,
          sortIndex: "00004|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "T03_INLINE_CODE",
          text: "`inlineCode()` opens this paragraph.",
          pageIndex: 4,
          outline: t03Outline,
          sortIndex: "00004|000002|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "T03_LINK",
          text: "[Reference](https://example.com) starts this line.",
          pageIndex: 5,
          outline: t03Outline,
          sortIndex: "00005|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "T03_INK_PLAIN",
          type: "ink",
          comment: "Freehand arrow",
          pageIndex: 6,
          outline: t03Outline,
          sortIndex: "00006|000001|00001",
          tags: ["sketch"],
          imageDataUri: "data:image/png;base64,DDDD",
        }),
        makeTestAnnotation({
          key: "T03_LEFT_PAD_BOLD",
          text: "** leftPad** remains unmerged.",
          pageIndex: 7,
          outline: t03Outline,
          sortIndex: "00007|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "T03_RIGHT_PAD_BOLD",
          text: "**rightPad ** remains unmerged.",
          pageIndex: 7,
          outline: t03Outline,
          sortIndex: "00007|000002|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "T03_ONE_SPACE_BOLD",
          text: " **One Space** still merges.",
          pageIndex: 8,
          outline: t03Outline,
          sortIndex: "00008|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "T03_TRIPLE_INLINE",
          text: "```inlineCode()``` stays inline.",
          pageIndex: 8,
          outline: t03Outline,
          sortIndex: "00008|000002|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "T03_HR_STAR",
          text: "***",
          pageIndex: 9,
          outline: t03Outline,
          sortIndex: "00009|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "T03_HR_UNDER",
          text: "___",
          pageIndex: 9,
          outline: t03Outline,
          sortIndex: "00009|000002|00001",
          format: { kind: "plain" },
        }),
      ]),
    ],
  );

  const rendered = formatDocumentNote(contentLayoutEdgeItem, baseSettings);
  assert(
    rendered.includes("**01.** ** padded ** remains intact.") &&
      rendered.includes("**02.** `inlineCode()` opens this paragraph.") &&
      rendered.includes(
        "**03.** [Reference](https://example.com) starts this line.",
      ) &&
      rendered.includes("**05.** ** leftPad** remains unmerged.") &&
      rendered.includes("**06.** **rightPad ** remains unmerged.") &&
      rendered.includes("**07. One Space** still merges.") &&
      rendered.includes("**08.** ```inlineCode()``` stays inline.") &&
      rendered.includes("**09.**\n\n***") &&
      rendered.includes("**10.**\n\n___"),
    `Inline opening / thematic break edge-case formatting mismatch:\n${rendered}`,
  );
  assert(
    rendered.includes(
      [
        "**04.**",
        "",
        "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:T03_INK_PLAIN}})",
        "",
        "<small>📄 p. 7 · Ink · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_T03?page=7&annotation=T03_INK_PLAIN)</small>",
        "",
        "Freehand arrow",
        "",
        "Tags: `sketch`",
      ].join("\n"),
    ) && !rendered.includes("joplin:plain"),
    `Ink without context or user tag formatting mismatch:\n${rendered}`,
  );
}

// 16. Deterministic merged built-in category colors & custom-hex Quote preservation:
//     - Custom hex mapped to "Quote" alone keeps its derived color (#462852)
//     - Reversed-order custom + default built-in colors prefer the canonical default (#347b25)
//     - Mixed custom-hex Quote + colorless Quote prefers #495057 regardless of order
//     - Multiple custom hexes mapped to the same built-in category choose lowest normalized hex (#0f3d1f) regardless of order
{
  const deterministicColorsSettings: PluginSettings = {
    ...baseSettings,
    colorLabels: {
      "#9b59b6": "Quote",
      "#336699": "Quotes",
      "#445566": "Definition",
      "#5fb236": "Definitions",
      "#bb6633": "Example",
      "#228844": "Examples",
    },
  };

  const deterministicColorsItem = makeTestItem(
    "ITEM_COLOR_ORDER",
    "Deterministic Category Colors",
    [
      makeTestAttachment("ATT_COLOR_ORDER", "colors.pdf", [
        makeTestAnnotation({
          key: "C1_CUSTOM_QUOTE",
          text: "Custom hex quote without colorless fallback.",
          color: "#9b59b6",
          pageIndex: 0,
          outline: {
            chapter: "Chapter 1: Custom Quote Only",
            section: "Single",
          },
          sortIndex: "00000|000001|00001",
          format: { kind: "quote" },
        }),
        makeTestAnnotation({
          key: "C1_CUSTOM_QUOTES_PLURAL",
          text: "Custom hex mapped to Quotes plural.",
          color: "#336699",
          pageIndex: 0,
          outline: {
            chapter: "Chapter 1: Custom Quote Only",
            section: "Plural",
          },
          sortIndex: "00000|000002|00001",
          format: { kind: "quote" },
        }),
        makeTestAnnotation({
          key: "C2_DEF_CUSTOM_FIRST",
          text: "Custom hex definition listed first.",
          color: "#445566",
          pageIndex: 1,
          outline: { chapter: "Chapter 2: Reversed Default Merge" },
          sortIndex: "00001|000001|00001",
        }),
        makeTestAnnotation({
          key: "C2_DEF_DEFAULT_SECOND",
          text: "Canonical green definition listed second.",
          color: "#5fb236",
          pageIndex: 1,
          outline: { chapter: "Chapter 2: Reversed Default Merge" },
          sortIndex: "00001|000002|00001",
        }),
        makeTestAnnotation({
          key: "C2_Q_CUSTOM_FIRST",
          text: "Custom quote listed first.",
          color: "#9b59b6",
          pageIndex: 2,
          outline: { chapter: "Chapter 2: Reversed Default Merge" },
          sortIndex: "00002|000001|00001",
          format: { kind: "quote" },
        }),
        makeTestAnnotation({
          key: "C2_Q_COLORLESS_SECOND",
          text: "Colorless quote listed second.",
          pageIndex: 2,
          outline: { chapter: "Chapter 2: Reversed Default Merge" },
          sortIndex: "00002|000002|00001",
          format: { kind: "quote" },
        }),
        makeTestAnnotation({
          key: "C3_EX_HIGH_HEX_FIRST",
          text: "Higher custom hex listed first.",
          color: "#bb6633",
          pageIndex: 3,
          outline: { chapter: "Chapter 3: Two Custom Hexes" },
          sortIndex: "00003|000001|00001",
        }),
        makeTestAnnotation({
          key: "C3_EX_LOW_HEX_SECOND",
          text: "Lower custom hex listed second.",
          color: "#228844",
          pageIndex: 3,
          outline: { chapter: "Chapter 3: Two Custom Hexes" },
          sortIndex: "00003|000002|00001",
        }),
        makeTestAnnotation({
          key: "C4_EX_LOW_HEX_FIRST",
          text: "Lower custom hex listed first.",
          color: "#228844",
          pageIndex: 4,
          outline: { chapter: "Chapter 4: Two Custom Hexes Swapped" },
          sortIndex: "00004|000001|00001",
        }),
        makeTestAnnotation({
          key: "C4_EX_HIGH_HEX_SECOND",
          text: "Higher custom hex listed second.",
          color: "#bb6633",
          pageIndex: 4,
          outline: { chapter: "Chapter 4: Two Custom Hexes Swapped" },
          sortIndex: "00004|000002|00001",
        }),
      ]),
    ],
  );

  const rendered = formatDocumentNote(
    deterministicColorsItem,
    deterministicColorsSettings,
  );
  assert(
    rendered.includes(categoryHeading("#462852", "❝ Quotes", 1)) &&
      rendered.includes(categoryHeading("#172e45", "❝ Quotes", 1)),
    `Custom hexes mapped to Quote/Quotes should keep derived colors #462852 and #172e45:\n${rendered}`,
  );
  assert(
    rendered.includes(categoryHeading("#347b25", "🟢 ◆ Definitions", 2)),
    `Reversed custom+default Definitions should prefer canonical #347b25:\n${rendered}`,
  );
  assert(
    rendered.includes(categoryHeading("#495057", "❝ Quotes", 2)),
    `Custom-first + colorless Quote should resolve to #495057:\n${rendered}`,
  );
  assert(
    countOccurrences(
      rendered,
      categoryHeading("#0f3d1f", "🔵 ⚗ Examples", 2),
    ) === 2,
    `Both custom-only Examples chapters should deterministically use #0f3d1f:\n${rendered}`,
  );

  const hexLengthItem = makeTestItem(
    "ITEM_CH5_3HEX",
    "Canonical Hex Order & 8-Hex Default",
    [
      makeTestAttachment("ATT_CH5_3HEX", "hex3.pdf", [
        makeTestAnnotation({
          key: "C5_6HEX_FIRST",
          text: "6-digit hex listed first.",
          color: "#228844",
          pageIndex: 0,
          outline: { chapter: "Chapter 1: 3-Hex vs 6-Hex" },
          sortIndex: "00000|000001|00001",
        }),
        makeTestAnnotation({
          key: "C5_3HEX_SECOND",
          text: "3-digit hex (#246 -> #224466) listed second.",
          color: "#246",
          pageIndex: 0,
          outline: { chapter: "Chapter 1: 3-Hex vs 6-Hex" },
          sortIndex: "00000|000002|00001",
        }),
        makeTestAnnotation({
          key: "C5_DEF_CUSTOM_FIRST",
          text: "Custom hex listed before 8-digit opaque green.",
          color: "#445566",
          pageIndex: 1,
          outline: { chapter: "Chapter 2: 8-Hex Default" },
          sortIndex: "00001|000001|00001",
        }),
        makeTestAnnotation({
          key: "C5_DEF_8HEX_SECOND",
          text: "Opaque 8-digit green (#5fb236ff) listed second.",
          color: "#5fb236ff",
          pageIndex: 1,
          outline: { chapter: "Chapter 2: 8-Hex Default" },
          sortIndex: "00001|000002|00001",
        }),
      ]),
    ],
  );
  const hexLengthSettings: PluginSettings = {
    ...baseSettings,
    colorLabels: {
      "#228844": "Question / Problem",
      "#246": "Questions / Problems",
      "#445566": "Definition",
      "#5fb236ff": "Definitions",
    },
  };
  const hexRendered = formatDocumentNote(hexLengthItem, hexLengthSettings);
  assert(
    hexRendered.includes(
      categoryHeading("#0f1f2e", "🔴 ❓ Questions / Problems", 2),
    ) &&
      hexRendered.includes(categoryHeading("#347b25", "🟢 ◆ Definitions", 2)),
    `Canonical 3-hex (#246 -> #224466) or 8-hex opaque default (#5fb236ff) mismatch:\n${hexRendered}`,
  );
}

// 17. Non-numeric pageLabel subtitles when pageIndex < 0, out-of-order numeric sorting, and missing page omission:
//     - Single non-numeric pageLabel ('ii') with pageIndex < 0 -> 'Page ii'
//     - Multi-page Roman numeral range ('ii'..'iv') with pageIndex < 0 -> 'Pages ii–iv'
//     - Mixed non-numeric pageLabel ('ii', pageIndex < 0) + numeric ('5', pageIndex 4) -> 'Pages ii–5'
//     - Out-of-order numeric pageIndex (7, then 2) preserves numeric min/max ('Pages 3–8')
//     - Missing page data (pageIndex < 0, blank/whitespace pageLabel) omits page range cleanly
{
  const pageLabelSubtitleItem = makeTestItem(
    "ITEM_PAGE_LABEL_SUBTITLES",
    "Non-Numeric Page Label Subtitles",
    [
      makeTestAttachment("ATT_PAGE_LABELS", "frontmatter.pdf", [
        makeTestAnnotation({
          key: "P_SINGLE_ROMAN",
          text: "Single Roman numeral annotation without pageIndex.",
          pageLabel: " ii ",
          pageIndex: -1,
          outline: { chapter: "Preface" },
          sortIndex: "00000|000001|00001",
        }),
        makeTestAnnotation({
          key: "P_RANGE_ROMAN_1",
          text: "First front-matter Roman annotation.",
          pageLabel: "ii",
          pageIndex: -1,
          outline: { chapter: "Foreword", section: "Roman Section" },
          sortIndex: "00000|000002|00001",
        }),
        makeTestAnnotation({
          key: "P_RANGE_ROMAN_2",
          text: "Second front-matter Roman annotation.",
          pageLabel: "iv",
          pageIndex: -1,
          outline: { chapter: "Foreword", section: "Roman Section" },
          sortIndex: "00000|000003|00001",
        }),
        makeTestAnnotation({
          key: "P_MIXED_ROMAN",
          text: "Mixed section Roman opener without pageIndex.",
          pageLabel: "ii",
          pageIndex: -1,
          outline: { chapter: "Bridge Chapter", section: "Roman to Arabic" },
          sortIndex: "00000|000004|00001",
        }),
        makeTestAnnotation({
          key: "P_MIXED_ARABIC",
          text: "Mixed section numeric page five.",
          pageLabel: "5",
          pageIndex: 4,
          outline: { chapter: "Bridge Chapter", section: "Roman to Arabic" },
          sortIndex: "00004|000001|00001",
        }),
        makeTestAnnotation({
          key: "P_UNSORTED_HIGH",
          text: "Out-of-order higher page first.",
          pageLabel: "",
          pageIndex: 7,
          outline: { chapter: "Unsorted Numeric Chapter" },
          sortIndex: "00007|000001|00001",
        }),
        makeTestAnnotation({
          key: "P_UNSORTED_LOW",
          text: "Out-of-order lower page second.",
          pageLabel: "",
          pageIndex: 2,
          outline: { chapter: "Unsorted Numeric Chapter" },
          sortIndex: "00002|000001|00001",
        }),
        makeTestAnnotation({
          key: "P_UNSORTED_LABEL_HIGH",
          text: "Out-of-order numeric pageLabel ten without pageIndex.",
          pageLabel: "10",
          pageIndex: -1,
          outline: { chapter: "Unsorted Numeric Labels Chapter" },
          sortIndex: "00000|000005|00001",
        }),
        makeTestAnnotation({
          key: "P_UNSORTED_LABEL_LOW",
          text: "Out-of-order numeric pageLabel three without pageIndex.",
          pageLabel: "3",
          pageIndex: -1,
          outline: { chapter: "Unsorted Numeric Labels Chapter" },
          sortIndex: "00000|000006|00001",
        }),
        makeTestAnnotation({
          key: "P_NO_PAGE",
          text: "Annotation with whitespace pageLabel and no pageIndex.",
          pageLabel: "   ",
          pageIndex: -1,
          outline: { chapter: "Unpaged Chapter" },
          sortIndex: "00000|000007|00001",
        }),
        makeTestAnnotation({
          key: "P_NO_PAGE_EMPTY",
          text: "Annotation with empty pageLabel and no pageIndex.",
          pageLabel: "",
          pageIndex: -1,
          outline: { chapter: "Unpaged Chapter" },
          sortIndex: "00000|000008|00001",
        }),
      ]),
    ],
  );

  const rendered = formatDocumentNote(pageLabelSubtitleItem, baseSettings);
  assert(
    rendered.includes("#### Preface\n\n<small>Page ii · 1 annotation</small>"),
    `Single non-numeric pageLabel subtitle mismatch:\n${rendered}`,
  );
  assert(
    rendered.includes(
      "#### Foreword\n\n<small>Pages ii–iv · 2 annotations</small>",
    ) &&
      rendered.includes(
        "##### Roman Section\n\n<small>Pages ii–iv · 2 annotations</small>",
      ),
    `Roman numeral range subtitle mismatch:\n${rendered}`,
  );
  assert(
    rendered.includes(
      "##### Roman to Arabic\n\n<small>Pages ii–5 · 2 annotations</small>",
    ),
    `Mixed non-numeric + numeric range subtitle mismatch:\n${rendered}`,
  );
  assert(
    rendered.includes(
      "#### Unsorted Numeric Chapter\n\n<small>Pages 3–8 · 2 annotations</small>",
    ) &&
      rendered.includes(
        "#### Unsorted Numeric Labels Chapter\n\n<small>Pages 3–10 · 2 annotations</small>",
      ),
    `Out-of-order numeric subtitle should preserve numeric min/max:\n${rendered}`,
  );
  assert(
    rendered.includes("#### Unpaged Chapter\n\n<small>2 annotations</small>") &&
      !rendered.includes("p. 0"),
    `Missing page data should omit page range cleanly:\n${rendered}`,
  );
}

// 19. Single-pass TOC slugging parity: preceding un-outlined attachment + duplicate attachment/outline names + Markdown syntax in headings
{
  const slugParityItem: ItemData = {
    ...makeTestItem("ITEM_TOC_SINGLE_PASS", "TOC Single Pass Parity", [
      makeTestAttachment("ATT_UNOUTLINED_FIRST", "paper [1].pdf", [
        makeTestAnnotation({
          key: "SP_U1",
          text: "Front matter note before outlined PDFs.",
          pageIndex: 0,
          sortIndex: "00000|000001|00001",
          format: { kind: "plain" },
        }),
      ]),
      makeTestAttachment("ATT_OUTLINED_1", "paper [1].pdf", [
        makeTestAnnotation({
          key: "SP_O1",
          text: "# Overview",
          pageIndex: 1,
          outline: {
            chapter: "Chapter 1: *Core* & `init`",
            section: "[Overview](https://example.com)",
          },
          sortIndex: "00001|000001|00001",
          format: { kind: "plain" },
        }),
        makeTestAnnotation({
          key: "SP_O2",
          text: "Unassigned after outlined chapter.",
          pageIndex: 2,
          sortIndex: "00002|000001|00001",
          format: { kind: "plain" },
        }),
      ]),
      makeTestAttachment("ATT_OUTLINED_2", "paper [1].pdf", [
        makeTestAnnotation({
          key: "SP_O3",
          text: "Second outlined attachment duplicate heading.",
          pageIndex: 3,
          outline: {
            chapter: "Chapter 1: *Core* & `init`",
            section: "Overview",
          },
          sortIndex: "00003|000001|00001",
          format: { kind: "plain" },
        }),
      ]),
    ]),
    notes: [
      {
        key: "NOTE_SP",
        title: "Summary Note",
        html: "<p>Overview</p>",
        markdown: "# Overview",
        uri: "zotero://select/library/items/NOTE_SP",
      },
    ],
  };

  const doc = formatDocumentNote(slugParityItem, baseSettings);
  assert(
    doc.includes(
      [
        "### Table of Contents",
        "",
        "- [paper \\[1\\].pdf](#paper-1pdf-2)",
        "  - [Chapter 1: *Core* & `init`](#chapter-1-core-init)",
        "    - [\\[Overview\\](https://example.com)](#overview-2)",
        "  - [Unassigned / Front Matter](#unassigned-front-matter-2)",
        "- [paper \\[1\\].pdf](#paper-1pdf-3)",
        "  - [Chapter 1: *Core* & `init`](#chapter-1-core-init-2)",
        "    - [Overview](#overview-4)",
      ].join("\n"),
    ),
    `Single-pass TOC slug parity mismatch:\n${doc}`,
  );
}

// 19. Color Label seam coverage in formatDocumentNote without WeakSet side-channel:
//     default (undefined), custom + unprefixed/uppercase hex normalization,
//     and malformed colorLabels entries/objects (blank label, non-string value, null, array)
{
  const seamColorItem = makeTestItem("ITEM_COLOR_SEAM", "Color Seam Check", [
    makeTestAttachment("ATT_COLOR_SEAM", "colors.pdf", [
      makeTestAnnotation({
        key: "CS_1",
        text: "Yellow uppercase unprefixed",
        color: "FFD400",
        pageIndex: 0,
        sortIndex: "00000|000001|00001",
      }),
      makeTestAnnotation({
        key: "CS_2",
        text: "Green padded lowercase",
        color: " 5fb236 ",
        pageIndex: 0,
        sortIndex: "00000|000001|00002",
      }),
      makeTestAnnotation({
        key: "CS_3",
        text: "Blue quote fallback",
        color: "#2EA8E5",
        pageIndex: 0,
        sortIndex: "00000|000001|00003",
        format: { kind: "quote" },
      }),
      makeTestAnnotation({
        key: "CS_4",
        text: "Red unmapped plain",
        color: "#ff6666",
        pageIndex: 0,
        sortIndex: "00000|000001|00004",
        format: { kind: "plain" },
      }),
    ]),
  ]);

  const defaultDoc = formatDocumentNote(seamColorItem, {
    ...baseSettings,
    colorLabels: undefined,
  });
  assert(
    defaultDoc.includes(categoryHeading("#347b25", "🟢 ◆ Definitions", 1)) &&
      defaultDoc.includes(
        categoryHeading("#8a6500", "🟡 ✦ Important Concepts", 1),
      ) &&
      defaultDoc.includes(categoryHeading("#176b9a", "🔵 ⚗ Examples", 1)) &&
      defaultDoc.includes(
        categoryHeading("#b52e2e", "🔴 ❓ Questions / Problems", 1),
      ),
    `Default undefined colorLabels mismatch:\n${defaultDoc}`,
  );

  const partialMalformedDoc = formatDocumentNote(seamColorItem, {
    ...baseSettings,
    colorLabels: {
      " FFD400 ": "  Key Point  ",
      "5FB236": "   ",
      "#2ea8e5": 42 as unknown as string,
      "": "Empty Key",
      "not-a-color": "Invalid Key",
    },
  });
  assert(
    partialMalformedDoc.includes(
      categoryHeading("#8a6500", "🟡 ✦ Key Point", 1),
    ) &&
      partialMalformedDoc.includes(categoryHeading("#495057", "❝ Quotes", 1)) &&
      partialMalformedDoc.includes(categoryHeading("#495057", "📝 Notes", 2)) &&
      !partialMalformedDoc.includes("Empty Key") &&
      !partialMalformedDoc.includes("Invalid Key"),
    `Custom + malformed colorLabels entries mismatch:\n${partialMalformedDoc}`,
  );

  for (const malformedMap of [null, ["#ffd400"], "bad"] as unknown[]) {
    const fallbackDoc = formatDocumentNote(seamColorItem, {
      ...baseSettings,
      colorLabels: malformedMap as Record<string, string>,
    });
    assert(
      fallbackDoc.includes(categoryHeading("#495057", "❝ Quotes", 1)) &&
        fallbackDoc.includes(categoryHeading("#495057", "📝 Notes", 3)) &&
        !fallbackDoc.includes("Important Concepts"),
      `Non-object colorLabels (${JSON.stringify(malformedMap)}) should fall back safely:\n${fallbackDoc}`,
    );
  }
}

// 20. Pre-resolved imageMarkdownByKey option in formatDocumentNote:
{
  const imageSeamItem = makeTestItem("IMGSEAM1", "Image Seam Item", [
    makeTestAttachment("ATT_IMGSEAM", "figures.pdf", [
      makeTestAnnotation({
        key: "IMG_MAPPED",
        type: "image",
        text: "",
        comment:
          "Literal token ![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:IMG_MAPPED}}) in user comment stays intact",
        color: "#2ea8e5",
        pageLabel: "3",
        pageIndex: 2,
        sortIndex: "00002|000001",
        imageDataUri: "data:image/png;base64,AAAA",
        outline: { chapter: "Chapter 1" },
      }),
      makeTestAnnotation({
        key: "IMG_UNMAPPED",
        type: "image",
        text: "",
        comment: "Fallback placeholder check",
        color: "#2ea8e5",
        pageLabel: "4",
        pageIndex: 3,
        sortIndex: "00003|000001",
        imageDataUri: "data:image/png;base64,BBBB",
        outline: { chapter: "Chapter 1" },
      }),
    ]),
  ]);

  const renderedWithMap = formatDocumentNote(imageSeamItem, baseSettings, {
    imageMarkdownByKey: new Map([
      [
        "IMG_MAPPED",
        "![Zotero annotation image](:/res1234567890abcdef1234567890ab)<!-- zotero-joplin-image:IMG_MAPPED:deadbeef -->",
      ],
    ]),
  });

  assert(
    renderedWithMap.includes(
      "![Zotero annotation image](:/res1234567890abcdef1234567890ab)<!-- zotero-joplin-image:IMG_MAPPED:deadbeef -->",
    ) &&
      renderedWithMap.includes(
        "Literal token ![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:IMG_MAPPED}}) in user comment stays intact",
      ) &&
      renderedWithMap.includes(
        "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:IMG_UNMAPPED}})",
      ),
    `Pre-resolved imageMarkdownByKey mismatch:\n${renderedWithMap}`,
  );
}

console.log("markdown export test: OK");
