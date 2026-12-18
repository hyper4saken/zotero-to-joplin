import http from "node:http";
import type { AddressInfo } from "node:net";
import { config } from "../package.json";
import { makeUserData } from "../src/modules/noteIdentity";
import {
  deterministicNoteId,
  syncZoteroItemsAsDocument,
} from "../src/modules/sync";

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

interface StoredNote {
  id: string;
  title: string;
  body: string;
  parent_id: string;
  user_data: string;
  is_conflict: number;
  deleted_time: number;
  created_time: number;
}

const storedNotes = new Map<string, StoredNote>();
const storedTags = new Map<string, { id: string; title: string }>();
const noteTagMap = new Map<string, Set<string>>();
let resourceCounter = 0;
let resourceUploadCount = 0;
let tagCounter = 0;
let createdTimeCounter = 1000;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  let body: any = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = null;
  }

  const send = (status: number, data?: any, text?: string) => {
    res.statusCode = status;
    if (text !== undefined) {
      res.setHeader("Content-Type", "text/plain");
      res.end(text);
    } else {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(data));
    }
  };

  if (url.pathname === "/ping") {
    return send(200, undefined, "JoplinClipperServer");
  }

  if (url.pathname === "/notes" && req.method === "GET") {
    const items = [...storedNotes.values()].map((note) => ({
      id: note.id,
      user_data: note.user_data,
      is_conflict: note.is_conflict,
      deleted_time: note.deleted_time,
      created_time: note.created_time,
      parent_id: note.parent_id,
      title: note.title,
    }));
    return send(200, { items, has_more: false });
  }

  if (url.pathname === "/notes" && req.method === "POST") {
    // Emulate Joplin Clipper ignoring user_data on POST until follow-up PUT.
    const created: StoredNote = {
      id: String(body.id),
      title: String(body.title || ""),
      body: String(body.body || ""),
      parent_id: String(body.parent_id || ""),
      user_data: "",
      is_conflict: 0,
      deleted_time: 0,
      created_time: createdTimeCounter++,
    };
    storedNotes.set(created.id, created);
    return send(200, created);
  }

  if (/^\/notes\/[^/]+\/tags$/.test(url.pathname) && req.method === "GET") {
    const noteId = url.pathname.split("/")[2];
    const tagIds = noteTagMap.get(noteId) ?? new Set<string>();
    const items = [...tagIds]
      .map((tagId) => storedTags.get(tagId))
      .filter(Boolean);
    return send(200, { items, has_more: false });
  }

  if (url.pathname.startsWith("/notes/")) {
    const id = url.pathname.split("/")[2];
    const note = storedNotes.get(id);
    if (req.method === "GET") {
      return note ? send(200, note) : send(404, { error: "not found" });
    }
    if (req.method === "PUT") {
      if (!note) return send(404, { error: "not found" });
      if (body.title !== undefined) note.title = String(body.title);
      if (body.body !== undefined) note.body = String(body.body);
      if (body.parent_id !== undefined) note.parent_id = String(body.parent_id);
      if (body.user_data !== undefined) note.user_data = String(body.user_data);
      return send(200, note);
    }
  }

  if (url.pathname === "/search" && req.method === "GET") {
    const type = url.searchParams.get("type");
    const query = url.searchParams.get("query") || "";
    const items =
      type === "tag"
        ? [...storedTags.values()].filter((tag) => tag.title === query)
        : [];
    return send(200, { items, has_more: false });
  }

  if (url.pathname === "/tags" && req.method === "POST") {
    const existing = [...storedTags.values()].find(
      (tag) => tag.title === body.title,
    );
    if (existing) return send(200, existing);
    const tag = {
      id: `tag${++tagCounter}`,
      title: String(body.title || ""),
    };
    storedTags.set(tag.id, tag);
    return send(200, tag);
  }

  if (/^\/tags\/[^/]+\/notes$/.test(url.pathname) && req.method === "POST") {
    const tagId = url.pathname.split("/")[2];
    const noteId = String(body.id || "");
    const set = noteTagMap.get(noteId) ?? new Set<string>();
    set.add(tagId);
    noteTagMap.set(noteId, set);
    return send(200, {});
  }

  if (
    /^\/tags\/[^/]+\/notes\/[^/]+$/.test(url.pathname) &&
    req.method === "DELETE"
  ) {
    const parts = url.pathname.split("/");
    const tagId = parts[2];
    const noteId = parts[4];
    noteTagMap.get(noteId)?.delete(tagId);
    return send(200, {});
  }

  if (url.pathname === "/resources" && req.method === "POST") {
    const contentType = String(req.headers["content-type"] || "");
    if (!contentType.startsWith("multipart/form-data; boundary=")) {
      return send(400, { error: "expected multipart/form-data" });
    }
    resourceUploadCount++;
    const hexId = (++resourceCounter).toString(16).padStart(32, "0");
    return send(200, {
      id: hexId,
      title: "annotation.png",
      mime: "image/png",
    });
  }

  return send(404, { error: `Unhandled ${req.method} ${url.pathname}` });
});

await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as AddressInfo).port;
const baseUrl = `http://127.0.0.1:${port}`;

const prefStore = new Map<string, unknown>([
  [`${config.prefsPrefix}.joplinBaseUrl`, baseUrl],
  [`${config.prefsPrefix}.joplinToken`, "test-token"],
  [`${config.prefsPrefix}.notebookName`, "Zotero"],
  [`${config.prefsPrefix}.exportLocationMode`, "default"],
  [`${config.prefsPrefix}.defaultLocationSource`, "fixed"],
  [`${config.prefsPrefix}.includeImages`, true],
  [`${config.prefsPrefix}.includeAbstract`, true],
  [`${config.prefsPrefix}.includeTags`, true],
  [`${config.prefsPrefix}.includeStudyNotes`, true],
  [
    `${config.prefsPrefix}.colorLabels`,
    JSON.stringify({ FFD400: "Key Concept" }),
  ],
  [`${config.prefsPrefix}.loggingEnabled`, false],
]);

let logFileContent = "";
const itemsById = new Map<number, any>();

function buildMockItem(options: {
  id: number;
  key: string;
  version: number;
  title: string;
  quoteText: string;
  includeImage?: boolean;
  tags?: string[];
}): any {
  const annIds = [
    options.id + 1,
    ...(options.includeImage ? [options.id + 2] : []),
  ];
  const quoteAnn = {
    id: options.id + 1,
    key: `ANNQ_${options.key}`,
    isAnnotation: () => true,
    annotationType: "highlight",
    annotationText: options.quoteText,
    annotationComment: "Initial note comment.",
    annotationColor: "#ffd400",
    annotationPageLabel: "1",
    annotationPosition: { pageIndex: 0 },
    annotationSortIndex: "00000|000001|00001",
    getTags: () => [],
  };
  const imgAnn = {
    id: options.id + 2,
    key: `ANNI_${options.key}`,
    isAnnotation: () => true,
    annotationType: "image",
    annotationText: "",
    annotationComment: "Diagram capture",
    annotationColor: "#2ea8e5",
    annotationPageLabel: "2",
    annotationPosition: { pageIndex: 1 },
    annotationSortIndex: "00001|000001|00001",
    getTags: () => [],
  };
  const attachment = {
    id: options.id + 10,
    key: `ATT_${options.key}`,
    libraryID: 1,
    itemType: "attachment",
    isFileAttachment: () => true,
    attachmentContentType: "application/pdf",
    attachmentFilename: "paper.pdf",
    getDisplayTitle: () => "paper.pdf",
    getAnnotations: () =>
      options.includeImage ? [quoteAnn, imgAnn] : [quoteAnn],
    getNotes: () => [],
  };
  const regularItem = {
    id: options.id,
    key: options.key,
    version: options.version,
    libraryID: 1,
    itemType: "journalArticle",
    isRegularItem: () => true,
    isNote: () => false,
    getDisplayTitle: () => options.title,
    getField: (field: string) => (field === "title" ? options.title : ""),
    getCreators: () => [{ firstName: "Ada", lastName: "Lovelace" }],
    getTags: () => (options.tags ?? []).map((tag) => ({ tag })),
    getCollections: () => [],
    getAttachments: () => [attachment.id],
    getNotes: () => [],
  };

  itemsById.set(regularItem.id, regularItem);
  itemsById.set(attachment.id, attachment);
  itemsById.set(quoteAnn.id, quoteAnn);
  if (options.includeImage) {
    itemsById.set(imgAnn.id, imgAnn);
  }
  return regularItem;
}

const PNG_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK3sAAAAASUVORK5CYII=";

const prevZotero = (globalThis as any).Zotero;

try {
  (globalThis as any).Zotero = {
    Items: { get: (id: number) => itemsById.get(id) ?? null },
    Libraries: { get: () => ({ libraryType: "user" }) },
    CreatorTypes: { getName: () => "author" },
    Collections: { get: () => null },
    Prefs: { get: (key: string) => prefStore.get(key) },
    DataDirectory: { dir: "/tmp" },
    File: {
      pathToFile: (path: string) => path,
      getContentsAsync: async () => logFileContent,
      putContentsAsync: async (_path: string, content: string) => {
        logFileContent = content;
      },
    },
    Annotations: {
      getAttachmentImageData: async () => PNG_DATA_URI,
      toJSON: async (ann: any) => ({
        type: ann.annotationType,
        text: ann.annotationText,
        comment: ann.annotationComment,
        color: ann.annotationColor,
        pageLabel: ann.annotationPageLabel,
        sortIndex: ann.annotationSortIndex,
        position: ann.annotationPosition,
        ...(ann.image
          ? { image: ann.image }
          : ann.annotationType === "image"
            ? { image: PNG_DATA_URI }
            : {}),
      }),
    },
    HTTP: {
      request: async (method: string, reqUrl: string, options: any) => {
        const response = await fetch(reqUrl, {
          method,
          headers: options?.headers,
          body: options?.body,
        });
        const text = await response.text();
        let data: any;
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
        return { status: response.status, response: data, responseText: text };
      },
    },
    debug: () => {},
  };

  // 1. Brand-new note creation with includeStudyNotes: true + image upload + colorLabels
  const item1 = buildMockItem({
    id: 100,
    key: "ITEM_STUDY_ON",
    version: 1,
    title: "Study Notes Enabled Paper",
    quoteText: "First quoted sentence.",
    includeImage: true,
    tags: ["alpha"],
  });
  const s1 = await syncZoteroItemsAsDocument([item1], "folder-target");
  assert(
    s1.created === 1 && s1.updated === 0 && s1.skipped === 0 && s1.failed === 0,
    `Expected 1 created note for Scenario 1: ${JSON.stringify(s1)}`,
  );
  assert(
    storedNotes.size === 1 && resourceUploadCount === 1,
    `Expected 1 note and 1 image upload, got notes=${storedNotes.size} uploads=${resourceUploadCount}`,
  );
  const note1 = [...storedNotes.values()][0];
  assert(
    note1.body.endsWith(
      "<!-- zotero-joplin:end -->\n\n## My Study Notes\n\nWrite personal notes here.\n",
    ),
    `Expected Personal Notes starter section outside managed block:\n${note1.body}`,
  );
  assert(
    note1.body.includes("Type: highlight | Color: Key Concept (#ffd400)") ===
      false &&
      note1.body.includes(pillBadge("#fff4bf", "#8a6500", "Key Concept")) &&
      note1.body.includes(
        `${pillBadge("#e0f2fc", "#176b9a", "#2ea8e5")} ${typePill("Image")}`,
      ) &&
      !note1.body.includes("#ffd400") &&
      !note1.body.includes("Category:") &&
      note1.body.includes("<!-- zotero-joplin-image:ANNI_ITEM_STUDY_ON:"),
    `Expected colorLabels mapping and uploaded image marker:\n${note1.body}`,
  );

  // 2. Edit Personal Notes + prepend preamble + change Zotero quote + re-export twice
  note1.body = `Custom header before block.\n\n${note1.body.replace(
    "Write personal notes here.",
    "### Personal Reflections\n\nKept across every sync.",
  )}`;
  const item1Updated = buildMockItem({
    id: 100,
    key: "ITEM_STUDY_ON",
    version: 2,
    title: "Study Notes Enabled Paper",
    quoteText: "Updated quoted sentence v2.",
    includeImage: true,
    tags: ["beta"],
  });
  const s2 = await syncZoteroItemsAsDocument([item1Updated], "folder-target");
  const s2Repeat = await syncZoteroItemsAsDocument(
    [item1Updated],
    "folder-target",
  );
  assert(
    s2.updated === 1 && s2Repeat.updated === 1 && s2Repeat.created === 0,
    `Expected updates without re-creating note: ${JSON.stringify({ s2, s2Repeat })}`,
  );
  assert(
    resourceUploadCount === 1,
    `Unchanged image must reuse resource ID without re-uploading (count=${resourceUploadCount})`,
  );
  assert(
    note1.body.startsWith(
      "Custom header before block.\n\n<!-- zotero-joplin:begin",
    ) &&
      note1.body.includes("Updated quoted sentence v2.") &&
      !note1.body.includes("First quoted sentence.") &&
      note1.body.includes(
        "### Personal Reflections\n\nKept across every sync.",
      ) &&
      countOccurrences(note1.body, "<!-- zotero-joplin:begin") === 1 &&
      countOccurrences(note1.body, "<!-- zotero-joplin:end -->") === 1 &&
      countOccurrences(note1.body, "## My Study Notes") === 1,
    `Re-export failed to preserve edits or created duplicate blocks:\n${note1.body}`,
  );

  // 3. Delete Personal Notes section on existing note -> re-export must NOT recreate it
  const endMarker = "<!-- zotero-joplin:end -->";
  note1.body = `${note1.body.slice(0, note1.body.indexOf(endMarker) + endMarker.length)}\n`;
  const item1V3 = buildMockItem({
    id: 100,
    key: "ITEM_STUDY_ON",
    version: 3,
    title: "Study Notes Enabled Paper",
    quoteText: "Updated quoted sentence v3.",
    includeImage: true,
  });
  const s3 = await syncZoteroItemsAsDocument([item1V3], "folder-target");
  assert(
    s3.updated === 1 &&
      note1.body.includes("Updated quoted sentence v3.") &&
      !note1.body.includes("## My Study Notes"),
    `Deleted Personal Notes must not be recreated on re-export:\n${note1.body}`,
  );

  // 4. New note creation with includeStudyNotes: false
  prefStore.set(`${config.prefsPrefix}.includeStudyNotes`, false);
  const item2 = buildMockItem({
    id: 200,
    key: "ITEM_STUDY_OFF",
    version: 1,
    title: "Study Notes Disabled Paper",
    quoteText: "Clean managed block only.",
  });
  const s4 = await syncZoteroItemsAsDocument([item2], "folder-target");
  assert(s4.created === 1, "Expected item2 created");
  const note2 = [...storedNotes.values()].find((n) =>
    n.body.includes("item=ITEM_STUDY_OFF"),
  );
  assert(
    note2 &&
      note2.body.endsWith("<!-- zotero-joplin:end -->\n") &&
      !note2.body.includes("## My Study Notes"),
    `includeStudyNotes=false must omit starter section:\n${note2?.body}`,
  );

  // 5. Pre-existing note without ## My Study Notes re-exported after enabling includeStudyNotes: true
  prefStore.set(`${config.prefsPrefix}.includeStudyNotes`, true);
  note2!.body = `${note2!.body}\nManual appendix outside block.\n`;
  const item2V2 = buildMockItem({
    id: 200,
    key: "ITEM_STUDY_OFF",
    version: 2,
    title: "Study Notes Disabled Paper",
    quoteText: "Updated quote for pre-existing note.",
  });
  const s5 = await syncZoteroItemsAsDocument([item2V2], "folder-target");
  assert(
    s5.updated === 1 &&
      note2!.body.includes("Updated quote for pre-existing note.") &&
      note2!.body.includes("Manual appendix outside block.") &&
      !note2!.body.includes("## My Study Notes"),
    `Pre-existing note must never receive ## My Study Notes automatically:\n${note2?.body}`,
  );

  // Also check legacy deterministicNoteId pre-existing note without Personal Notes
  const itemLegacy = buildMockItem({
    id: 300,
    key: "ITEM_LEGACY",
    version: 1,
    title: "Legacy Deterministic Note",
    quoteText: "Before upgrade.",
  });
  const legacyId = await deterministicNoteId(
    { key: "ITEM_LEGACY", libraryID: 1 } as any,
    "literature",
  );
  storedNotes.set(legacyId, {
    id: legacyId,
    title: "Legacy Deterministic Note",
    body: "<!-- zotero-joplin:begin item=ITEM_LEGACY kind=document library=1 version=0 -->\n\nold body\n\n<!-- zotero-joplin:end -->\n\nExisting user note.\n",
    parent_id: "folder-target",
    user_data: "",
    is_conflict: 0,
    deleted_time: 0,
    created_time: 100,
  });
  const s5Legacy = await syncZoteroItemsAsDocument(
    [itemLegacy],
    "folder-target",
  );
  const legacyStored = storedNotes.get(legacyId)!;
  assert(
    s5Legacy.updated === 1 &&
      legacyStored.body.includes("Before upgrade.") &&
      legacyStored.body.includes("Existing user note.") &&
      !legacyStored.body.includes("## My Study Notes"),
    `Legacy existing note must preserve user text and never auto-insert Study Notes:\n${legacyStored.body}`,
  );

  // 6. Conflict copy and deleted note ignored; fresh active note created instead
  const itemConflictDel = buildMockItem({
    id: 400,
    key: "ITEM_CONFLICT",
    version: 1,
    title: "Conflict Recovery Item",
    quoteText: "Fresh active body.",
  });
  storedNotes.set("conflict_note_id", {
    id: "conflict_note_id",
    title: "Conflict Copy",
    body: "<!-- zotero-joplin:begin item=ITEM_CONFLICT kind=document library=1 version=0 -->\n\nconflict\n\n<!-- zotero-joplin:end -->\n",
    parent_id: "folder-target",
    user_data: makeUserData({ key: "ITEM_CONFLICT", libraryID: 1 } as any),
    is_conflict: 1,
    deleted_time: 0,
    created_time: 10,
  });
  storedNotes.set("deleted_note_id", {
    id: "deleted_note_id",
    title: "Deleted Copy",
    body: "<!-- zotero-joplin:begin item=ITEM_CONFLICT kind=document library=1 version=0 -->\n\ndeleted\n\n<!-- zotero-joplin:end -->\n",
    parent_id: "folder-target",
    user_data: makeUserData({ key: "ITEM_CONFLICT", libraryID: 1 } as any),
    is_conflict: 0,
    deleted_time: 1700000000000,
    created_time: 5,
  });
  const s6 = await syncZoteroItemsAsDocument(
    [itemConflictDel],
    "folder-target",
  );
  assert(
    s6.created === 1 &&
      storedNotes.get("conflict_note_id")!.body.includes("conflict") &&
      storedNotes.get("deleted_note_id")!.body.includes("deleted"),
    `Expected fresh note creation without modifying conflict/deleted notes: ${JSON.stringify(s6)}`,
  );
  const activeConflictNote = [...storedNotes.values()].find(
    (n) =>
      n.id !== "conflict_note_id" &&
      n.id !== "deleted_note_id" &&
      n.body.includes("Fresh active body."),
  );
  assert(
    Boolean(activeConflictNote?.body.includes("## My Study Notes")),
    "Newly created replacement note should include starter Personal Notes",
  );

  // 7. Missing managed-block markers skip without overwriting user note
  const itemMissingMarkers = buildMockItem({
    id: 500,
    key: "ITEM_NO_MARKERS",
    version: 1,
    title: "Unmarked Note",
    quoteText: "Should not overwrite.",
  });
  storedNotes.set("unmarked_note_id", {
    id: "unmarked_note_id",
    title: "Unmarked Note",
    body: "Completely custom handwritten Joplin note without markers.",
    parent_id: "folder-target",
    user_data: makeUserData({ key: "ITEM_NO_MARKERS", libraryID: 1 } as any),
    is_conflict: 0,
    deleted_time: 0,
    created_time: 20,
  });
  const s7 = await syncZoteroItemsAsDocument(
    [itemMissingMarkers],
    "folder-target",
  );
  assert(
    s7.skipped === 1 &&
      s7.updated === 0 &&
      s7.errors.length === 1 &&
      storedNotes.get("unmarked_note_id")!.body ===
        "Completely custom handwritten Joplin note without markers.",
    `Missing markers should skip without overwriting: ${JSON.stringify(s7)}`,
  );

  // 8. Malformed colorLabels JSON flows cleanly through getSettings() -> syncZoteroItemsAsDocument()
  prefStore.set(`${config.prefsPrefix}.loggingEnabled`, true);
  prefStore.set(`${config.prefsPrefix}.colorLabels`, "{broken-json");
  logFileContent = "";
  const itemBadColor = buildMockItem({
    id: 600,
    key: "ITEM_BAD_COLOR",
    version: 1,
    title: "Bad Color Pref Paper",
    quoteText: "Still exports safely.",
  });
  const s8 = await syncZoteroItemsAsDocument([itemBadColor], "folder-target");
  const badColorNote = [...storedNotes.values()].find((n) =>
    n.body.includes("item=ITEM_BAD_COLOR"),
  );
  assert(
    s8.created === 1 &&
      s8.failed === 0 &&
      badColorNote?.body.includes(pillBadge("#fff4bf", "#8a6500", "#ffd400")) &&
      !badColorNote?.body.includes("Type: highlight | Color:") &&
      !badColorNote?.body.includes("Category:") &&
      logFileContent.includes("Invalid colorLabels preference ignored"),
    `Malformed colorLabels should warn and fall back cleanly: s8=${JSON.stringify(s8)}, log=${logFileContent}`,
  );

  // 9. Seam 2 end-to-end: undefined colorLabels -> built-in 4 defaults; explicit "{}" -> opt-out;
  //    partial custom replacement on re-export preserves Personal Notes outside Managed Block
  prefStore.delete(`${config.prefsPrefix}.colorLabels`);
  const multiColorAnns = [
    {
      id: 701,
      key: "ANN_DEF_Y",
      isAnnotation: () => true,
      annotationType: "highlight",
      annotationText: "Yellow text",
      annotationComment: "",
      annotationColor: "#ffd400",
      annotationPageLabel: "1",
      annotationPosition: { pageIndex: 0 },
      annotationSortIndex: "00000|000001|00001",
      getTags: () => [],
    },
    {
      id: 702,
      key: "ANN_DEF_G",
      isAnnotation: () => true,
      annotationType: "underline",
      annotationText: "Green text",
      annotationComment: "",
      annotationColor: "#5fb236",
      annotationPageLabel: "2",
      annotationPosition: { pageIndex: 1 },
      annotationSortIndex: "00001|000001|00001",
      getTags: () => [],
    },
    {
      id: 703,
      key: "ANN_DEF_B",
      isAnnotation: () => true,
      annotationType: "highlight",
      annotationText: "Blue text",
      annotationComment: "",
      annotationColor: "#2ea8e5",
      annotationPageLabel: "3",
      annotationPosition: { pageIndex: 2 },
      annotationSortIndex: "00002|000001|00001",
      getTags: () => [],
    },
    {
      id: 704,
      key: "ANN_DEF_R",
      isAnnotation: () => true,
      annotationType: "highlight",
      annotationText: "Red text",
      annotationComment: "",
      annotationColor: "#ff6666",
      annotationPageLabel: "4",
      annotationPosition: { pageIndex: 3 },
      annotationSortIndex: "00003|000001|00001",
      getTags: () => [],
    },
    {
      id: 705,
      key: "ANN_DEF_U",
      isAnnotation: () => true,
      annotationType: "highlight",
      annotationText: "Unmapped text",
      annotationComment: "",
      annotationColor: "#aabbcc",
      annotationPageLabel: "5",
      annotationPosition: { pageIndex: 4 },
      annotationSortIndex: "00004|000001|00001",
      getTags: () => [],
    },
    {
      id: 706,
      key: "ANN_DEF_NONE",
      isAnnotation: () => true,
      annotationType: "underline",
      annotationText: "No color text",
      annotationComment: "Colorless comment",
      annotationColor: "",
      annotationPageLabel: "6",
      annotationPosition: { pageIndex: 5 },
      annotationSortIndex: "00005|000001|00001",
      getTags: () => [],
    },
  ];
  const multiColorAtt = {
    id: 710,
    key: "ATT_SEAM2_CAT",
    libraryID: 1,
    itemType: "attachment",
    isFileAttachment: () => true,
    attachmentContentType: "application/pdf",
    attachmentFilename: "seam2.pdf",
    getDisplayTitle: () => "seam2.pdf",
    getAnnotations: () => multiColorAnns,
    getNotes: () => [],
  };
  const multiColorItem = {
    id: 700,
    key: "ITEM_SEAM2_CAT",
    version: 1,
    libraryID: 1,
    itemType: "journalArticle",
    isRegularItem: () => true,
    isNote: () => false,
    getDisplayTitle: () => "Seam 2 Semantic Categories",
    getField: (field: string) =>
      field === "title" ? "Seam 2 Semantic Categories" : "",
    getCreators: () => [],
    getTags: () => [],
    getCollections: () => [],
    getAttachments: () => [710],
    getNotes: () => [],
  };
  itemsById.set(700, multiColorItem);
  itemsById.set(710, multiColorAtt);
  for (const ann of multiColorAnns) itemsById.set(ann.id, ann);

  const s9Default = await syncZoteroItemsAsDocument(
    [multiColorItem],
    "folder-target",
  );
  const seam2Note = [...storedNotes.values()].find((n) =>
    n.body.includes("item=ITEM_SEAM2_CAT"),
  )!;
  assert(
    s9Default.created === 1 &&
      s9Default.failed === 0 &&
      seam2Note.body.includes(
        pillBadge("#fff4bf", "#8a6500", "Important Concept"),
      ) &&
      seam2Note.body.includes(
        `${pillBadge("#e3f4dc", "#347b25", "Definition")} ${typePill("Underline")}`,
      ) &&
      seam2Note.body.includes(pillBadge("#e0f2fc", "#176b9a", "Example")) &&
      seam2Note.body.includes(
        pillBadge("#ffe5e5", "#b52e2e", "Question / Problem"),
      ) &&
      seam2Note.body.includes(pillBadge("#f1f4f7", "#4d545c", "#aabbcc")) &&
      seam2Note.body.includes(typePill("Underline")) &&
      seam2Note.body.includes("Colorless comment") &&
      !seam2Note.body.includes("Category:") &&
      !seam2Note.body.includes("Type: ") &&
      !seam2Note.body.includes("Color: ") &&
      seam2Note.body.endsWith(
        "<!-- zotero-joplin:end -->\n\n## My Study Notes\n\nWrite personal notes here.\n",
      ),
    `Seam 2 undefined colorLabels should emit all 4 defaults + Study Notes:\n${seam2Note.body}`,
  );

  // Edit Personal Notes, then re-export with explicit "{}" opt-out
  seam2Note.body = seam2Note.body.replace(
    "Write personal notes here.",
    "User notes kept during colorLabels change.",
  );
  prefStore.set(`${config.prefsPrefix}.colorLabels`, "{}");
  multiColorItem.version = 2;
  const s9OptOut = await syncZoteroItemsAsDocument(
    [multiColorItem],
    "folder-target",
  );
  assert(
    s9OptOut.updated === 1 &&
      s9OptOut.failed === 0 &&
      seam2Note.body.includes(pillBadge("#fff4bf", "#8a6500", "#ffd400")) &&
      seam2Note.body.includes(pillBadge("#e3f4dc", "#347b25", "#5fb236")) &&
      seam2Note.body.includes(pillBadge("#e0f2fc", "#176b9a", "#2ea8e5")) &&
      seam2Note.body.includes(pillBadge("#ffe5e5", "#b52e2e", "#ff6666")) &&
      !seam2Note.body.includes("Important Concept") &&
      seam2Note.body.includes("User notes kept during colorLabels change.") &&
      countOccurrences(seam2Note.body, "## My Study Notes") === 1,
    `Seam 2 explicit '{}' should disable defaults and preserve Personal Notes:\n${seam2Note.body}`,
  );

  // Re-export with partial custom map (replaces defaults, does not merge)
  prefStore.set(
    `${config.prefsPrefix}.colorLabels`,
    JSON.stringify({ "5fb236": "Proof" }),
  );
  multiColorItem.version = 3;
  const s9Custom = await syncZoteroItemsAsDocument(
    [multiColorItem],
    "folder-target",
  );
  assert(
    s9Custom.updated === 1 &&
      s9Custom.failed === 0 &&
      seam2Note.body.includes(pillBadge("#e3f4dc", "#347b25", "Proof")) &&
      seam2Note.body.includes(pillBadge("#fff4bf", "#8a6500", "#ffd400")) &&
      seam2Note.body.includes(pillBadge("#e0f2fc", "#176b9a", "#2ea8e5")) &&
      !seam2Note.body.includes("Important Concept") &&
      seam2Note.body.includes("User notes kept during colorLabels change."),
    `Seam 2 custom colorLabels should replace defaults without merging and preserve Personal Notes:\n${seam2Note.body}`,
  );

  // 10. Seam 2 end-to-end: note/ink types, ink resource reuse, invalid annotation colors,
  //     and re-export with HTML-special / multiline / invalid-key colorLabels preserving
  //     preamble + Personal Notes outside Managed Block
  prefStore.delete(`${config.prefsPrefix}.colorLabels`);
  prefStore.set(`${config.prefsPrefix}.includeStudyNotes`, true);
  const uploadsBeforeS10 = resourceUploadCount;
  const richInkAnn = {
    id: 802,
    key: "ANN_RICH_INK",
    isAnnotation: () => true,
    annotationType: "ink",
    annotationText: "",
    annotationComment: "Diagram ink annotation.",
    annotationColor: "#ff6666",
    annotationPageLabel: "2",
    annotationPosition: { pageIndex: 1 },
    annotationSortIndex: "00001|000001|00001",
    getTags: () => [],
    image: PNG_DATA_URI,
  };
  const richAnns = [
    {
      id: 801,
      key: "ANN_RICH_NOTE",
      isAnnotation: () => true,
      annotationType: "note",
      annotationText: "",
      annotationComment: "Standalone PDF note.",
      annotationColor: "#2ea8e5",
      annotationPageLabel: "1",
      annotationPosition: { pageIndex: 0 },
      annotationSortIndex: "00000|000001|00001",
      getTags: () => [],
    },
    richInkAnn,
    {
      id: 803,
      key: "ANN_RICH_3HEX",
      isAnnotation: () => true,
      annotationType: "highlight",
      annotationText: "Three-digit hex highlight.",
      annotationComment: "",
      annotationColor: "#abc",
      annotationPageLabel: "3",
      annotationPosition: { pageIndex: 2 },
      annotationSortIndex: "00002|000001|00001",
      getTags: () => [],
    },
    {
      id: 804,
      key: "ANN_RICH_BAD_UL",
      isAnnotation: () => true,
      annotationType: "underline",
      annotationText: "Underline with invalid color.",
      annotationComment: "Keeps Underline pill only.",
      annotationColor: "not-a-color",
      annotationPageLabel: "4",
      annotationPosition: { pageIndex: 3 },
      annotationSortIndex: "00003|000001|00001",
      getTags: () => [],
    },
    {
      id: 805,
      key: "ANN_RICH_CSS_HL",
      isAnnotation: () => true,
      annotationType: "highlight",
      annotationText: "Highlight with CSS injection color.",
      annotationComment: "After bad color.",
      annotationColor: "red; background:url(javascript:alert(1))",
      annotationPageLabel: "5",
      annotationPosition: { pageIndex: 4 },
      annotationSortIndex: "00004|000001|00001",
      getTags: () => [],
    },
  ];
  const richAtt = {
    id: 810,
    key: "ATT_SEAM2_RICH",
    libraryID: 1,
    itemType: "attachment",
    isFileAttachment: () => true,
    attachmentContentType: "application/pdf",
    attachmentFilename: "seam2-rich.pdf",
    getDisplayTitle: () => "seam2-rich.pdf",
    getAnnotations: () => richAnns,
    getNotes: () => [],
  };
  const richItem = {
    id: 800,
    key: "ITEM_SEAM2_RICH",
    version: 1,
    libraryID: 1,
    itemType: "journalArticle",
    isRegularItem: () => true,
    isNote: () => false,
    getDisplayTitle: () => "Seam 2 Rich Badges",
    getField: (field: string) =>
      field === "title" ? "Seam 2 Rich Badges" : "",
    getCreators: () => [],
    getTags: () => [],
    getCollections: () => [],
    getAttachments: () => [810],
    getNotes: () => [],
  };
  itemsById.set(800, richItem);
  itemsById.set(810, richAtt);
  for (const ann of richAnns) itemsById.set(ann.id, ann);

  const s10Init = await syncZoteroItemsAsDocument([richItem], "folder-target");
  const richNote = [...storedNotes.values()].find((n) =>
    n.body.includes("item=ITEM_SEAM2_RICH"),
  )!;
  assert(
    s10Init.created === 1 &&
      s10Init.failed === 0 &&
      resourceUploadCount === uploadsBeforeS10 + 1 &&
      richNote.body.includes(
        `${pillBadge("#e0f2fc", "#176b9a", "Example")} ${typePill("Note")}`,
      ) &&
      richNote.body.includes(
        `${pillBadge("#ffe5e5", "#b52e2e", "Question / Problem")} ${typePill("Ink")}`,
      ) &&
      richNote.body.includes(pillBadge("#f1f4f7", "#4d545c", "#abc")) &&
      richNote.body.includes(typePill("Underline")) &&
      richNote.body.includes("<!-- zotero-joplin-image:ANN_RICH_INK:") &&
      !richNote.body.includes("not-a-color") &&
      !richNote.body.includes("javascript:alert") &&
      !richNote.body.includes("background:url") &&
      !richNote.body.includes("Sticky Note") &&
      !richNote.body.includes("Category:") &&
      !richNote.body.includes("Type: ") &&
      richNote.body.endsWith(
        "<!-- zotero-joplin:end -->\n\n## My Study Notes\n\nWrite personal notes here.\n",
      ),
    `Seam 2 Scenario 10 initial sync mismatch:\n${richNote.body}`,
  );

  // Edit preamble + Personal Notes, update ink color and custom HTML-special / invalid-key colorLabels, then re-export
  richNote.body = `User preamble above block.\n\n${richNote.body.replace(
    "Write personal notes here.",
    "Preserved study notes after rich re-export.",
  )}`;
  richInkAnn.annotationColor = "#5fb236";
  richItem.version = 2;
  prefStore.set(
    `${config.prefsPrefix}.colorLabels`,
    JSON.stringify({
      "#2ea8e5": 'Insight & <Note>\n"Review"',
      "#abc": "Custom 3-Hex",
      "not-a-color": "ShouldNotRender",
    }),
  );

  const s10Reexport = await syncZoteroItemsAsDocument(
    [richItem],
    "folder-target",
  );
  assert(
    s10Reexport.updated === 1 &&
      s10Reexport.failed === 0 &&
      resourceUploadCount === uploadsBeforeS10 + 1 &&
      richNote.body.startsWith(
        "User preamble above block.\n\n<!-- zotero-joplin:begin",
      ) &&
      richNote.body.includes(
        `${pillBadge("#e0f2fc", "#176b9a", "Insight &amp; &lt;Note&gt; &quot;Review&quot;")} ${typePill("Note")}`,
      ) &&
      richNote.body.includes(
        `${pillBadge("#e3f4dc", "#347b25", "#5fb236")} ${typePill("Ink")}`,
      ) &&
      richNote.body.includes(pillBadge("#f1f4f7", "#4d545c", "Custom 3-Hex")) &&
      richNote.body.includes(typePill("Underline")) &&
      richNote.body.includes("<!-- zotero-joplin-image:ANN_RICH_INK:") &&
      richNote.body.includes("Preserved study notes after rich re-export.") &&
      !richNote.body.includes("Question / Problem") &&
      !richNote.body.includes("ShouldNotRender") &&
      !richNote.body.includes("<Note>") &&
      !richNote.body.includes("not-a-color") &&
      !richNote.body.includes("Sticky Note") &&
      !richNote.body.includes("Category:") &&
      !richNote.body.includes("Type: ") &&
      countOccurrences(richNote.body, "<!-- zotero-joplin:begin") === 1 &&
      countOccurrences(richNote.body, "<!-- zotero-joplin:end -->") === 1 &&
      countOccurrences(richNote.body, "## My Study Notes") === 1,
    `Seam 2 Scenario 10 re-export mismatch:\n${richNote.body}`,
  );
} finally {
  (globalThis as any).Zotero = prevZotero;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

console.log("sync lifecycle test: OK");
