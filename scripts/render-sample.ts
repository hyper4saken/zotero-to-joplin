import { formatDocumentNote } from "../src/modules/formatter";
import { ItemData, PluginSettings } from "../src/modules/types";

const settings: PluginSettings = {
  joplinBaseUrl: "http://127.0.0.1:41184",
  joplinToken: "test-token",
  notebookName: "Zotero",
  exportLocationMode: "default",
  defaultLocationSource: "fixed",
  includeImages: true,
  includeAbstract: true,
  includeTags: true,
};

const data: ItemData = {
  key: "ITEMKEY1",
  version: 42,
  itemType: "journalArticle",
  libraryID: 1,
  libraryType: "user",
  title: "A Sample Paper: Testing [brackets]",
  creators: [
    {
      firstName: "Ada",
      lastName: "Lovelace",
      name: "Ada Lovelace",
      role: "author",
    },
    {
      firstName: "Alan",
      lastName: "Turing",
      name: "Alan Turing",
      role: "author",
    },
  ],
  date: "2026-05-01",
  year: "2026",
  publicationTitle: "Journal of Tests",
  journalAbbreviation: "J. Tests",
  DOI: "10.1234/example",
  url: "https://example.com/paper",
  abstractNote: "This is the abstract.",
  tags: ["important", "to-read"],
  collections: ["Research / Papers"],
  citekey: "lovelace2026sample",
  notes: [
    {
      key: "NOTEKEY1",
      title: "My reading note",
      html: "<h2>Idea</h2><p>Use <strong>managed regions</strong>.</p>",
      markdown:
        "# Reading idea\n\n## Idea\n\nUse **managed regions**.\n\n### Detail\n\n```js\n# not a heading\n```\n\n- first\n- second",
      uri: "zotero://select/library/items/NOTEKEY1",
    },
    {
      key: "NOTEKEY2",
      title: "Short note",
      html: "<h2>Only section</h2><p>Second note.</p>",
      markdown: "## Only section\n\nSecond note.",
      uri: "zotero://select/library/items/NOTEKEY2",
    },
  ],
  attachments: [
    {
      key: "ATTACH01",
      title: "paper.pdf",
      contentType: "application/pdf",
      filename: "paper.pdf",
      uri: "zotero://open-pdf/library/items/ATTACH01",
      annotations: [
        {
          key: "ANN00001",
          type: "highlight",
          text: "Key sentence about [important] things.",
          comment: "This supports my argument.",
          color: "#ffd400",
          pageLabel: "5",
          pageIndex: 4,
          outline: { chapter: "2.1 Data Collection" },
          sortIndex: "00004|002694|00195",
          tags: ["method"],
        },
        {
          key: "ANN00002",
          type: "image",
          text: "",
          comment: "Architecture diagram",
          color: "#2ea8e5",
          pageLabel: "7",
          pageIndex: 6,
          sortIndex: "00006|001000|00010",
          tags: [],
          imageDataUri: "data:image/png;base64,AAAA",
        },
      ],
    },
  ],
  itemURI: "zotero://select/library/items/ITEMKEY1",
};

const preview = formatDocumentNote(data, settings);

console.log("===== document =====");
console.log(preview);

const checks: Array<[string, boolean]> = [
  ["document kind", preview.includes("kind=document")],
  [
    "document item link",
    preview.includes("zotero://select/library/items/ITEMKEY1"),
  ],
  ["notes content", preview.includes("Use **managed regions**.")],
  ["note h1 nested under note title", preview.includes("#### Reading idea")],
  ["note h2 nested under h1", preview.includes("##### Idea")],
  ["note h3 nested under h2", preview.includes("###### Detail")],
  [
    "note code fence untouched",
    preview.includes("```js\n# not a heading\n```"),
  ],
  ["note h2-only starts at h4", preview.includes("#### Only section")],
  ["note h2-only not h5", !preview.includes("##### Only section")],
  ["document note h1 not sibling", !preview.includes("\n### Reading idea")],
  [
    "note heading link",
    preview.includes(
      "### [My reading note](zotero://select/library/items/NOTEKEY1)",
    ),
  ],
  ["no redundant note link", !preview.includes("Open this note in Zotero")],
  ["toc present", preview.includes("### Table of Contents")],
  [
    "toc chapter link",
    preview.includes("- [2.1 Data Collection](#21-data-collection)") &&
      preview.includes(
        "- [Unassigned / Front Matter](#unassigned-front-matter)",
      ),
  ],
  ["annotation link", preview.includes("annotation=ANN00001")],
  [
    "chapter subtitle",
    preview.includes("<small>Page 5 · 1 annotation</small>"),
  ],
  [
    "attachment heading link",
    preview.includes(
      "### [paper.pdf](zotero://open-pdf/library/items/ATTACH01)",
    ),
  ],
  ["chapter heading emitted", preview.includes("#### 2.1 Data Collection")],
  [
    "unassigned section emitted",
    preview.includes("#### Unassigned / Front Matter") &&
      preview.includes(
        "<small>Annotations not associated with a PDF outline section</small>",
      ),
  ],
  [
    "annotation deep link",
    preview.includes(
      "<small>📄 p. 5 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTACH01?page=5&annotation=ANN00001)</small>",
    ),
  ],
  [
    "annotation image deep link",
    preview.includes(
      "<small>📄 p. 7 · Image · [↗ Open in Zotero](zotero://open-pdf/library/items/ATTACH01?page=7&annotation=ANN00002)</small>",
    ),
  ],
  [
    "numbered inline annotation",
    preview.includes("**01.** Key sentence about [important] things."),
  ],
  [
    "no old bold chapter link headings",
    !preview.includes("**[2.1 Data Collection]"),
  ],
  ["no redundant PDF link", !preview.includes("[Open PDF]")],
  ["no redundant annotation link", !preview.includes("[Jump to annotation]")],
  [
    "annotation image placeholder",
    preview.includes(
      "**01.**\n\n![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:ANN00002}})",
    ),
  ],
  [
    "preview has everything",
    preview.includes("managed regions") &&
      preview.includes("annotation=ANN00001"),
  ],
  ["no study notes inside formatter", !preview.includes("## My Study Notes")],
  [
    "footer present",
    preview.includes(
      "<small>Generated from Zotero · Exported to Joplin</small>",
    ),
  ],
  ["managed end", preview.includes("<!-- zotero-joplin:end -->")],
  ["english notes heading", preview.includes("## Zotero Notes")],
  ["english annotations heading", preview.includes("## PDF Annotations")],
  ["english abstract", preview.includes("## Abstract")],
  ["english metadata label", preview.includes("**Authors**")],
  [
    "semantic category headings",
    preview.includes(
      '<h5 style="color:#8a6500;">🟡 ✦ Important Concepts · 1</h5>',
    ) &&
      preview.includes('<h5 style="color:#176b9a;">🔵 ⚗ Examples · 1</h5>') &&
      !preview.includes("Category:") &&
      !preview.includes("Type: highlight | Color:") &&
      !preview.includes("Type: image | Color:"),
  ],
  ["english open link", preview.includes("[Open in Zotero]")],
  ["english tags", preview.includes("Tags: `method`")],
];
for (const [name, ok] of checks) {
  console.log(`${ok ? "OK" : "FAIL"}: ${name}`);
}
if (checks.some(([, ok]) => !ok)) process.exitCode = 1;
