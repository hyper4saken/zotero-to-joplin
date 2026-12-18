import {
  formatAnnotationsNote,
  formatDocumentNote,
  formatLiteratureNote,
  formatNotesNote,
} from "../src/modules/formatter";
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
          chapter: "2.1 Data Collection",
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

const literature = formatLiteratureNote(data, settings, {
  notesNoteId: "notesnoteid",
  annotationsNoteId: "annotationsnoteid",
});
const notes = formatNotesNote(data);
const annotations = formatAnnotationsNote(data, settings);
const preview = formatDocumentNote(data, settings);

console.log("===== literature =====");
console.log(literature);
console.log("===== notes =====");
console.log(notes);
console.log("===== annotations =====");
console.log(annotations);

const checks: Array<[string, boolean]> = [
  ["literature kind", literature.includes("kind=literature")],
  [
    "literature item link",
    literature.includes("zotero://select/library/items/ITEMKEY1"),
  ],
  ["literature notes link", literature.includes(":/notesnoteid")],
  ["literature annotations link", literature.includes(":/annotationsnoteid")],
  ["literature no annotation content", !literature.includes("annotation=ANN")],
  ["notes kind", notes.includes("kind=notes")],
  ["notes content", notes.includes("Use **managed regions**.")],
  ["note h1 nested under note title", notes.includes("#### Reading idea")],
  ["note h2 nested under h1", notes.includes("##### Idea")],
  ["note h3 nested under h2", notes.includes("###### Detail")],
  ["note code fence untouched", notes.includes("```js\n# not a heading\n```")],
  ["note h2-only starts at h4", notes.includes("#### Only section")],
  ["note h2-only not h5", !notes.includes("##### Only section")],
  ["document note h1 nested", preview.includes("#### Reading idea")],
  ["document note h1 not sibling", !preview.includes("\n### Reading idea")],
  [
    "note heading link",
    notes.includes(
      "### [My reading note](zotero://select/library/items/NOTEKEY1)",
    ),
  ],
  ["no redundant note link", !notes.includes("Open this note in Zotero")],
  ["notes no annotation", !notes.includes("annotation=ANN")],
  ["annotations kind", annotations.includes("kind=annotations")],
  ["toc present", annotations.includes("### Table of Contents")],
  [
    "toc chapter link",
    annotations.includes("- [2.1 Data Collection](#21-data-collection)"),
  ],
  ["annotation link", annotations.includes("annotation=ANN00001")],
  ["annotation page", annotations.includes("###### Page 5")],
  [
    "attachment heading link",
    annotations.includes(
      "### [paper.pdf](zotero://open-pdf/library/items/ATTACH01)",
    ),
  ],
  ["chapter heading emitted", annotations.includes("#### 2.1 Data Collection")],
  [
    "annotation deep link",
    annotations.includes(
      "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTACH01?page=5&annotation=ANN00001)",
    ),
  ],
  [
    "annotation image deep link",
    annotations.includes(
      "[Open annotation in Zotero](zotero://open-pdf/library/items/ATTACH01?page=7&annotation=ANN00002)",
    ),
  ],
  ["page group p5 (h6 under chapter)", annotations.includes("###### Page 5")],
  ["page group p7 (h4 without chapter)", annotations.includes("#### Page 7")],
  [
    "no old bold chapter link headings",
    !annotations.includes("**[2.1 Data Collection]"),
  ],
  ["no redundant PDF link", !annotations.includes("[Open PDF]")],
  [
    "no redundant annotation link",
    !annotations.includes("[Jump to annotation]"),
  ],
  [
    "annotation image placeholder",
    annotations.includes(
      "![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:ANN00002}})",
    ),
  ],
  ["annotations no note content", !annotations.includes("managed regions")],
  [
    "preview has everything",
    preview.includes("managed regions") &&
      preview.includes("annotation=ANN00001"),
  ],
  [
    "no study notes inside formatter",
    !preview.includes("## My Study Notes") &&
      !annotations.includes("## My Study Notes"),
  ],
  ["managed end", preview.includes("<!-- zotero-joplin:end -->")],
  ["english notes heading", preview.includes("## Zotero Notes")],
  ["english annotations heading", preview.includes("## PDF Annotations")],
  ["english abstract", preview.includes("## Abstract")],
  ["english metadata label", preview.includes("**Authors**")],
  [
    "semantic category pill badges",
    preview.includes(
      '<span style="display:inline-block;background-color:#fff4bf;color:#8a6500;border-radius:20px;padding:3px 10px;font-size:0.85em;font-weight:600;">Important Concept</span>',
    ) &&
      preview.includes(
        '<span style="display:inline-block;background-color:#e0f2fc;color:#176b9a;border-radius:20px;padding:3px 10px;font-size:0.85em;font-weight:600;">Example</span> <span style="display:inline-block;background-color:#f1f3f5;color:#495057;border-radius:20px;padding:3px 10px;font-size:0.85em;font-weight:600;">Image</span>',
      ) &&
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
