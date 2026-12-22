import { config } from "../package.json";
import { getSettings } from "../src/modules/settings";
import { ensureTarget } from "../src/modules/target";
import { syncZoteroItemsAsDocument } from "../src/modules/sync";
import { sha256Hex } from "../src/utils/hash";
import {
  JoplinFolderListing,
  JoplinNotebookEntry,
  JoplinNoteInput,
  JoplinNoteRecord,
  JoplinNoteUpdate,
  JoplinStore,
  JoplinTagRecord,
} from "../src/modules/types";

function seedUserData(key: string, libraryID = 1): string {
  return JSON.stringify({
    "zotero-joplin": { libraryID, key, tags: [] },
  });
}

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

function categoryHeading(color: string, label: string, count: number): string {
  return `<h5 style="color:${color};">${label} · ${count}</h5>`;
}

interface StoredNote extends JoplinNoteRecord {
  id: string;
  title: string;
  body: string;
  parent_id: string;
  user_data: string;
  is_conflict: number;
  deleted_time: number;
  created_time: number;
}

interface StoredFolder {
  id: string;
  title: string;
  parent_id: string;
  user_data: string;
}

class InMemoryJoplinStore implements JoplinStore {
  readonly notes = new Map<string, StoredNote>();
  readonly folders = new Map<string, StoredFolder>();
  readonly tags = new Map<string, JoplinTagRecord>();
  readonly noteTagMap = new Map<string, Set<string>>();
  pingCount = 0;
  resourceUploadCount = 0;
  private resourceCounter = 0;
  private folderCounter = 0;
  private tagCounter = 0;
  private createdTimeCounter = 1000;

  async ping(): Promise<void> {
    this.pingCount++;
  }

  async getNote(noteId: string): Promise<JoplinNoteRecord | null> {
    const note = this.notes.get(noteId);
    return note ? { ...note } : null;
  }

  async createNote(note: JoplinNoteInput): Promise<any> {
    // Emulate Joplin Clipper ignoring user_data on POST until follow-up PUT.
    const created: StoredNote = {
      id: String(note.id),
      title: String(note.title || ""),
      body: String(note.body || ""),
      parent_id: String(note.parent_id || ""),
      user_data: "",
      is_conflict: 0,
      deleted_time: 0,
      created_time: this.createdTimeCounter++,
    };
    this.notes.set(created.id, created);
    return { ...created };
  }

  async updateNote(noteId: string, fields: JoplinNoteUpdate): Promise<any> {
    const note = this.notes.get(noteId);
    if (!note) throw new Error(`Note not found: ${noteId}`);
    if (fields.title !== undefined) note.title = String(fields.title);
    if (fields.body !== undefined) note.body = String(fields.body);
    if (fields.parent_id !== undefined) {
      note.parent_id = String(fields.parent_id);
    }
    if (fields.user_data !== undefined) {
      note.user_data = String(fields.user_data);
    }
    return { ...note };
  }

  async listAllNotesForSync(): Promise<JoplinNoteRecord[]> {
    return [...this.notes.values()].map((note) => ({
      id: note.id,
      user_data: note.user_data,
      is_conflict: note.is_conflict,
      deleted_time: note.deleted_time,
      created_time: note.created_time,
      parent_id: note.parent_id,
      title: note.title,
    }));
  }

  async ensureFolderChain(titles: string[]): Promise<string> {
    let parentId = "";
    for (const rawTitle of titles) {
      const title = String(rawTitle || "").trim();
      if (!title) continue;
      let folder = [...this.folders.values()].find(
        (entry) => entry.title === title && entry.parent_id === parentId,
      );
      if (!folder) {
        folder = {
          id: `folder${++this.folderCounter}`,
          title,
          parent_id: parentId,
          user_data: "",
        };
        this.folders.set(folder.id, folder);
      }
      parentId = folder.id;
    }
    if (!parentId) {
      throw new Error("No Joplin folder path provided");
    }
    return parentId;
  }

  async ensureCollectionFolder(
    parentId: string,
    libraryID: number,
    key: string,
    title: string,
  ): Promise<string> {
    const userData = JSON.stringify({
      "zotero-joplin-collection": { libraryID, key },
    });
    let folder = [...this.folders.values()].find(
      (entry) => entry.user_data === userData,
    );
    if (!folder) {
      folder = [...this.folders.values()].find(
        (entry) => entry.title === title && entry.parent_id === parentId,
      );
      if (folder) {
        folder.title = title;
        folder.parent_id = parentId;
        folder.user_data = userData;
        return folder.id;
      }
      folder = {
        id: `folder${++this.folderCounter}`,
        title,
        parent_id: parentId,
        user_data: userData,
      };
      this.folders.set(folder.id, folder);
      return folder.id;
    }
    folder.title = title;
    folder.parent_id = parentId;
    return folder.id;
  }

  async listNotebooksUnderRoot(
    rootTitle = "Zotero",
  ): Promise<JoplinFolderListing> {
    const root = [...this.folders.values()].find(
      (entry) => entry.title === rootTitle && !entry.parent_id,
    );
    if (!root) return { rootId: "", items: [] };

    const items: JoplinNotebookEntry[] = [];
    const walk = (folder: StoredFolder, path: string) => {
      items.push({
        id: folder.id,
        title: folder.title,
        path,
        parentId: folder.parent_id,
      });
      const children = [...this.folders.values()]
        .filter((entry) => entry.parent_id === folder.id)
        .sort((a, b) => a.title.localeCompare(b.title));
      for (const child of children) {
        walk(child, `${path}/${child.title}`);
      }
    };
    walk(root, root.title);
    return { rootId: root.id, items };
  }

  async ensureTag(title: string): Promise<string | undefined> {
    const trimmed = String(title || "").trim();
    if (!trimmed) return undefined;
    const existing = [...this.tags.values()].find(
      (tag) => tag.title === trimmed,
    );
    if (existing) return existing.id;
    const tag = { id: `tag${++this.tagCounter}`, title: trimmed };
    this.tags.set(tag.id, tag);
    return tag.id;
  }

  async addTagToNote(tagId: string, noteId: string): Promise<void> {
    const set = this.noteTagMap.get(noteId) ?? new Set<string>();
    set.add(tagId);
    this.noteTagMap.set(noteId, set);
  }

  async listNoteTags(noteId: string): Promise<JoplinTagRecord[]> {
    const tagIds = this.noteTagMap.get(noteId) ?? new Set<string>();
    return [...tagIds]
      .map((tagId) => this.tags.get(tagId))
      .filter((tag): tag is JoplinTagRecord => Boolean(tag));
  }

  async removeTagFromNote(tagId: string, noteId: string): Promise<void> {
    this.noteTagMap.get(noteId)?.delete(tagId);
  }

  async uploadImage(_dataUri: string, _title: string): Promise<string> {
    this.resourceUploadCount++;
    return (++this.resourceCounter).toString(16).padStart(32, "0");
  }
}

const store = new InMemoryJoplinStore();
const storedNotes = store.notes;

const prefStore = new Map<string, unknown>([
  [`${config.prefsPrefix}.joplinBaseUrl`, "http://127.0.0.1:41184"],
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
interface MockReaderOutlineNode {
  title: string;
  location: { position: { pageIndex: number } };
  items?: MockReaderOutlineNode[];
}

const readerOutlines: Array<{
  itemID: number;
  _internalReader: { _state: { outline: MockReaderOutlineNode[] } };
}> = [];

interface MockOutlineSpec {
  chapter?: string;
  section?: string;
  context?: string;
}

interface MockAnnotationSpec {
  keySuffix?: string;
  type?: string;
  text?: string;
  comment?: string;
  color?: string;
  pageLabel?: string;
  pageIndex: number;
  sortIndex?: string;
  tags?: string[];
  image?: string;
  outline?: MockOutlineSpec;
}

function createOutlineNode(
  title: string,
  pageIndex: number,
  withChildren = true,
): MockReaderOutlineNode {
  return {
    title,
    location: { position: { pageIndex } },
    ...(withChildren ? { items: [] } : {}),
  };
}

function buildReaderOutlineTree(
  specs: MockAnnotationSpec[],
): MockReaderOutlineNode[] {
  const roots: MockReaderOutlineNode[] = [];
  let currentChapter: MockReaderOutlineNode | null = null;
  let currentSection: MockReaderOutlineNode | null = null;

  for (const spec of specs) {
    const chapter = spec.outline?.chapter?.trim();
    const section = spec.outline?.section?.trim();
    const context = spec.outline?.context?.trim();
    if (!chapter && !section && !context) continue;

    if (chapter && (!currentChapter || currentChapter.title !== chapter)) {
      currentChapter = createOutlineNode(chapter, spec.pageIndex);
      roots.push(currentChapter);
      currentSection = null;
    }

    if (section && (!currentSection || currentSection.title !== section)) {
      currentSection = createOutlineNode(section, spec.pageIndex);
      (currentChapter?.items ?? roots).push(currentSection);
    }

    if (context) {
      const ctxNode = createOutlineNode(context, spec.pageIndex, false);
      (currentSection?.items ?? currentChapter?.items ?? roots).push(ctxNode);
    }
  }

  return roots;
}

function createMockAnnotation(
  id: number,
  key: string,
  spec: MockAnnotationSpec,
  sortSequence = 1,
) {
  const safePageOrder = Math.max(0, spec.pageIndex);
  return {
    id,
    key,
    isAnnotation: () => true,
    annotationType: spec.type ?? "highlight",
    annotationText: spec.text ?? "",
    annotationComment: spec.comment ?? "",
    annotationColor: spec.color ?? "",
    annotationPageLabel:
      spec.pageLabel ?? (spec.pageIndex >= 0 ? String(spec.pageIndex + 1) : ""),
    annotationPosition: { pageIndex: spec.pageIndex },
    annotationSortIndex:
      spec.sortIndex ??
      `${String(safePageOrder).padStart(5, "0")}|000001|${String(sortSequence).padStart(5, "0")}`,
    getTags: () => (spec.tags ?? []).map((tag) => ({ tag })),
    ...(spec.image ? { image: spec.image } : {}),
  };
}

function buildMockItem(options: {
  id: number;
  key: string;
  version: number;
  title: string;
  quoteText?: string;
  includeImage?: boolean;
  tags?: string[];
  annotations?: MockAnnotationSpec[];
}): any {
  const builtAnnotations = options.annotations
    ? options.annotations.map((spec, idx) =>
        createMockAnnotation(
          options.id + idx + 1,
          `ANN_${options.key}_${spec.keySuffix ?? idx + 1}`,
          spec,
          idx + 1,
        ),
      )
    : (() => {
        const quoteAnn = createMockAnnotation(
          options.id + 1,
          `ANNQ_${options.key}`,
          {
            text: options.quoteText ?? "",
            comment: "Initial note comment.",
            color: "#ffd400",
            pageLabel: "1",
            pageIndex: 0,
            sortIndex: "00000|000001|00001",
          },
        );
        const imgAnn = createMockAnnotation(
          options.id + 2,
          `ANNI_${options.key}`,
          {
            type: "image",
            comment: "Diagram capture",
            color: "#2ea8e5",
            pageLabel: "2",
            pageIndex: 1,
            sortIndex: "00001|000001|00001",
          },
        );
        return options.includeImage ? [quoteAnn, imgAnn] : [quoteAnn];
      })();

  const attachment = {
    id: options.id + Math.max(10, builtAnnotations.length + 1),
    key: `ATT_${options.key}`,
    libraryID: 1,
    itemType: "attachment",
    isFileAttachment: () => true,
    attachmentContentType: "application/pdf",
    attachmentFilename: "paper.pdf",
    getDisplayTitle: () => "paper.pdf",
    getAnnotations: () => builtAnnotations,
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
  for (const ann of builtAnnotations) {
    itemsById.set(ann.id, ann);
  }
  if (options.annotations) {
    const existingIdx = readerOutlines.findIndex(
      (entry) => entry.itemID === attachment.id,
    );
    if (existingIdx !== -1) {
      readerOutlines.splice(existingIdx, 1);
    }
    const outlineTree = buildReaderOutlineTree(options.annotations);
    if (outlineTree.length) {
      readerOutlines.push({
        itemID: attachment.id,
        _internalReader: { _state: { outline: outlineTree } },
      });
    }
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
    Reader: { _readers: readerOutlines },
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
    debug: () => {},
  };

  const syncTarget = (folderId: string, items: any[]) =>
    syncZoteroItemsAsDocument(items, folderId, {
      store,
      settings: getSettings(),
    });

  // 0. Target resolution creates/reuses folders and collection folders via JoplinStore
  const resolvedTarget = await ensureTarget(store, {
    segments: ["Zotero", "Deepened Seam"],
    collectionChain: [{ libraryID: 1, key: "COL_SEAM", name: "Deepened Seam" }],
  });
  const renamedTarget = await ensureTarget(store, {
    segments: ["Zotero", "Renamed Seam"],
    collectionChain: [{ libraryID: 1, key: "COL_SEAM", name: "Renamed Seam" }],
  });
  assert(
    resolvedTarget.folderId === renamedTarget.folderId &&
      store.folders.get(renamedTarget.folderId)?.title === "Renamed Seam",
    "ensureTarget should reuse and rename collection folders through JoplinStore",
  );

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
  const s1 = await syncTarget("folder-target", [item1]);
  assert(
    s1.created === 1 && s1.updated === 0 && s1.skipped === 0 && s1.failed === 0,
    `Expected 1 created note for Scenario 1: ${JSON.stringify(s1)}`,
  );
  assert(
    storedNotes.size === 1 &&
      store.resourceUploadCount === 1 &&
      store.pingCount === 0,
    `Expected 1 note, 1 image upload, and 0 pings inside sync, got notes=${storedNotes.size} uploads=${store.resourceUploadCount} pings=${store.pingCount}`,
  );
  const note1 = [...storedNotes.values()][0];
  const manualTagId = (await store.ensureTag("manual-joplin-tag"))!;
  await store.addTagToNote(manualTagId, note1.id);
  const tagsAfterS1 = (await store.listNoteTags(note1.id)).map((t) => t.title);
  assert(
    tagsAfterS1.includes("alpha") && tagsAfterS1.includes("manual-joplin-tag"),
    `Expected initial synced and manual tags, got ${JSON.stringify(tagsAfterS1)}`,
  );
  assert(
    note1.body.endsWith(
      "<!-- zotero-joplin:end -->\n\n## My Study Notes\n\nWrite personal notes here.\n",
    ),
    `Expected Personal Notes starter section outside managed block:\n${note1.body}`,
  );
  assert(
    note1.body.includes("Type: highlight | Color: Key Concept (#ffd400)") ===
      false &&
      note1.body.includes(categoryHeading("#8a6500", "🟡 ✦ Key Concept", 1)) &&
      note1.body.includes(categoryHeading("#495057", "📝 Notes", 1)) &&
      note1.body.includes(
        "<small>📄 p. 1 · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_ITEM_STUDY_ON?page=1&annotation=ANNQ_ITEM_STUDY_ON)</small>",
      ) &&
      note1.body.includes(
        "<small>📄 p. 2 · Image · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_ITEM_STUDY_ON?page=2&annotation=ANNI_ITEM_STUDY_ON)</small>",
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
  const s2 = await syncTarget("folder-target", [item1Updated]);
  const s2Repeat = await syncTarget("folder-target", [item1Updated]);
  assert(
    s2.updated === 1 && s2Repeat.updated === 1 && s2Repeat.created === 0,
    `Expected updates without re-creating note: ${JSON.stringify({ s2, s2Repeat })}`,
  );
  assert(
    store.resourceUploadCount === 1,
    `Unchanged image must reuse resource ID without re-uploading (count=${store.resourceUploadCount})`,
  );
  const tagsAfterS2 = (await store.listNoteTags(note1.id)).map((t) => t.title);
  assert(
    !tagsAfterS2.includes("alpha") &&
      tagsAfterS2.includes("beta") &&
      tagsAfterS2.includes("manual-joplin-tag"),
    `Tag diff failed; expected beta + manual-joplin-tag without alpha, got ${JSON.stringify(tagsAfterS2)}`,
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
  const s3 = await syncTarget("folder-target", [item1V3]);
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
  const s4 = await syncTarget("folder-target", [item2]);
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
  const s5 = await syncTarget("folder-target", [item2V2]);
  assert(
    s5.updated === 1 &&
      note2!.body.includes("Updated quote for pre-existing note.") &&
      note2!.body.includes("Manual appendix outside block.") &&
      !note2!.body.includes("## My Study Notes"),
    `Pre-existing note must never receive ## My Study Notes automatically:\n${note2?.body}`,
  );

  // Also check legacyLiteratureNoteId pre-existing note without Personal Notes
  const itemLegacy = buildMockItem({
    id: 300,
    key: "ITEM_LEGACY",
    version: 1,
    title: "Legacy Deterministic Note",
    quoteText: "Before upgrade.",
  });
  const legacyId = (await sha256Hex("zotero-joplin:1:ITEM_LEGACY")).slice(
    0,
    32,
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
  const s5Legacy = await syncTarget("folder-target", [itemLegacy]);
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
    user_data: seedUserData("ITEM_CONFLICT"),
    is_conflict: 1,
    deleted_time: 0,
    created_time: 10,
  });
  storedNotes.set("deleted_note_id", {
    id: "deleted_note_id",
    title: "Deleted Copy",
    body: "<!-- zotero-joplin:begin item=ITEM_CONFLICT kind=document library=1 version=0 -->\n\ndeleted\n\n<!-- zotero-joplin:end -->\n",
    parent_id: "folder-target",
    user_data: seedUserData("ITEM_CONFLICT"),
    is_conflict: 0,
    deleted_time: 1700000000000,
    created_time: 5,
  });
  const s6 = await syncTarget("folder-target", [itemConflictDel]);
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
    user_data: seedUserData("ITEM_NO_MARKERS"),
    is_conflict: 0,
    deleted_time: 0,
    created_time: 20,
  });
  const s7 = await syncTarget("folder-target", [itemMissingMarkers]);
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
  const s8 = await syncTarget("folder-target", [itemBadColor]);
  const badColorNote = [...storedNotes.values()].find((n) =>
    n.body.includes("item=ITEM_BAD_COLOR"),
  );
  assert(
    s8.created === 1 &&
      s8.failed === 0 &&
      badColorNote?.body.includes("#### Unassigned / Front Matter") &&
      badColorNote?.body.includes("**01.** Still exports safely.") &&
      !badColorNote?.body.includes('<h5 style="color:') &&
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

  const s9Default = await syncTarget("folder-target", [multiColorItem]);
  const seam2Note = [...storedNotes.values()].find((n) =>
    n.body.includes("item=ITEM_SEAM2_CAT"),
  )!;
  assert(
    s9Default.created === 1 &&
      s9Default.failed === 0 &&
      seam2Note.body.includes(
        categoryHeading("#347b25", "🟢 ◆ Definitions", 1),
      ) &&
      seam2Note.body.includes(
        categoryHeading("#8a6500", "🟡 ✦ Important Concepts", 1),
      ) &&
      seam2Note.body.includes(categoryHeading("#176b9a", "🔵 ⚗ Examples", 1)) &&
      seam2Note.body.includes(
        categoryHeading("#b52e2e", "🔴 ❓ Questions / Problems", 1),
      ) &&
      seam2Note.body.includes(categoryHeading("#495057", "📝 Notes", 2)) &&
      seam2Note.body.includes(
        "<small>📄 p. 2 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_SEAM2_CAT?page=2&annotation=ANN_DEF_G)</small>",
      ) &&
      seam2Note.body.includes(
        "<small>📄 p. 6 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_SEAM2_CAT?page=6&annotation=ANN_DEF_NONE)</small>",
      ) &&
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
  const s9OptOut = await syncTarget("folder-target", [multiColorItem]);
  assert(
    s9OptOut.updated === 1 &&
      s9OptOut.failed === 0 &&
      !seam2Note.body.includes('<h5 style="color:') &&
      !seam2Note.body.includes("Important Concepts") &&
      seam2Note.body.includes("**01.** Yellow text") &&
      seam2Note.body.includes("**06.** No color text") &&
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
  const s9Custom = await syncTarget("folder-target", [multiColorItem]);
  assert(
    s9Custom.updated === 1 &&
      s9Custom.failed === 0 &&
      seam2Note.body.includes(categoryHeading("#347b25", "🟢 ◆ Proof", 1)) &&
      seam2Note.body.includes(categoryHeading("#495057", "📝 Notes", 5)) &&
      !seam2Note.body.includes("Important Concepts") &&
      seam2Note.body.includes("User notes kept during colorLabels change."),
    `Seam 2 custom colorLabels should replace defaults without merging and preserve Personal Notes:\n${seam2Note.body}`,
  );

  // 10. Seam 2 end-to-end: note/ink types, ink resource reuse, invalid annotation colors,
  //     and re-export with HTML-special / multiline / invalid-key colorLabels preserving
  //     preamble + Personal Notes outside Managed Block
  prefStore.delete(`${config.prefsPrefix}.colorLabels`);
  prefStore.set(`${config.prefsPrefix}.includeStudyNotes`, true);
  const uploadsBeforeS10 = store.resourceUploadCount;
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

  const s10Init = await syncTarget("folder-target", [richItem]);
  const richNote = [...storedNotes.values()].find((n) =>
    n.body.includes("item=ITEM_SEAM2_RICH"),
  )!;
  assert(
    s10Init.created === 1 &&
      s10Init.failed === 0 &&
      store.resourceUploadCount === uploadsBeforeS10 + 1 &&
      richNote.body.includes(categoryHeading("#176b9a", "🔵 ⚗ Examples", 1)) &&
      richNote.body.includes(
        "<small>📄 p. 1 · Note · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_SEAM2_RICH?page=1&annotation=ANN_RICH_NOTE)</small>",
      ) &&
      richNote.body.includes(
        categoryHeading("#b52e2e", "🔴 ❓ Questions / Problems", 1),
      ) &&
      richNote.body.includes(
        "<small>📄 p. 2 · Ink · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_SEAM2_RICH?page=2&annotation=ANN_RICH_INK)</small>",
      ) &&
      richNote.body.includes(categoryHeading("#495057", "📝 Notes", 3)) &&
      richNote.body.includes(
        "<small>📄 p. 4 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_SEAM2_RICH?page=4&annotation=ANN_RICH_BAD_UL)</small>",
      ) &&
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

  const s10Reexport = await syncTarget("folder-target", [richItem]);
  assert(
    s10Reexport.updated === 1 &&
      s10Reexport.failed === 0 &&
      store.resourceUploadCount === uploadsBeforeS10 + 1 &&
      richNote.body.startsWith(
        "User preamble above block.\n\n<!-- zotero-joplin:begin",
      ) &&
      richNote.body.includes(
        categoryHeading(
          "#176b9a",
          "🔵 ⚗ Insight &amp; &lt;Note&gt; &quot;Review&quot;",
          1,
        ),
      ) &&
      richNote.body.includes(categoryHeading("#4d545c", "Custom 3-Hex", 1)) &&
      richNote.body.includes(categoryHeading("#495057", "📝 Notes", 3)) &&
      richNote.body.includes(
        "<small>📄 p. 2 · Ink · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_SEAM2_RICH?page=2&annotation=ANN_RICH_INK)</small>",
      ) &&
      richNote.body.includes(
        "<small>📄 p. 4 · Underline · [↗ Open in Zotero](zotero://open-pdf/library/items/ATT_SEAM2_RICH?page=4&annotation=ANN_RICH_BAD_UL)</small>",
      ) &&
      richNote.body.includes("<!-- zotero-joplin-image:ANN_RICH_INK:") &&
      richNote.body.includes("Preserved study notes after rich re-export.") &&
      !richNote.body.includes("Questions / Problems") &&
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

  // 11. Outlined chapter/section/context end-to-end sync lifecycle + re-export without duplicate headings
  prefStore.delete(`${config.prefsPrefix}.colorLabels`);
  prefStore.set(`${config.prefsPrefix}.includeStudyNotes`, true);
  const uploadsBeforeS11 = store.resourceUploadCount;
  const outlinedItem = buildMockItem({
    id: 900,
    key: "ITEM_OUTLINED",
    version: 1,
    title: "Outlined Textbook Sync",
    annotations: [
      {
        keySuffix: "FM_QUOTE",
        text: "Front matter epigraph.",
        pageIndex: 0,
        tags: ["joplin:quote"],
      },
      {
        keySuffix: "CH1_DEF",
        text: "A foundational definition.",
        color: "#5fb236",
        pageIndex: 1,
        outline: { chapter: "Chapter 1: Foundations" },
      },
      {
        keySuffix: "CH1_S1_IMP",
        text: "Core concept in section 1.1.",
        color: "#ffd400",
        pageIndex: 2,
        outline: {
          chapter: "Chapter 1: Foundations",
          section: "1.1 Core Concepts",
        },
      },
      {
        keySuffix: "CH1_S1_IMG",
        type: "image",
        comment: "Context figure caption.",
        color: "#2ea8e5",
        pageIndex: 3,
        image: PNG_DATA_URI,
        outline: {
          chapter: "Chapter 1: Foundations",
          section: "1.1 Core Concepts",
          context: "Key Principle",
        },
      },
      {
        keySuffix: "CH2_QP",
        text: "Initial practice question.",
        color: "#ff6666",
        pageIndex: 5,
        outline: {
          chapter: "Chapter 2: Practice",
          section: "2.1 Applied Drills",
        },
      },
    ],
  });

  const s11Init = await syncTarget("folder-target", [outlinedItem]);
  const outlinedNote = [...storedNotes.values()].find((n) =>
    n.body.includes("item=ITEM_OUTLINED"),
  )!;
  assert(
    s11Init.created === 1 &&
      s11Init.failed === 0 &&
      store.resourceUploadCount === uploadsBeforeS11 + 1 &&
      outlinedNote.body.includes(
        [
          "### Table of Contents",
          "",
          "- [Chapter 1: Foundations](#chapter-1-foundations)",
          "  - [1.1 Core Concepts](#11-core-concepts)",
          "- [Chapter 2: Practice](#chapter-2-practice)",
          "  - [2.1 Applied Drills](#21-applied-drills)",
          "- [Unassigned / Front Matter](#unassigned-front-matter)",
        ].join("\n"),
      ) &&
      outlinedNote.body.includes(
        "#### Chapter 1: Foundations\n\n<small>Pages 2–4 · 3 annotations</small>",
      ) &&
      outlinedNote.body.includes(
        "##### 1.1 Core Concepts\n\n<small>Pages 3–4 · 2 annotations</small>",
      ) &&
      outlinedNote.body.includes(
        categoryHeading("#347b25", "🟢 ◆ Definitions", 1),
      ) &&
      outlinedNote.body.includes(
        categoryHeading("#8a6500", "🟡 ✦ Important Concepts", 1),
      ) &&
      outlinedNote.body.includes(
        categoryHeading("#176b9a", "🔵 ⚗ Examples", 1),
      ) &&
      outlinedNote.body.includes("**01. Key Principle**") &&
      outlinedNote.body.includes(
        "#### Chapter 2: Practice\n\n<small>Page 6 · 1 annotation</small>",
      ) &&
      outlinedNote.body.includes(
        "##### 2.1 Applied Drills\n\n<small>Page 6 · 1 annotation</small>",
      ) &&
      outlinedNote.body.includes(
        categoryHeading("#b52e2e", "🔴 ❓ Questions / Problems", 1),
      ) &&
      outlinedNote.body.includes("#### Unassigned / Front Matter") &&
      outlinedNote.body.includes(categoryHeading("#495057", "❝ Quotes", 1)) &&
      outlinedNote.body.endsWith(
        "<!-- zotero-joplin:end -->\n\n## My Study Notes\n\nWrite personal notes here.\n",
      ),
    `Scenario 11 outlined initial sync mismatch:\n${outlinedNote.body}`,
  );

  // Edit Personal Notes + preamble, update Chapter 2 annotation and add a second Chapter 2 annotation, then re-export
  outlinedNote.body = `User outlined preamble.\n\n${outlinedNote.body.replace(
    "Write personal notes here.",
    "Personal synthesis preserved across outlined re-export.",
  )}`;
  const outlinedAtt = itemsById.get(outlinedItem.getAttachments()[0]);
  const initialAnnotations = outlinedAtt.getAnnotations();
  const ch2Ann = initialAnnotations[4];
  ch2Ann.annotationText = "Updated practice question.";
  const ch2NewAnn = createMockAnnotation(906, "ANN_ITEM_OUTLINED_CH2_DEF", {
    text: "Practice definition on page 7.",
    color: "#5fb236",
    pageLabel: "7",
    pageIndex: 6,
    sortIndex: "00006|000001|00001",
  });
  itemsById.set(ch2NewAnn.id, ch2NewAnn);
  outlinedAtt.getAnnotations = () => [...initialAnnotations, ch2NewAnn];
  outlinedItem.version = 2;

  const s11Reexport = await syncTarget("folder-target", [outlinedItem]);
  assert(
    s11Reexport.updated === 1 &&
      s11Reexport.failed === 0 &&
      store.resourceUploadCount === uploadsBeforeS11 + 1 &&
      outlinedNote.body.startsWith(
        "User outlined preamble.\n\n<!-- zotero-joplin:begin",
      ) &&
      outlinedNote.body.includes("**01.** Updated practice question.") &&
      outlinedNote.body.includes(
        "#### Chapter 2: Practice\n\n<small>Pages 6–7 · 2 annotations</small>",
      ) &&
      outlinedNote.body.includes(
        "##### 2.1 Applied Drills\n\n<small>Pages 6–7 · 2 annotations</small>",
      ) &&
      outlinedNote.body.includes("**01.** Practice definition on page 7.") &&
      outlinedNote.body.includes(
        "<!-- zotero-joplin-image:ANN_ITEM_OUTLINED_CH1_S1_IMG:",
      ) &&
      outlinedNote.body.includes(
        "Personal synthesis preserved across outlined re-export.",
      ) &&
      !outlinedNote.body.includes("Initial practice question.") &&
      countOccurrences(outlinedNote.body, "### Table of Contents") === 1 &&
      countOccurrences(outlinedNote.body, "#### Chapter 1: Foundations") ===
        1 &&
      countOccurrences(outlinedNote.body, "##### 1.1 Core Concepts") === 1 &&
      countOccurrences(outlinedNote.body, "#### Chapter 2: Practice") === 1 &&
      countOccurrences(outlinedNote.body, "##### 2.1 Applied Drills") === 1 &&
      countOccurrences(outlinedNote.body, "#### Unassigned / Front Matter") ===
        1 &&
      countOccurrences(
        outlinedNote.body,
        categoryHeading("#b52e2e", "🔴 ❓ Questions / Problems", 1),
      ) === 1 &&
      countOccurrences(
        outlinedNote.body,
        categoryHeading("#347b25", "🟢 ◆ Definitions", 1),
      ) === 2 &&
      countOccurrences(outlinedNote.body, "<!-- zotero-joplin:begin") === 1 &&
      countOccurrences(outlinedNote.body, "<!-- zotero-joplin:end -->") === 1 &&
      countOccurrences(outlinedNote.body, "## My Study Notes") === 1,
    `Scenario 11 outlined re-export mismatch:\n${outlinedNote.body}`,
  );

  // 12. Literal image token, foreign user_data ignoring, and '$' + '\r\n' preservation on update
  storedNotes.set("foreign_userdata_note", {
    id: "foreign_userdata_note",
    title: "Foreign Note",
    body: "Foreign user_data must be ignored",
    parent_id: "folder-target",
    user_data: JSON.stringify({ otherPlugin: { key: "ITEM_LITERAL" } }),
    is_conflict: 0,
    deleted_time: 0,
    created_time: 1,
  });
  storedNotes.set("malformed_userdata_note", {
    id: "malformed_userdata_note",
    title: "Malformed Note",
    body: "Malformed user_data must be ignored",
    parent_id: "folder-target",
    user_data: "{not-json",
    is_conflict: 0,
    deleted_time: 0,
    created_time: 2,
  });
  prefStore.set(`${config.prefsPrefix}.includeStudyNotes`, true);
  const literalTokenItem = buildMockItem({
    id: 1000,
    key: "ITEM_LITERAL",
    version: 1,
    title: "Literal Token & Dollar Escape Test",
    annotations: [
      {
        keySuffix: "EARLIER",
        text: "Earlier quote with $$x^2$$, $&, and $' tokens.",
        comment:
          "User text mentioning ![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:ANN_ITEM_LITERAL_2}}) verbatim.",
        pageIndex: 0,
      },
      {
        keySuffix: "2",
        type: "image",
        comment: "Actual figure below",
        pageIndex: 1,
        image: PNG_DATA_URI,
      },
    ],
  });
  const s12 = await syncTarget("folder-target", [literalTokenItem]);
  const literalNote = [...storedNotes.values()].find(
    (n) =>
      n.id !== "foreign_userdata_note" &&
      n.id !== "malformed_userdata_note" &&
      n.body.includes("item=ITEM_LITERAL"),
  )!;
  assert(
    s12.created === 1 &&
      literalNote.body.includes(
        "User text mentioning ![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:ANN_ITEM_LITERAL_2}}) verbatim.",
      ) &&
      literalNote.body.includes(
        "<!-- zotero-joplin-image:ANN_ITEM_LITERAL_2:",
      ) &&
      literalNote.body.includes(
        "Earlier quote with $$x^2$$, $&, and $' tokens.",
      ),
    `Scenario 12 literal token / dollar sequence corruption on create:\n${literalNote.body}`,
  );

  // Re-export with CRLF surrounding text and updated $-sequences to exercise mergeManagedRegion
  const endMarkerS12 = "<!-- zotero-joplin:end -->";
  const managedIdxS12 = literalNote.body.indexOf(endMarkerS12);
  const crlfPreamble = "Top user preamble\r\n\r\n";
  const crlfTail = "\r\n\r\n## My Study Notes\r\n\r\nKeep CRLF tail.\r\n";
  literalNote.body = `${crlfPreamble}${literalNote.body.slice(0, managedIdxS12 + endMarkerS12.length)}${crlfTail}`;
  const literalAtt = itemsById.get(literalTokenItem.getAttachments()[0]);
  literalAtt.getAnnotations()[0].annotationText =
    "Updated quote with $$y^3$$, $&, $`, and $' tokens.";
  literalTokenItem.version = 2;
  const s12Update = await syncTarget("folder-target", [literalTokenItem]);
  assert(
    s12Update.updated === 1 &&
      s12Update.created === 0 &&
      literalNote.body.startsWith(crlfPreamble) &&
      literalNote.body.endsWith(crlfTail) &&
      literalNote.body.includes(
        "Updated quote with $$y^3$$, $&, $`, and $' tokens.",
      ) &&
      literalNote.body.includes(
        "User text mentioning ![Zotero annotation image]({{ZOTERO_JOPLIN_IMAGE:ANN_ITEM_LITERAL_2}}) verbatim.",
      ) &&
      literalNote.body.includes(
        "<!-- zotero-joplin-image:ANN_ITEM_LITERAL_2:",
      ) &&
      storedNotes.get("foreign_userdata_note")!.body ===
        "Foreign user_data must be ignored" &&
      storedNotes.get("malformed_userdata_note")!.body ===
        "Malformed user_data must be ignored",
    `Scenario 12 literal token / dollar / CRLF corruption on update:\n${literalNote.body}`,
  );

  // 13. Legacy Chinese image alt marker reuses existing resource without re-upload
  const legacyAltHash = (await sha256Hex(PNG_DATA_URI)).slice(0, 16);
  const legacyAltItem = buildMockItem({
    id: 1100,
    key: "ITEM_LEGACY_ALT",
    version: 1,
    title: "Legacy Alt Image Reuse",
    annotations: [
      {
        keySuffix: "IMG",
        type: "image",
        pageIndex: 0,
        image: PNG_DATA_URI,
      },
    ],
  });
  const legacyAltNoteId = "note_legacy_alt_1";
  storedNotes.set(legacyAltNoteId, {
    id: legacyAltNoteId,
    title: "Legacy Alt Image Reuse",
    body: `<!-- zotero-joplin:begin item=ITEM_LEGACY_ALT kind=document library=1 version=0 -->\n\n![Zotero 注释图片](:/fedcba9876543210fedcba9876543210)<!-- zotero-joplin-image:ANN_ITEM_LEGACY_ALT_IMG:${legacyAltHash} -->\n\n<!-- zotero-joplin:end -->\n`,
    parent_id: "folder-target",
    user_data: seedUserData("ITEM_LEGACY_ALT"),
    is_conflict: 0,
    deleted_time: 0,
    created_time: 200,
  });
  const uploadsBeforeS13 = store.resourceUploadCount;
  const s13 = await syncTarget("folder-target", [legacyAltItem]);
  assert(
    s13.updated === 1 &&
      store.resourceUploadCount === uploadsBeforeS13 &&
      storedNotes
        .get(legacyAltNoteId)!
        .body.includes(":/fedcba9876543210fedcba9876543210"),
    `Scenario 13 legacy image marker should reuse resource without upload:\n${storedNotes.get(legacyAltNoteId)!.body}`,
  );

  // 14. uploadImage failure falls back cleanly to error placeholder text
  const uploadFailItem = buildMockItem({
    id: 1200,
    key: "ITEM_UPLOAD_FAIL",
    version: 1,
    title: "Image Upload Failure Item",
    annotations: [
      {
        keySuffix: "FAIL_IMG",
        type: "image",
        pageIndex: 0,
        image: PNG_DATA_URI,
      },
    ],
  });
  const origUploadImage = store.uploadImage.bind(store);
  store.uploadImage = async () => {
    throw new Error("resource endpoint offline");
  };
  try {
    const s14 = await syncTarget("folder-target", [uploadFailItem]);
    const failNote = [...storedNotes.values()].find((n) =>
      n.body.includes("item=ITEM_UPLOAD_FAIL"),
    )!;
    assert(
      s14.created === 1 &&
        s14.failed === 0 &&
        failNote.body.includes("(image upload failed)") &&
        !failNote.body.includes("{{ZOTERO_JOPLIN_IMAGE:"),
      `Scenario 14 image upload failure fallback mismatch:\n${failNote.body}`,
    );
  } finally {
    store.uploadImage = origUploadImage;
  }

  // 15. Race recovery in upsertNote merges Managed Block cleanly without injecting Study Notes
  prefStore.set(`${config.prefsPrefix}.includeStudyNotes`, true);
  const raceItem = buildMockItem({
    id: 1400,
    key: "ITEM_RACE",
    version: 1,
    title: "Race Recovery Paper",
    quoteText: "Updated race quote.",
  });
  const origListAllNotes = store.listAllNotesForSync.bind(store);
  const origCreateNote = store.createNote.bind(store);
  store.listAllNotesForSync = async () => [];
  store.createNote = async (note) => {
    storedNotes.set(note.id, {
      id: note.id,
      title: "Race Recovery Paper",
      body: "<!-- zotero-joplin:begin item=ITEM_RACE kind=document library=1 version=0 -->\n\nold race body\n\n<!-- zotero-joplin:end -->\n\nExisting user appendix without Study Notes.\n",
      parent_id: "folder-target",
      user_data: "",
      is_conflict: 0,
      deleted_time: 0,
      created_time: 220,
    });
    throw new Error("409 duplicate note id");
  };
  try {
    const s15 = await syncTarget("folder-target", [raceItem]);
    const racedNote = [...storedNotes.values()].find((n) =>
      n.body.includes("item=ITEM_RACE"),
    )!;
    assert(
      s15.updated === 1 &&
        s15.created === 0 &&
        s15.failed === 0 &&
        racedNote.body.includes("Updated race quote.") &&
        racedNote.body.includes(
          "Existing user appendix without Study Notes.",
        ) &&
        !racedNote.body.includes("old race body") &&
        !racedNote.body.includes("## My Study Notes") &&
        countOccurrences(racedNote.body, "<!-- zotero-joplin:begin") === 1,
      `Scenario 15 race recovery mismatch:\n${racedNote.body}`,
    );
  } finally {
    store.listAllNotesForSync = origListAllNotes;
    store.createNote = origCreateNote;
  }
} finally {
  (globalThis as any).Zotero = prevZotero;
}

console.log("sync lifecycle test: OK");
