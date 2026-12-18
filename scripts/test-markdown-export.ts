import fs from "node:fs";
import {
  formatAnnotationsNote,
  formatDocumentNote,
} from "../src/modules/formatter";
import { t } from "../src/modules/i18n";
import { scanMarkdownHeadings } from "../src/modules/markdownSlug";
import { ItemData, PluginSettings } from "../src/modules/types";
import { collectItemData } from "../src/modules/zoteroData";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

function pillBadge(bg: string, fg: string, text: string): string {
  return `<span style="display:inline-block;background-color:${bg};color:${fg};border-radius:20px;padding:3px 10px;font-size:0.85em;font-weight:600;">${text}</span>`;
}

function typePill(label: string): string {
  return pillBadge("#f1f3f5", "#495057", label);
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

// 1. Single-attachment formatting, deep outline, metadata, legacy chapter fallback,
//    empty-slug TOC item, and document-wide slug collisions across Zotero Notes & TOC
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
            chapter: "1.1 Discovering Spring Core",
            sortIndex: "00031|000001|00001",
            tags: ["core", "spring", "joplin:code:ignored"],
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
            chapter: "1.2 Initializing Beans",
            sortIndex: "00031|000002|00001",
            tags: ["joplin:plain"],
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
            chapter: "---",
            sortIndex: "00060|000001|00001",
            tags: [],
          },
        ],
      },
    ],
  };

  const doc = formatDocumentNote(item, baseSettings);
  const annsOnly = formatAnnotationsNote(item, baseSettings);

  // TOC in document note vs annotations-only note (#overview-2 vs #overview because Zotero Notes exists only in doc)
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
      ].join("\n"),
    ),
    `Unexpected document TOC:\n${doc}`,
  );
  assert(
    annsOnly.includes("  - [Overview](#overview)\n"),
    `Expected annotations-only Overview slug '#overview', got:\n${annsOnly}`,
  );
  assert(
    !doc.includes("(#)"),
    `Empty-slug heading must not emit broken (#) link:\n${doc}`,
  );

  // Unchaptered preface (H4 Page 12) transitions cleanly to Chapter (H4) -> Section (H5) -> Page (H6)
  assert(doc.includes("\n#### Page 12\n"), "Preface should use H4 Page 12");
  assert(
    doc.includes(
      [
        "#### Part I: Foundational Spring",
        "",
        "##### Chapter 1: Getting Started",
        "",
        "###### Page 32",
        "",
        "**1.1 Discovering Spring Core**",
      ].join("\n"),
    ),
    `Missing Chapter -> Section -> Page -> bold context sequence:\n${doc}`,
  );

  // Consecutive annotations on Page 32 share one heading; chapter/section not duplicated
  assert(
    countOccurrences(doc, "###### Page 32") === 1,
    "Same page consecutive annotations must share one Page 32 heading",
  );
  assert(
    countOccurrences(doc, "#### Part I: Foundational Spring") === 1,
    "Chapter heading must not duplicate across annotations",
  );
  assert(
    countOccurrences(doc, "##### Chapter 1: Getting Started") === 1,
    "Section heading must not duplicate across annotations",
  );

  // Plain paragraph omits blockquote prefix and colorless underline emits standalone Underline pill
  assert(
    doc.includes(
      [
        "**1.2 Initializing Beans**",
        "",
        "Plain second note on the same page.",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTACH01?page=32&annotation=ANN00002)",
        "",
        typePill("Underline"),
        "",
        "###### Page 35",
      ].join("\n"),
    ),
    `Plain paragraph + colorless underline metadata mismatch:\n${doc}`,
  );

  // Code block preserves language, blank lines, indentation, embedded backticks, and shares empty context state
  assert(
    doc.includes(
      [
        "###### Page 35",
        "",
        "````ts",
        'const fence = "```ts";',
        "",
        "function run() {",
        "    return fence;",
        "}",
        "````",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTACH01?page=35&annotation=ANN00003)",
        "",
        pillBadge("#e0f2fc", "#176b9a", "#2ea8e5"),
      ].join("\n"),
    ),
    `Code block rendering mismatch:\n${doc}`,
  );

  // Metadata with mapped colorLabels (hiding raw hex) & ink resource + legacy chapter + Unknown page
  assert(
    doc.includes(pillBadge("#fff4bf", "#8a6500", "Key Concept")) &&
      !doc.includes("#FFD400") &&
      !doc.includes("Category:"),
    "Mapped color label should emit pill badge without raw hex or Category prefix",
  );
  assert(
    doc.includes("Tags: `core`, `spring`") &&
      !doc.includes("joplin:code:ignored"),
    "User tags should remain without joplin:* format tags",
  );
  assert(
    doc.includes(
      "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:ANN00004}})",
    ) &&
      doc.includes(
        `${pillBadge("#ffe5e5", "#b52e2e", "Critique")} ${typePill("Ink")}`,
      ) &&
      !doc.includes("#ff6666") &&
      doc.includes("Flow sketch"),
    "Ink annotation image/metadata/comment mismatch",
  );
  assert(
    doc.includes("\n#### ---\n\n###### Unknown page\n"),
    `Legacy chapter + Unknown page fallback mismatch:\n${doc}`,
  );

  // Formatter boundary: pure managed block, no Personal Notes, no unexpected HTML tags
  assert(
    !doc.includes("## My Study Notes") &&
      !annsOnly.includes("## My Study Notes"),
    "Formatters must never emit Personal Notes section",
  );
  const docWithoutBadges = doc
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<span style="display:inline-block;background-color:#[0-9a-f]{6};color:#[0-9a-f]{6};border-radius:20px;padding:3px 10px;font-size:0.85em;font-weight:600;">[^<]*<\/span>/g,
      "",
    );
  assert(
    !/<[a-z][^>]*>/i.test(docWithoutBadges),
    `Output should not emit HTML tags outside pill badges:\n${doc}`,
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
      docMulti.includes("\n#### Page 3\n"),
    "Un-outlined attachment must still render its annotations under H4 Page",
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

// 3. Seam 1 end-to-end: collectItemData() with real samples/pdf.pdf -> formatDocumentNote() / formatAnnotationsNote()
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
    const renderedAnns = formatAnnotationsNote(collected, baseSettings);

    // PDF outline titled "Table of Contents" collides with ### Table of Contents -> #table-of-contents-2
    assert(
      renderedDoc.includes("- [Table of Contents](#table-of-contents-2)") &&
        renderedAnns.includes("- [Table of Contents](#table-of-contents-2)"),
      `Expected PDF 'Table of Contents' outline slug to disambiguate to '#table-of-contents-2':\n${renderedDoc}`,
    );
    assert(
      renderedDoc.includes(
        [
          "#### Chapter 1: Jakarta Servlets",
          "",
          "##### 1-3. Packaging, Compiling, and Deploying a Servlet",
          "",
          "###### Page 52",
          "",
          "**Quick Start**",
          "",
          "Deploy the WAR package.",
          "",
          "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTSAMP?page=52&annotation=ANN_DEEP)",
          "",
          pillBadge("#fff4bf", "#8a6500", "Key Concept"),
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

  const doc = formatDocumentNote(commentHeadingItem, baseSettings);
  const annsOnly = formatAnnotationsNote(commentHeadingItem, baseSettings);

  for (const [label, rendered] of [
    ["document", doc],
    ["annotations", annsOnly],
  ] as const) {
    assert(
      !rendered.includes("\n# Important observation\n") &&
        !rendered.includes("\n## Secondary note\n"),
      `Comment lines must not emit raw ATX headings in ${label}:\n${rendered}`,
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
      `Multiline comment should escape heading-like lines as paragraphs while keeping fenced code in ${label}:\n${rendered}`,
    );
    assert(
      rendered.includes("- [Important observation](#important-observation)") &&
        !rendered.includes("#important-observation-2"),
      `Comment must not reserve '#important-observation' before subsequent outline heading in ${label}:\n${rendered}`,
    );
    const scannedTexts = scanMarkdownHeadings(rendered.split(/\r?\n/)).map(
      (h) => h.text,
    );
    assert(
      !scannedTexts.includes("Secondary note") &&
        scannedTexts.filter((t) => t === "Important observation").length === 1,
      `Scanned headings should exclude comment lines in ${label}: ${JSON.stringify(scannedTexts)}`,
    );
  }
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

  const doc = formatDocumentNote(backtickCommentItem, baseSettings);
  const annsOnly = formatAnnotationsNote(backtickCommentItem, baseSettings);

  for (const [label, rendered] of [
    ["document", doc],
    ["annotations", annsOnly],
  ] as const) {
    assert(
      !rendered.includes("\n# this is code, not a heading\n") &&
        !rendered.includes("\n# Genuine outside heading\n"),
      `ATX lines between single backticks or outside must be escaped so CommonMark block parsing cannot promote them to headings in ${label}:\n${rendered}`,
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
      `Expected escaped heading-like lines in comment in ${label}:\n${rendered}`,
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
      `Comment must not reserve outline heading slugs in ${label}:\n${rendered}`,
    );
    const scannedTexts = scanMarkdownHeadings(rendered.split(/\r?\n/)).map(
      (h) => h.text,
    );
    assert(
      scannedTexts.filter((t) => t === "this is code, not a heading").length ===
        1 &&
        scannedTexts.filter((t) => t === "Genuine outside heading").length ===
          1,
      `Only the real PDF outline headings should be scanned in ${label}: ${JSON.stringify(scannedTexts)}`,
    );
  }
}

// 6. Semantic Category rendering across formatDocumentNote and formatAnnotationsNote:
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
  const docDefault = formatDocumentNote(categoryItem, unsetColorSettings);
  const annsDefault = formatAnnotationsNote(categoryItem, unsetColorSettings);

  for (const [mode, output] of [
    ["document", docDefault],
    ["annotations", annsDefault],
  ] as const) {
    for (const expectedBadge of [
      pillBadge("#fff4bf", "#8a6500", "Important Concept"),
      `${pillBadge("#e3f4dc", "#347b25", "Definition")} ${typePill("Underline")}`,
      pillBadge("#e0f2fc", "#176b9a", "Example"),
      pillBadge("#ffe5e5", "#b52e2e", "Question / Problem"),
      pillBadge("#f1f4f7", "#4d545c", "#aabbcc"),
      pillBadge("#f1f4f7", "#4d545c", "#AABBCC"),
      pillBadge("#f1f4fa", "#4d5463", "aabbdd"),
    ]) {
      assert(
        output.includes(expectedBadge),
        `Missing '${expectedBadge}' in ${mode} output:\n${output}`,
      );
    }
    assert(
      countOccurrences(
        output,
        pillBadge("#fff4bf", "#8a6500", "Important Concept"),
      ) === 3 &&
        countOccurrences(
          output,
          pillBadge("#ffe5e5", "#b52e2e", "Question / Problem"),
        ) === 2,
      `Expected case/hash normalization variants to all resolve to pill badges in ${mode}:\n${output}`,
    );
    assert(
      output.includes(
        [
          "Colorless annotation.",
          "",
          "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTCAT1?page=7&annotation=C_BLANK)",
          "",
          typePill("Underline"),
          "",
          "Still keeps comment.",
        ].join("\n"),
      ) &&
        output.includes(
          [
            "Missing color annotation.",
            "",
            "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTCAT1?page=8&annotation=C_MISSING)",
            "",
            "Missing color comment.",
            "",
            "Tags: `no-color`",
          ].join("\n"),
        ),
      `Blank/missing color handling mismatch in ${mode}:\n${output}`,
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
      `Mapped colors must not leak raw hex, Category prefix, or legacy Type/Color metadata in ${mode}:\n${output}`,
    );
  }

  // Verify original annotation.color values were not mutated
  assert(
    categoryItem.attachments[0].annotations[0].color === "FFD400" &&
      categoryItem.attachments[0].annotations.some(
        (a) => a.color === " #AABBCC ",
      ),
    "Annotation color values must remain unmutated internally",
  );

  // Custom user-defined mappings (with case/hash variation) replace defaults without merging
  // while keeping the badge style associated with the normalized original annotation color
  const customSettings: PluginSettings = {
    ...baseSettings,
    colorLabels: {
      " #ffd400 ": "Crucial Idea",
      "5FB236": "Custom Proof",
    },
  };
  const docCustom = formatDocumentNote(categoryItem, customSettings);
  const annsCustom = formatAnnotationsNote(categoryItem, customSettings);
  for (const [mode, output] of [
    ["document", docCustom],
    ["annotations", annsCustom],
  ] as const) {
    assert(
      countOccurrences(
        output,
        pillBadge("#fff4bf", "#8a6500", "Crucial Idea"),
      ) === 3 &&
        output.includes(
          `${pillBadge("#e3f4dc", "#347b25", "Custom Proof")} ${typePill("Underline")}`,
        ) &&
        output.includes(pillBadge("#e0f2fc", "#176b9a", "2ea8e5")) &&
        output.includes(pillBadge("#ffe5e5", "#b52e2e", "#ff6666")) &&
        output.includes(pillBadge("#ffe5e5", "#b52e2e", "FF6666")) &&
        !output.includes("Important Concept") &&
        !output.includes("Definition") &&
        !output.includes("Example") &&
        !output.includes("Question / Problem"),
      `Custom colorLabels should override without merging defaults in ${mode}:\n${output}`,
    );
  }

  // Explicit {} disables all built-in defaults
  const optOutSettings: PluginSettings = {
    ...baseSettings,
    colorLabels: {},
  };
  const docOptOut = formatDocumentNote(categoryItem, optOutSettings);
  const annsOptOut = formatAnnotationsNote(categoryItem, optOutSettings);
  for (const output of [docOptOut, annsOptOut]) {
    assert(
      output.includes(pillBadge("#fff4bf", "#8a6500", "FFD400")) &&
        output.includes(pillBadge("#fff4bf", "#8a6500", "#ffd400")) &&
        output.includes(
          `${pillBadge("#e3f4dc", "#347b25", "#5FB236")} ${typePill("Underline")}`,
        ) &&
        output.includes(pillBadge("#e0f2fc", "#176b9a", "2ea8e5")) &&
        output.includes(pillBadge("#ffe5e5", "#b52e2e", "#ff6666")) &&
        !output.includes("Important Concept") &&
        !output.includes("Category:") &&
        !/Type:\s*[^|\n]+\s*\|\s*Color:/i.test(output),
      `Explicit {} should disable all built-in defaults:\n${output}`,
    );
  }
}

// 7. Localized non-highlight annotation type indicators (Underline, Note, Image, Ink)
//    and omission for highlight / empty / unrecognized types across both export modes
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
  const docTypes = formatDocumentNote(typeItem, defaultSettings);
  const annsTypes = formatAnnotationsNote(typeItem, defaultSettings);

  for (const [mode, output] of [
    ["document", docTypes],
    ["annotations", annsTypes],
  ] as const) {
    assert(
      !output.includes("Sticky Note") &&
        !output.includes("Type: ") &&
        !output.includes(typePill("Highlight")) &&
        !output.includes(">Highlight<") &&
        !output.includes(">highlight<"),
      `Forbidden legacy Type prefix, Sticky Note label, or Highlight badge emitted in ${mode}:\n${output}`,
    );

    const expectedBlocks = [
      // Colored highlight: category badge only
      [
        "Colored highlight.",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=1&annotation=T_HL_COL)",
        "",
        pillBadge("#fff4bf", "#8a6500", "Important Concept"),
      ].join("\n"),
      // Colorless highlight: no badge line or extra blank line
      [
        "Colorless highlight.",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=2&annotation=T_HL_NONE)",
        "",
        "Highlight comment.",
      ].join("\n"),
      // Colored underline: category + Underline separated by one space
      [
        "Colored underline.",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=3&annotation=T_UL_COL)",
        "",
        `${pillBadge("#e3f4dc", "#347b25", "Definition")} ${typePill("Underline")}`,
      ].join("\n"),
      // Colorless underline: standalone Underline pill
      [
        "Colorless underline.",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=4&annotation=T_UL_NONE)",
        "",
        typePill("Underline"),
        "",
        "Underline comment.",
      ].join("\n"),
      // Colored note: category + Note
      [
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=5&annotation=T_NOTE_COL)",
        "",
        `${pillBadge("#e0f2fc", "#176b9a", "Example")} ${typePill("Note")}`,
        "",
        "Colored note.",
      ].join("\n"),
      // Colorless note: standalone Note pill
      [
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=6&annotation=T_NOTE_NONE)",
        "",
        typePill("Note"),
        "",
        "Colorless note.",
      ].join("\n"),
      // Colored image: category + Image
      [
        "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:T_IMG_COL}})",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=7&annotation=T_IMG_COL)",
        "",
        `${pillBadge("#ffe5e5", "#b52e2e", "Question / Problem")} ${typePill("Image")}`,
        "",
        "Colored image.",
      ].join("\n"),
      // Colorless image: standalone Image pill
      [
        "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:T_IMG_NONE}})",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=8&annotation=T_IMG_NONE)",
        "",
        typePill("Image"),
        "",
        "Colorless image.",
      ].join("\n"),
      // Colored ink: category + Ink
      [
        "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:T_INK_COL}})",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=9&annotation=T_INK_COL)",
        "",
        `${pillBadge("#fff4bf", "#8a6500", "Important Concept")} ${typePill("Ink")}`,
        "",
        "Colored ink.",
      ].join("\n"),
      // Colorless ink: standalone Ink pill
      [
        "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:T_INK_NONE}})",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=10&annotation=T_INK_NONE)",
        "",
        typePill("Ink"),
        "",
        "Colorless ink.",
      ].join("\n"),
      // Empty type colorless: no metadata line
      [
        "Empty type colorless.",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=11&annotation=T_EMPTY_TYPE)",
        "",
        "No badge expected.",
      ].join("\n"),
      // Unrecognized type colored: category badge only
      [
        "Unrecognized type colored.",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=12&annotation=T_UNKNOWN_TYPE)",
        "",
        pillBadge("#e3f4dc", "#347b25", "Definition"),
        "",
        "Only category badge expected.",
      ].join("\n"),
      // Unrecognized type colorless: no metadata line
      [
        "Unrecognized type colorless.",
        "",
        "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTTYPE1?page=13&annotation=T_UNKNOWN_NONE)",
        "",
        "No badge expected.",
      ].join("\n"),
    ];

    for (const block of expectedBlocks) {
      assert(
        output.includes(block),
        `Missing expected annotation type block in ${mode}:\n${block}\n\nActual:\n${output}`,
      );
    }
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
            tags: ["joplin:plain", "safe-tag"],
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
          // Invalid CSS color security payloads (must omit category badge completely)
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
      "#ffd400": "Custom Yellow",
      "#a28ae5": "Purple Concept",
      "#5fb236":
        "<script>alert(1)</script> & \"Quoted\" 'Single'\nLine2\r\nLine3",
      "#2ea8e5": '" onclick="alert(1)" > <img src=x>',
      "not-a-color": "ShouldNeverRender",
      "#12345": "Bad5Hex",
    },
  };

  const docS1 = formatDocumentNote(seam1Item, securitySettings);
  const annsS1 = formatAnnotationsNote(seam1Item, securitySettings);

  for (const [mode, output] of [
    ["document", docS1],
    ["annotations", annsS1],
  ] as const) {
    // Verify deterministic dynamic hex pairs & exact opaque reference lookup
    for (const expected of [
      pillBadge("#f1f4f7", "#4d545c", "#abc"),
      pillBadge("#f3f6f8", "#51585f", "#abcd"),
      pillBadge("#f0ecfb", "#493e67", "Purple Concept"),
      pillBadge("#ffebeb", "#733939", "#ff000080"),
      pillBadge("#ffffff", "#737373", "#00000000"),
      pillBadge("#ffffff", "#737373", "#ffffff"),
      pillBadge("#d6d6d6", "#000000", "#000000"),
      pillBadge("#fffbeb", "#736939", "#ffd40080"),
      pillBadge("#fff4bf", "#8a6500", "#ffd400ff"),
    ]) {
      assert(
        output.includes(expected),
        `Missing expected deterministic badge '${expected}' in ${mode}:\n${output}`,
      );
    }

    // Verify every single emitted pill badge in the document satisfies WCAG AA (>= 4.5:1)
    const badgeStyleRe =
      /<span style="display:inline-block;background-color:(#[0-9a-f]{6});color:(#[0-9a-f]{6});border-radius:20px;padding:3px 10px;font-size:0\.85em;font-weight:600;">([^<]*)<\/span>/g;
    const matches = [...output.matchAll(badgeStyleRe)];
    assert(
      matches.length === 12,
      `Expected 12 pill badges (11 category + 1 Underline) in ${mode}, got ${matches.length}:\n${output}`,
    );
    for (const [, bg, fg, inner] of matches) {
      const ratio = testContrastRatio(bg, fg);
      assert(
        ratio >= 4.5,
        `WCAG contrast ratio ${ratio.toFixed(2)} < 4.5 for (${bg}, ${fg}) '${inner}' in ${mode}`,
      );
    }

    // Verify HTML escaping & collapsed newlines
    assert(
      output.includes(
        pillBadge(
          "#e3f4dc",
          "#347b25",
          "&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Quoted&quot; &#39;Single&#39; Line2 Line3",
        ),
      ) &&
        output.includes(
          pillBadge(
            "#e0f2fc",
            "#176b9a",
            "&quot; onclick=&quot;alert(1)&quot; &gt; &lt;img src=x&gt;",
          ),
        ) &&
        !output.includes("<script>") &&
        !output.includes("<img src=x>") &&
        !output.includes('onclick="alert(1)"'),
      `HTML escaping or newline collapsing failed in ${mode}:\n${output}`,
    );

    // Verify invalid CSS colors never enter style="..." and omit category badges cleanly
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
        `Invalid CSS color or unrendered label '${forbidden}' leaked into ${mode}:\n${output}`,
      );
    }

    // Verify spacing around omitted invalid-color highlight & invalid-color underline keeping Underline pill
    assert(
      output.includes(
        [
          "Invalid named word.",
          "",
          "[Open annotation in Zotero](zotero://open-pdf/library/items/ATT_S1?page=5&annotation=INV_WORD)",
          "",
          "After invalid word.",
        ].join("\n"),
      ) &&
        output.includes(
          [
            "CSS injection payload on underline.",
            "",
            "[Open annotation in Zotero](zotero://open-pdf/library/items/ATT_S1?page=5&annotation=INV_CSS_INJECT)",
            "",
            typePill("Underline"),
            "",
            "Keeps Underline pill only.",
          ].join("\n"),
        ) &&
        output.includes("XSS label check.\n\n[Open annotation in Zotero]") &&
        output.includes("Tags: `safe-tag`") &&
        !output.includes("joplin:plain"),
      `Invalid-color spacing or plain-format/tag preservation failed in ${mode}:\n${output}`,
    );
  }
}

// 9. Focused WCAG AA (>= 4.5:1) domain regression:
//    - Exhaustive over all 4,096 3-digit hex colors (#000-#fff)
//    - Boundary sweep across 4-, 6-, and 8-digit extremal RGB corners ({0,255}^3 x alpha)
//      and reference-adjacent alpha values (0xfe vs 0xff), verifying every emitted badge
//      achieves contrast >= 4.5:1 through the public Seam 1 formatter API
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

  const domainItem: ItemData = {
    key: "ITEM_WCAG_DOMAIN",
    version: 1,
    itemType: "journalArticle",
    libraryID: 1,
    libraryType: "user",
    title: "WCAG Domain Verification",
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
    itemURI: "zotero://select/library/items/ITEM_WCAG_DOMAIN",
    notes: [],
    attachments: [
      {
        key: "ATT_WCAG",
        title: "wcag.pdf",
        contentType: "application/pdf",
        filename: "wcag.pdf",
        uri: "zotero://open-pdf/library/items/ATT_WCAG",
        annotations: domainColors.map((color, idx) => ({
          key: `W_${idx}`,
          type: "highlight",
          text: "",
          comment: "",
          color,
          pageLabel: "1",
          pageIndex: 0,
          sortIndex: `00000|${String(idx).padStart(6, "0")}|00001`,
          tags: [],
        })),
      },
    ],
  };

  const domainDoc = formatDocumentNote(domainItem, {
    ...baseSettings,
    colorLabels: undefined,
  });
  const badgeStyleRe =
    /<span style="display:inline-block;background-color:(#[0-9a-f]{6});color:(#[0-9a-f]{6});border-radius:20px;padding:3px 10px;font-size:0\.85em;font-weight:600;">[^<]*<\/span>/g;
  const domainMatches = [...domainDoc.matchAll(badgeStyleRe)];
  assert(
    domainMatches.length === domainColors.length,
    `Expected ${domainColors.length} badges in WCAG domain sweep, got ${domainMatches.length}`,
  );
  for (const [, bg, fg] of domainMatches) {
    const ratio = testContrastRatio(bg, fg);
    assert(
      ratio >= 4.5,
      `WCAG domain contrast failure: (${bg}, ${fg}) ratio=${ratio.toFixed(4)} < 4.5`,
    );
  }
}

console.log("markdown export test: OK");
