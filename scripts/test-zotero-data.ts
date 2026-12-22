import * as zoteroData from "../src/modules/zoteroData";
import {
  collectItemData,
  collectSelectedItems,
  collectStandaloneNoteData,
} from "../src/modules/zoteroData";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function assertDeepEqual(
  actual: unknown,
  expected: unknown,
  msg: string,
): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error(`${msg}: expected ${b}, got ${a}`);
  }
}

interface MockItemConfig {
  id: number;
  key: string;
  libraryID?: number;
  version?: number;
  kind: "regular" | "attachment" | "annotation" | "note";
  parentItemID?: number;
  itemType?: string;
  title?: string;
  extra?: string;
  date?: string;
  noteHtml?: string;
  tags?: string[];
  collections?: number[];
  attachments?: number[];
  notes?: number[];
  creators?: Array<{
    firstName?: string;
    lastName?: string;
    creatorTypeID?: number;
    fieldMode?: number;
  }>;
  contentType?: string;
  filename?: string;
  isFileAttachment?: boolean;
}

function makeMockItem(cfg: MockItemConfig): Zotero.Item {
  const item: Record<string, unknown> = {
    id: cfg.id,
    key: cfg.key,
    libraryID: cfg.libraryID ?? 1,
    version: cfg.version ?? 1,
    itemType: cfg.itemType ?? (cfg.kind === "note" ? "note" : "journalArticle"),
    parentItemID: cfg.parentItemID,
    attachmentContentType: cfg.contentType ?? "",
    attachmentFilename: cfg.filename ?? "",
    isRegularItem: () => cfg.kind === "regular",
    isAttachment: () => cfg.kind === "attachment",
    isAnnotation: () => cfg.kind === "annotation",
    isNote: () => cfg.kind === "note",
    isFileAttachment: () => Boolean(cfg.isFileAttachment),
    getDisplayTitle: () => cfg.title ?? "",
    getField: (field: string) => {
      if (field === "title") return cfg.title ?? "";
      if (field === "extra") return cfg.extra ?? "";
      if (field === "date") return cfg.date ?? "";
      return "";
    },
    getCreators: () => cfg.creators ?? [],
    getTags: () => (cfg.tags ?? []).map((tag) => ({ tag })),
    getCollections: () => cfg.collections ?? [],
    getAttachments: () => cfg.attachments ?? [],
    getNotes: () => cfg.notes ?? [],
    getAnnotations: () => [],
    getNote: () => cfg.noteHtml ?? "",
  };
  return item as unknown as Zotero.Item;
}

const prevZotero = (globalThis as any).Zotero;

try {
  const itemsById = new Map<number, Zotero.Item>();
  const librariesById = new Map<number, any>([
    [1, { libraryType: "user" }],
    [7, { libraryType: "group", groupID: 4242 }],
  ]);
  const collectionsById = new Map<number, any>([
    [10, { name: "Reading List" }],
    [11, { name: "Group Lab" }],
  ]);

  let translatorMode: "ok" | "refuse" | "throw" | "absent" = "ok";
  let domAvailable = true;
  let bbtMode: "none" | "getCiteKey" | "get" | "throw" = "none";

  (globalThis as any).Zotero = {
    Items: {
      get: (id: number) => itemsById.get(id) ?? null,
    },
    Libraries: {
      get: (id: number) => librariesById.get(id) ?? null,
    },
    Collections: {
      get: (id: number) => collectionsById.get(id) ?? null,
    },
    CreatorTypes: {
      getName: (id: number) => (id === 2 ? "editor" : "author"),
    },
    Translators: {
      get TRANSLATOR_ID_NOTE_MARKDOWN() {
        return translatorMode === "absent"
          ? undefined
          : "note-markdown-translator";
      },
      init: async () => {},
      get: (id: string) => (translatorMode === "absent" ? null : { id }),
      getCodeForTranslator: async () => {},
    },
    QuickCopy: {
      getContentFromItems: (
        items: any[],
        _options: any,
        cb: (obj: any) => void,
      ) => {
        if (translatorMode === "throw") {
          throw new Error("QuickCopy crashed");
        }
        if (translatorMode === "refuse") {
          return false;
        }
        const html = String(items[0]?.getNote?.() || "");
        cb({ string: `MD:${html.replace(/<[^>]+>/g, "").trim()}` });
        return true;
      },
    },
    getMainWindow: () => {
      if (!domAvailable) throw new Error("No window");
      return {
        document: {
          implementation: {
            createHTMLDocument: () => {
              let inner = "";
              return {
                body: {
                  set innerHTML(val: string) {
                    inner = val;
                  },
                  get textContent() {
                    return inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
                  },
                },
              };
            },
          },
        },
      };
    },
    get BetterBibTeX() {
      if (bbtMode === "get") {
        return {
          keyManager: {
            get: (id: number) => ({ citekey: `bbt_id_${id}` }),
          },
        };
      }
      return {
        keyManager: {
          getCiteKey: (item: any) => {
            if (bbtMode === "throw") throw new Error("BBT error");
            if (bbtMode === "getCiteKey") return `bbt_${item.key}`;
            return undefined;
          },
        },
      };
    },
    debug: () => {},
  };

  // 1. Public interface exposes strictly the 3 collection functions
  assertDeepEqual(
    Object.keys(zoteroData).sort(),
    ["collectItemData", "collectSelectedItems", "collectStandaloneNoteData"],
    "zoteroData must export only its three collection functions",
  );

  // 2. collectSelectedItems deduplication across regular items, attachments,
  //    annotations, child notes, orphan attachments, and standalone notes
  {
    const regular = makeMockItem({
      id: 1,
      key: "REG1",
      kind: "regular",
      title: "Primary Paper",
    });
    const childAtt = makeMockItem({
      id: 2,
      key: "ATT1",
      kind: "attachment",
      parentItemID: 1,
    });
    const childAnn = makeMockItem({
      id: 3,
      key: "ANN1",
      kind: "annotation",
      parentItemID: 2,
    });
    const childNote = makeMockItem({
      id: 4,
      key: "CNOTE1",
      kind: "note",
      parentItemID: 1,
    });
    const orphanAtt = makeMockItem({
      id: 5,
      key: "ORPHAN_ATT",
      kind: "attachment",
    });
    const orphanAnn = makeMockItem({
      id: 6,
      key: "ORPHAN_ANN",
      kind: "annotation",
      parentItemID: 5,
    });
    const standaloneA = makeMockItem({
      id: 7,
      key: "STD1",
      kind: "note",
      title: "Standalone Note 1",
    });
    const standaloneB = makeMockItem({
      id: 8,
      key: "STD2",
      kind: "note",
      title: "Standalone Note 2",
    });

    itemsById.set(1, regular);
    itemsById.set(2, childAtt);
    itemsById.set(3, childAnn);
    itemsById.set(4, childNote);
    itemsById.set(5, orphanAtt);
    itemsById.set(6, orphanAnn);
    itemsById.set(7, standaloneA);
    itemsById.set(8, standaloneB);

    const selected = collectSelectedItems([
      regular,
      childAtt,
      childAnn,
      childNote,
      orphanAtt,
      orphanAnn,
      standaloneA,
      standaloneA,
      standaloneB,
    ]);
    assertDeepEqual(
      selected.regularItems.map((item) => item.key),
      ["REG1"],
      "Overlapping regular/attachment/annotation/child-note selections should dedupe to one regular item",
    );
    assertDeepEqual(
      selected.standaloneNotes.map((note) => note.key),
      ["STD1", "STD2"],
      "Standalone notes should be deduplicated and separated from regular items",
    );
  }

  // 3. noteToMarkdown translator, DOM fallback, and raw HTML fallback via collectStandaloneNoteData
  {
    const standalone = makeMockItem({
      id: 20,
      key: "NOTE_STD",
      libraryID: 1,
      version: 3,
      kind: "note",
      title: "Standalone Reading Memo",
      noteHtml: "<p>Hello <b>world</b></p>",
      tags: ["study"],
      collections: [10],
    });

    translatorMode = "ok";
    const fromTranslator = await collectStandaloneNoteData(standalone);
    assert(
      fromTranslator.itemType === "note" &&
        fromTranslator.title === "Standalone Reading Memo" &&
        fromTranslator.itemURI === "zotero://select/library/items/NOTE_STD" &&
        fromTranslator.tags[0] === "study" &&
        fromTranslator.collections[0] === "Reading List" &&
        fromTranslator.notes.length === 1 &&
        fromTranslator.notes[0].markdown === "MD:Hello world" &&
        fromTranslator.notes[0].uri ===
          "zotero://select/library/items/NOTE_STD",
      `Standalone note translator mismatch: ${JSON.stringify(fromTranslator)}`,
    );

    translatorMode = "absent";
    domAvailable = true;
    const fromMissingTranslator = await collectStandaloneNoteData(standalone);
    assert(
      fromMissingTranslator.notes[0].markdown === "Hello world",
      `Expected DOM fallback when translator is absent, got ${fromMissingTranslator.notes[0].markdown}`,
    );

    translatorMode = "refuse";
    domAvailable = true;
    const fromDom = await collectStandaloneNoteData(standalone);
    assert(
      fromDom.notes[0].markdown === "Hello world",
      `Expected DOM fallback when QuickCopy refuses, got ${fromDom.notes[0].markdown}`,
    );

    translatorMode = "throw";
    domAvailable = false;
    const fromHtml = await collectStandaloneNoteData(standalone);
    assert(
      fromHtml.notes[0].markdown === "<p>Hello <b>world</b></p>",
      `Expected raw HTML fallback when translator and DOM fail, got ${fromHtml.notes[0].markdown}`,
    );

    const untitledNote = makeMockItem({
      id: 21,
      key: "NOTE_EMPTY",
      kind: "note",
      title: "",
      noteHtml: "",
    });
    const fallbackUntitled = await collectStandaloneNoteData(untitledNote);
    assert(
      fallbackUntitled.title === "Zotero Note" &&
        fallbackUntitled.notes[0].markdown === "",
      "Empty standalone note should use fallback title and empty markdown",
    );
  }

  // 4. Citekey precedence (Extra > BetterBibTeX getCiteKey > get > "") & attachment/item/group URIs
  {
    translatorMode = "ok";
    domAvailable = true;

    const groupAtt = makeMockItem({
      id: 31,
      key: "G_ATT",
      libraryID: 7,
      kind: "attachment",
      parentItemID: 30,
      isFileAttachment: true,
      contentType: "application/pdf",
      filename: "lab-paper.pdf",
      notes: [33],
    });
    const groupChildNote = makeMockItem({
      id: 32,
      key: "G_NOTE1",
      libraryID: 7,
      kind: "note",
      parentItemID: 30,
      title: "Direct Child Note",
      noteHtml: "<p>Direct</p>",
    });
    const groupAttNote = makeMockItem({
      id: 33,
      key: "G_NOTE2",
      libraryID: 7,
      kind: "note",
      parentItemID: 31,
      title: "Attachment Note",
      noteHtml: "<p>On PDF</p>",
    });
    const groupItem = makeMockItem({
      id: 30,
      key: "G_ITEM",
      libraryID: 7,
      version: 9,
      kind: "regular",
      title: "Group Study",
      date: "2024-05-11",
      extra: "Some line\nCitation Key: extraKey2024\n",
      collections: [11],
      attachments: [31],
      notes: [32],
      creators: [
        { firstName: "Grace", lastName: "Hopper", creatorTypeID: 1 },
        { lastName: "ACM", fieldMode: 1, creatorTypeID: 2 },
      ],
    });

    itemsById.set(30, groupItem);
    itemsById.set(31, groupAtt);
    itemsById.set(32, groupChildNote);
    itemsById.set(33, groupAttNote);

    bbtMode = "getCiteKey";
    const withExtra = await collectItemData(groupItem);
    assert(
      withExtra.citekey === "extraKey2024" &&
        withExtra.year === "2024" &&
        withExtra.libraryType === "group" &&
        withExtra.groupID === 4242 &&
        withExtra.itemURI === "zotero://select/groups/4242/items/G_ITEM" &&
        withExtra.attachments[0].uri ===
          "zotero://open-pdf/groups/4242/items/G_ATT" &&
        withExtra.notes.length === 2 &&
        withExtra.notes[0].uri ===
          "zotero://select/groups/4242/items/G_NOTE1" &&
        withExtra.notes[1].uri ===
          "zotero://select/groups/4242/items/G_NOTE2" &&
        withExtra.creators[0].name === "Grace Hopper" &&
        withExtra.creators[1].name === "ACM" &&
        withExtra.creators[1].role === "editor",
      `Group item / Extra citekey mismatch: ${JSON.stringify(withExtra)}`,
    );

    const noExtraItem = makeMockItem({
      id: 34,
      key: "G_NO_EXTRA",
      libraryID: 7,
      kind: "regular",
      title: "BBT Fallback Item",
    });
    bbtMode = "getCiteKey";
    assert(
      (await collectItemData(noExtraItem)).citekey === "bbt_G_NO_EXTRA",
      "Should fall back to BetterBibTeX keyManager.getCiteKey when Extra has no Citation Key",
    );

    bbtMode = "get";
    assert(
      (await collectItemData(noExtraItem)).citekey === "bbt_id_34",
      "Should fall back to BetterBibTeX keyManager.get(id) when getCiteKey is unavailable",
    );

    bbtMode = "throw";
    assert(
      (await collectItemData(noExtraItem)).citekey === "",
      "Should return empty citekey when BetterBibTeX throws",
    );
  }
} finally {
  (globalThis as any).Zotero = prevZotero;
}

console.log("zotero data test: OK");
