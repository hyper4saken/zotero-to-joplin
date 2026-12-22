import { config } from "../package.json";
import { registerPrefsScripts } from "../src/modules/preferenceScript";
import {
  ROOT_NOTEBOOK,
  connectJoplin,
  ensureTarget,
  getSelectedCollectionIDs,
  normalizeFixedSegments,
  normalizeStoredNotebookName,
  resolveDefaultTarget,
  resolveExportTarget,
} from "../src/modules/target";
import {
  JoplinFolderListing,
  JoplinNoteInput,
  JoplinNoteRecord,
  JoplinNoteUpdate,
  JoplinStore,
  JoplinTagRecord,
  PluginSettings,
} from "../src/modules/types";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function assertDeepEqual(
  actual: unknown,
  expected: unknown,
  message: string,
): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error(`${message}: expected ${b}, got ${a}`);
  }
}

class FakeJoplinStore implements JoplinStore {
  readonly folderChainCalls: string[][] = [];
  readonly collectionFolderCalls: Array<{
    parentId: string;
    libraryID: number;
    key: string;
    title: string;
  }> = [];
  readonly folders = new Map<
    string,
    { id: string; title: string; parentId: string; collectionKey?: string }
  >();
  pingCalls = 0;
  pingError: Error | null = null;
  private folderCounter = 0;

  async ping(): Promise<void> {
    this.pingCalls++;
    if (this.pingError) throw this.pingError;
  }

  async getNote(_noteId: string): Promise<JoplinNoteRecord | null> {
    return null;
  }

  async createNote(_note: JoplinNoteInput): Promise<any> {
    throw new Error("not used");
  }

  async updateNote(_noteId: string, _fields: JoplinNoteUpdate): Promise<any> {
    throw new Error("not used");
  }

  async listAllNotesForSync(): Promise<JoplinNoteRecord[]> {
    return [];
  }

  async ensureFolderChain(titles: string[]): Promise<string> {
    this.folderChainCalls.push([...titles]);
    let parentId = "";
    for (const rawTitle of titles) {
      const title = String(rawTitle || "").trim();
      if (!title) continue;
      let existing = [...this.folders.values()].find(
        (folder) => folder.title === title && folder.parentId === parentId,
      );
      if (!existing) {
        existing = {
          id: `folder-${++this.folderCounter}`,
          title,
          parentId,
        };
        this.folders.set(existing.id, existing);
      }
      parentId = existing.id;
    }
    return parentId;
  }

  async ensureCollectionFolder(
    parentId: string,
    libraryID: number,
    key: string,
    title: string,
  ): Promise<string> {
    this.collectionFolderCalls.push({ parentId, libraryID, key, title });
    const collectionKey = `${libraryID}:${key}`;
    let existing = [...this.folders.values()].find(
      (folder) => folder.collectionKey === collectionKey,
    );
    if (!existing) {
      existing = {
        id: `folder-${++this.folderCounter}`,
        title,
        parentId,
        collectionKey,
      };
      this.folders.set(existing.id, existing);
    } else {
      existing.title = title;
      existing.parentId = parentId;
    }
    return existing.id;
  }

  async listNotebooksUnderRoot(
    _rootTitle?: string,
  ): Promise<JoplinFolderListing> {
    return { rootId: "root", items: [] };
  }

  async ensureTag(_title: string): Promise<string | undefined> {
    return undefined;
  }

  async addTagToNote(_tagId: string, _noteId: string): Promise<void> {}

  async listNoteTags(_noteId: string): Promise<JoplinTagRecord[]> {
    return [];
  }

  async removeTagFromNote(_tagId: string, _noteId: string): Promise<void> {}

  async uploadImage(_dataUri: string, _title: string): Promise<string> {
    return "";
  }
}

interface FakeCollectionRecord {
  id: number;
  key: string;
  name: string;
  libraryID: number;
  parentID?: number;
}

interface FakeLibraryRecord {
  libraryType: string;
  name?: string;
  groupID?: number;
}

function makeBaseSettings(
  overrides: Partial<PluginSettings> = {},
): PluginSettings {
  return {
    joplinBaseUrl: "http://127.0.0.1:41184",
    joplinToken: "test-token",
    notebookName: "",
    exportLocationMode: "default",
    defaultLocationSource: "fixed",
    includeImages: true,
    includeAbstract: false,
    includeTags: true,
    includeStudyNotes: true,
    ...overrides,
  };
}

function installFakeZotero(options: {
  prefs?: Map<string, unknown>;
  selectedCollections?: any[];
  selectedCollectionId?: number | null;
  usePluralSelector?: boolean;
  collections?: FakeCollectionRecord[];
  libraries?: Map<number, FakeLibraryRecord>;
}): Map<string, unknown> {
  const prefs = options.prefs ?? new Map<string, unknown>();
  const collectionsById = new Map<number, FakeCollectionRecord>(
    (options.collections || []).map((c) => [c.id, c]),
  );
  const libraries =
    options.libraries ??
    new Map<number, FakeLibraryRecord>([[1, { libraryType: "user" }]]);

  const zoteroPane: Record<string, any> = {};
  if (options.usePluralSelector !== false) {
    zoteroPane.getSelectedCollections = (_asIds: boolean) =>
      options.selectedCollections ?? [];
  } else {
    zoteroPane.getSelectedCollection = (_asIds: boolean) =>
      options.selectedCollectionId ?? null;
  }

  (globalThis as any).Zotero = {
    Prefs: {
      get: (key: string) => prefs.get(key),
      set: (key: string, value: unknown) => {
        prefs.set(key, value);
      },
      clear: (key: string) => {
        prefs.delete(key);
      },
    },
    getMainWindow: () => ({
      ZoteroPane: zoteroPane,
    }),
    Collections: {
      get: (id: number) => collectionsById.get(id) ?? null,
    },
    Libraries: {
      get: (id: number) => libraries.get(id) ?? null,
    },
    debug: () => {},
  };

  return prefs;
}

class FakeElement {
  id: string;
  textContent = "";
  value = "";
  checked = false;
  disabled = false;
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  private readonly listeners = new Map<string, Array<(ev: any) => any>>();

  constructor(id: string) {
    this.id = id;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type: string, listener: (ev: any) => any): void {
    const list = this.listeners.get(type) || [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  async dispatch(type: string): Promise<void> {
    const list = this.listeners.get(type) || [];
    for (const listener of list) {
      await listener({ target: this });
    }
  }
}

function createFakePrefsDocument(): {
  window: Window;
  elements: Record<string, FakeElement>;
} {
  const prefix = `zotero-prefpane-${config.addonRef}-`;
  const ids = [
    "joplinBaseUrl",
    "joplinToken",
    "testConnection",
    "connectionStatus",
    "modeAsk",
    "modeDefault",
    "defaultLocationBox",
    "defaultLocationSourceGroup",
    "sourceFixed",
    "sourceCollections",
    "defaultNotebookBox",
    "notebookName",
    "chooseNotebook",
    "notebookStatus",
    "collectionsHelp",
  ];
  const elements: Record<string, FakeElement> = {};
  const byFullId = new Map<string, FakeElement>();
  for (const shortId of ids) {
    const el = new FakeElement(`${prefix}${shortId}`);
    elements[shortId] = el;
    byFullId.set(el.id, el);
  }
  elements.joplinBaseUrl.value = "http://127.0.0.1:41184";
  elements.joplinToken.value = "pref-token";

  const i18nNode = new FakeElement("i18n-node");
  i18nNode.setAttribute("data-i18n", "section.connect");
  const i18nLabelNode = new FakeElement("i18n-label-node");
  i18nLabelNode.setAttribute("data-i18n-label", "option.modeAsk");

  const doc = {
    getElementById: (id: string) => byFullId.get(id) ?? null,
    querySelectorAll: (selector: string) => {
      if (selector === "[data-i18n]") return [i18nNode];
      if (selector === "[data-i18n-label]") return [i18nLabelNode];
      return [];
    },
  };

  return {
    window: { document: doc } as unknown as Window,
    elements,
  };
}

const prevZotero = (globalThis as any).Zotero;

try {
  // 1. normalizeStoredNotebookName & normalizeFixedSegments
  assert(
    normalizeStoredNotebookName(ROOT_NOTEBOOK) === "",
    "ROOT_NOTEBOOK should normalize to empty string for storage",
  );
  assert(
    normalizeStoredNotebookName(`  ${ROOT_NOTEBOOK}  `) === "",
    "Whitespace-padded ROOT_NOTEBOOK should normalize to empty string",
  );
  assert(
    normalizeStoredNotebookName("") === "",
    "Empty notebook name should remain empty",
  );
  assert(
    normalizeStoredNotebookName("Zotero/Papers") === "Zotero/Papers",
    "Subpath under Zotero should be preserved",
  );
  assertDeepEqual(
    normalizeFixedSegments("/Papers/2026/"),
    ["Zotero", "Papers", "2026"],
    "normalizeFixedSegments should strip leading/trailing slashes and prepend Zotero",
  );

  // 2. resolveDefaultTarget: single collection, nested collections, group library,
  //    multi-collection fallback, and saved-search/empty selection fallback
  {
    const collections: FakeCollectionRecord[] = [
      { id: 1, key: "ROOT_COL", name: "Research", libraryID: 1 },
      { id: 2, key: "CHILD_COL", name: "NLP", libraryID: 1, parentID: 1 },
      {
        id: 3,
        key: "GRAND_COL",
        name: "Transformers",
        libraryID: 1,
        parentID: 2,
      },
      { id: 20, key: "GRP_COL", name: "Shared Lab", libraryID: 5 },
      {
        id: 21,
        key: "GRP_SUB",
        name: "Benchmarks",
        libraryID: 5,
        parentID: 20,
      },
      { id: 30, key: "GRP_ANON", name: "Reading", libraryID: 6 },
    ];
    const libraries = new Map<number, FakeLibraryRecord>([
      [1, { libraryType: "user" }],
      [5, { libraryType: "group", name: "ML Group", groupID: 99 }],
      [6, { libraryType: "group", groupID: 77 }],
    ]);

    // 2a. Single collection
    installFakeZotero({
      selectedCollections: [1],
      collections,
      libraries,
    });
    const singleTarget = resolveDefaultTarget(
      makeBaseSettings({ defaultLocationSource: "collections" }),
    );
    assertDeepEqual(
      singleTarget,
      {
        segments: ["Zotero", "Research"],
        collectionChain: [{ libraryID: 1, key: "ROOT_COL", name: "Research" }],
        groupName: undefined,
      },
      "Single selected collection should resolve under Zotero",
    );

    // 2b. Nested collections (plus singular getSelectedCollection fallback)
    installFakeZotero({
      usePluralSelector: false,
      selectedCollectionId: 3,
      collections,
      libraries,
    });
    const nestedTarget = resolveDefaultTarget(
      makeBaseSettings({ defaultLocationSource: "collections" }),
    );
    assertDeepEqual(
      nestedTarget,
      {
        segments: ["Zotero", "Research", "NLP", "Transformers"],
        collectionChain: [
          { libraryID: 1, key: "ROOT_COL", name: "Research" },
          { libraryID: 1, key: "CHILD_COL", name: "NLP" },
          { libraryID: 1, key: "GRAND_COL", name: "Transformers" },
        ],
        groupName: undefined,
      },
      "Nested selected collection should resolve full parent-to-child chain",
    );

    // 2c. Group library nested collection
    installFakeZotero({
      selectedCollections: [21],
      collections,
      libraries,
    });
    const groupTarget = resolveDefaultTarget(
      makeBaseSettings({ defaultLocationSource: "collections" }),
    );
    assertDeepEqual(
      groupTarget,
      {
        segments: ["Zotero", "Groups", "ML Group", "Shared Lab", "Benchmarks"],
        collectionChain: [
          { libraryID: 5, key: "GRP_COL", name: "Shared Lab" },
          { libraryID: 5, key: "GRP_SUB", name: "Benchmarks" },
        ],
        groupName: "ML Group",
      },
      "Group library collection should resolve under Zotero/Groups/<groupName>",
    );

    // 2d. Unnamed group library falls back to Group <groupID>
    installFakeZotero({
      selectedCollections: [30],
      collections,
      libraries,
    });
    const unnamedGroupTarget = resolveDefaultTarget(
      makeBaseSettings({ defaultLocationSource: "collections" }),
    );
    assertDeepEqual(
      unnamedGroupTarget.segments,
      ["Zotero", "Groups", "Group 77", "Reading"],
      "Unnamed group library should fall back to Group <groupID>",
    );

    // 2e. Multi-collection selection falls back to Zotero root
    installFakeZotero({
      selectedCollections: [1, 2],
      collections,
      libraries,
    });
    const multiTarget = resolveDefaultTarget(
      makeBaseSettings({ defaultLocationSource: "collections" }),
    );
    assertDeepEqual(
      multiTarget,
      { segments: ["Zotero"] },
      "Multi-collection selection should fall back to Zotero root",
    );

    // 2f. Empty / saved-search selection falls back to Zotero root
    installFakeZotero({
      selectedCollections: [],
      collections,
      libraries,
    });
    const emptyTarget = resolveDefaultTarget(
      makeBaseSettings({ defaultLocationSource: "collections" }),
    );
    assertDeepEqual(
      emptyTarget,
      { segments: ["Zotero"] },
      "Empty or saved-search selection should fall back to Zotero root",
    );

    // 2g. Missing collection object (e.g. saved search ID) falls back to Zotero root
    installFakeZotero({
      selectedCollections: [999],
      collections,
      libraries,
    });
    const missingTarget = resolveDefaultTarget(
      makeBaseSettings({ defaultLocationSource: "collections" }),
    );
    assertDeepEqual(
      missingTarget,
      { segments: ["Zotero"] },
      "Unknown collection ID should fall back to Zotero root",
    );
  }

  // 3. ensureTarget: no redundant root lookup on fixed paths or group paths
  {
    const fixedStore = new FakeJoplinStore();
    const fixedRes = await ensureTarget(fixedStore, {
      segments: ["Zotero", "Papers", "2026"],
    });
    assertDeepEqual(
      fixedStore.folderChainCalls,
      [["Zotero", "Papers", "2026"]],
      "Fixed-path ensureTarget must issue exactly one ensureFolderChain call",
    );
    assert(
      fixedRes.path === "Zotero/Papers/2026" && Boolean(fixedRes.folderId),
      "Fixed-path ensureTarget should return full path and folderId",
    );

    const personalColStore = new FakeJoplinStore();
    const personalRes = await ensureTarget(personalColStore, {
      segments: ["Zotero", "Research", "NLP"],
      collectionChain: [
        { libraryID: 1, key: "C1", name: "Research" },
        { libraryID: 1, key: "C2", name: "NLP" },
      ],
    });
    assertDeepEqual(
      personalColStore.folderChainCalls,
      [["Zotero"]],
      "Personal collection ensureTarget should ensure root once before collection folders",
    );
    assertDeepEqual(
      personalColStore.collectionFolderCalls.map((c) => c.key),
      ["C1", "C2"],
      "Personal collection ensureTarget should ensure each collection folder in order",
    );
    assert(
      personalRes.path === "Zotero/Research/NLP",
      "Personal collection path mismatch",
    );

    const groupColStore = new FakeJoplinStore();
    const groupRes = await ensureTarget(groupColStore, {
      segments: ["Zotero", "Groups", "ML Group", "Shared Lab"],
      groupName: "ML Group",
      collectionChain: [{ libraryID: 5, key: "G1", name: "Shared Lab" }],
    });
    assertDeepEqual(
      groupColStore.folderChainCalls,
      [["Zotero", "Groups", "ML Group"]],
      "Group collection ensureTarget should ensure group chain once without separate root call",
    );
    assertDeepEqual(
      groupColStore.collectionFolderCalls.map((c) => c.key),
      ["G1"],
      "Group collection ensureTarget should create collection folder under group folder",
    );
    assert(
      groupRes.path === "Zotero/Groups/ML Group/Shared Lab",
      "Group collection path mismatch",
    );
  }

  // 4. connectJoplin shares store creation + ping verification
  {
    const store = new FakeJoplinStore();
    const connected = await connectJoplin(makeBaseSettings(), () => store);
    assert(
      connected === store && store.pingCalls === 1,
      "connectJoplin should ping once and return the store",
    );

    const failingStore = new FakeJoplinStore();
    failingStore.pingError = new Error("connection refused");
    let caught = "";
    try {
      await connectJoplin(makeBaseSettings(), () => failingStore);
    } catch (error) {
      caught = error instanceof Error ? error.message : String(error);
    }
    assert(
      caught.includes("connection refused"),
      "connectJoplin should propagate ping errors",
    );
  }

  // 5. resolveExportTarget: ask vs. default, lastTargetFolderId, cancel, empty folderId
  {
    // 5a. ask mode returning existing folderId skips ensureTarget and persists lastTargetFolderId
    const storeA = new FakeJoplinStore();
    let storedLastId = "prev-folder-id";
    let pickerOptionsSeen: any = null;
    const pickedExisting = await resolveExportTarget({
      store: storeA,
      settings: makeBaseSettings({ exportLocationMode: "ask" }),
      pickerTitle: "Choose export location",
      getLastTargetFolderId: () => storedLastId,
      setLastTargetFolderId: (id) => {
        storedLastId = id;
      },
      pickNotebook: async (opts) => {
        pickerOptionsSeen = opts;
        return { folderId: "picked-123", path: "Zotero/Reading" };
      },
    });
    assertDeepEqual(
      pickedExisting,
      { folderId: "picked-123", path: "Zotero/Reading" },
      "ask mode should return picked existing folder",
    );
    assert(
      pickerOptionsSeen?.initialFolderId === "prev-folder-id" &&
        pickerOptionsSeen?.initialPath === ROOT_NOTEBOOK &&
        pickerOptionsSeen?.showEffectivePath === true &&
        pickerOptionsSeen?.title === "Choose export location",
      "ask mode should pass initialFolderId, initialPath, showEffectivePath, and title to picker",
    );
    assert(
      storedLastId === "picked-123" && storeA.folderChainCalls.length === 0,
      "ask mode with existing folderId should persist lastTargetFolderId without extra folder creation",
    );

    // 5b. ask mode cancel returns null and leaves lastTargetFolderId unchanged
    let canceledWrites = 0;
    const pickedCanceled = await resolveExportTarget({
      store: storeA,
      settings: makeBaseSettings({ exportLocationMode: "ask" }),
      getLastTargetFolderId: () => storedLastId,
      setLastTargetFolderId: () => {
        canceledWrites++;
      },
      pickNotebook: async () => null,
    });
    assert(
      pickedCanceled === null &&
        canceledWrites === 0 &&
        storedLastId === "picked-123",
      "Cancelled picker should return null without updating lastTargetFolderId",
    );

    // 5c. ask mode returning empty folderId materializes normalized path via ensureTarget
    const storeB = new FakeJoplinStore();
    let typedLastId = "";
    const pickedNewPath = await resolveExportTarget({
      store: storeB,
      settings: makeBaseSettings({ exportLocationMode: "ask" }),
      getLastTargetFolderId: () => "",
      setLastTargetFolderId: (id) => {
        typedLastId = id;
      },
      pickNotebook: async () => ({ folderId: "", path: "Papers/2026" }),
    });
    assertDeepEqual(
      storeB.folderChainCalls,
      [["Zotero", "Papers", "2026"]],
      "Empty folderId from picker should materialize normalized segments once",
    );
    assert(
      pickedNewPath?.path === "Zotero/Papers/2026" &&
        Boolean(pickedNewPath.folderId) &&
        typedLastId === pickedNewPath.folderId,
      "Empty folderId from picker should return materialized folder and persist lastTargetFolderId",
    );

    // 5d. default mode (fixed path) bypasses picker and resolves target
    const storeC = new FakeJoplinStore();
    let pickerCalledInDefault = false;
    let defaultLastId = "";
    const defaultFixed = await resolveExportTarget({
      store: storeC,
      settings: makeBaseSettings({
        exportLocationMode: "default",
        defaultLocationSource: "fixed",
        notebookName: "Course/CS101",
      }),
      setLastTargetFolderId: (id) => {
        defaultLastId = id;
      },
      pickNotebook: async () => {
        pickerCalledInDefault = true;
        return null;
      },
    });
    assert(
      !pickerCalledInDefault &&
        defaultFixed?.path === "Zotero/Course/CS101" &&
        defaultLastId === defaultFixed.folderId,
      "default mode should bypass picker and resolve configured fixed path",
    );
    assertDeepEqual(
      storeC.folderChainCalls,
      [["Zotero", "Course", "CS101"]],
      "default fixed mode should make a single ensureFolderChain call",
    );

    // 5e. default mode (collections) resolves current Zotero collection
    installFakeZotero({
      selectedCollections: [1],
      collections: [{ id: 1, key: "C9", name: "Thesis", libraryID: 1 }],
      libraries: new Map([[1, { libraryType: "user" }]]),
    });
    const storeD = new FakeJoplinStore();
    const defaultCollection = await resolveExportTarget({
      store: storeD,
      settings: makeBaseSettings({
        exportLocationMode: "default",
        defaultLocationSource: "collections",
      }),
      setLastTargetFolderId: () => {},
    });
    assert(
      defaultCollection?.path === "Zotero/Thesis" &&
        storeD.collectionFolderCalls.length === 1 &&
        storeD.collectionFolderCalls[0].key === "C9",
      "default collections mode should create/reuse collection folder",
    );

    // 5f. collections captured from the menu's window win over the main window,
    // which may be a different one by the time Joplin has answered
    installFakeZotero({
      selectedCollections: [1],
      collections: [
        { id: 1, key: "C9", name: "Thesis", libraryID: 1 },
        { id: 2, key: "D4", name: "Other window", libraryID: 1 },
      ],
      libraries: new Map([[1, { libraryType: "user" }]]),
    });
    const otherWindow = {
      ZoteroPane: { getSelectedCollections: () => [2] },
    } as unknown as Window;
    const captured = await resolveExportTarget({
      store: new FakeJoplinStore(),
      settings: makeBaseSettings({
        exportLocationMode: "default",
        defaultLocationSource: "collections",
      }),
      selectedCollectionIDs: getSelectedCollectionIDs(otherWindow),
      setLastTargetFolderId: () => {},
    });
    assert(
      captured?.path === "Zotero/Other window",
      "captured collections should take precedence over the main window",
    );

    // 5g. a window without a library view has no selected collections
    const noLibraryView = {
      ZoteroPane: {
        getSelectedCollections: () => {
          throw new TypeError("this.collectionsView is null");
        },
      },
    } as unknown as Window;
    assertDeepEqual(
      getSelectedCollectionIDs(noLibraryView),
      [],
      "window without a library view should yield no collections",
    );
  }

  // 6. preferenceScript state transitions & chooser button recovery
  {
    const prefs = new Map<string, unknown>([
      [`${config.prefsPrefix}.exportLocationMode`, "default"],
      [`${config.prefsPrefix}.defaultLocationSource`, "fixed"],
      [`${config.prefsPrefix}.notebookName`, "Zotero/Initial"],
      [`${config.prefsPrefix}.joplinBaseUrl`, "http://127.0.0.1:41184"],
      [`${config.prefsPrefix}.joplinToken`, "pref-token"],
    ]);
    installFakeZotero({ prefs });

    const { window, elements } = createFakePrefsDocument();
    elements.notebookName.value = "Zotero/Initial";

    let pickerResult: { folderId: string; path: string } | null = null;
    let pickerError: Error | null = null;
    let connectError: Error | null = null;
    const fakePrefStore = new FakeJoplinStore();

    await registerPrefsScripts(window, {
      connectJoplin: async () => {
        if (connectError) throw connectError;
        await fakePrefStore.ping();
        return fakePrefStore;
      },
      pickNotebook: async () => {
        if (pickerError) throw pickerError;
        return pickerResult;
      },
    });

    // Initial state: mode=default, source=fixed
    assert(
      elements.modeDefault.checked === true &&
        elements.modeAsk.checked === false &&
        elements.defaultLocationSourceGroup.value === "fixed" &&
        elements.defaultLocationSourceGroup.disabled === false &&
        elements.notebookName.disabled === false &&
        elements.chooseNotebook.disabled === false &&
        elements.defaultLocationBox.style.opacity === "1" &&
        elements.defaultNotebookBox.style.opacity === "1" &&
        elements.collectionsHelp.style.opacity === "0.55",
      "Initial preferences state mismatch for default/fixed",
    );

    // Switch to mode=ask
    await elements.modeAsk.dispatch("change");
    assert(
      prefs.get(`${config.prefsPrefix}.exportLocationMode`) === "ask" &&
        elements.modeAsk.checked === true &&
        elements.modeDefault.checked === false &&
        elements.defaultLocationSourceGroup.disabled === true &&
        elements.notebookName.disabled === true &&
        elements.chooseNotebook.disabled === true &&
        elements.defaultLocationBox.style.opacity === "0.55",
      "Switching to ask mode should disable default location controls",
    );

    // Switch back to mode=default, then source=collections
    await elements.modeDefault.dispatch("change");
    elements.defaultLocationSourceGroup.value = "collections";
    await elements.sourceCollections.dispatch("change");
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert(
      prefs.get(`${config.prefsPrefix}.defaultLocationSource`) ===
        "collections" &&
        elements.notebookName.disabled === true &&
        elements.chooseNotebook.disabled === true &&
        elements.defaultNotebookBox.style.opacity === "0.55" &&
        elements.collectionsHelp.style.opacity === "1",
      "Switching to collections source should disable notebook input/button and highlight collectionsHelp",
    );

    // Switch back to source=fixed
    elements.defaultLocationSourceGroup.value = "fixed";
    await elements.sourceFixed.dispatch("change");
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert(
      prefs.get(`${config.prefsPrefix}.defaultLocationSource`) === "fixed" &&
        elements.notebookName.disabled === false &&
        elements.chooseNotebook.disabled === false &&
        elements.defaultNotebookBox.style.opacity === "1",
      "Switching back to fixed source should re-enable chooseNotebook",
    );

    // Chooser selecting ROOT_NOTEBOOK normalizes to ""
    pickerResult = { folderId: "root-id", path: ROOT_NOTEBOOK };
    await elements.chooseNotebook.dispatch("click");
    assert(
      prefs.get(`${config.prefsPrefix}.notebookName`) === "" &&
        elements.notebookName.value === "" &&
        elements.chooseNotebook.disabled === false,
      "Choosing Zotero root should normalize notebookName to empty string and re-enable button",
    );

    // Chooser selecting subpath stores subpath
    pickerResult = { folderId: "sub-id", path: "Zotero/Papers" };
    await elements.chooseNotebook.dispatch("click");
    assert(
      prefs.get(`${config.prefsPrefix}.notebookName`) === "Zotero/Papers" &&
        elements.notebookName.value === "Zotero/Papers" &&
        elements.chooseNotebook.disabled === false,
      "Choosing subpath should update notebookName pref and input value",
    );

    // Chooser cancel preserves existing value and resets disabled
    pickerResult = null;
    await elements.chooseNotebook.dispatch("click");
    assert(
      prefs.get(`${config.prefsPrefix}.notebookName`) === "Zotero/Papers" &&
        elements.notebookName.value === "Zotero/Papers" &&
        elements.chooseNotebook.disabled === false,
      "Canceling chooser should preserve notebookName and restore button.disabled = false",
    );

    // Chooser error resets button.disabled = false and sets error status
    pickerError = new Error("dialog crashed");
    await elements.chooseNotebook.dispatch("click");
    assert(
      elements.chooseNotebook.disabled === false &&
        elements.notebookStatus.style.color === "red" &&
        elements.notebookStatus
          .getAttribute("title")
          ?.includes("dialog crashed"),
      "Chooser error must restore button.disabled = false and report error status",
    );
    pickerError = null;

    // Test connection success & failure both restore button.disabled = false
    await elements.testConnection.dispatch("click");
    assert(
      elements.testConnection.disabled === false &&
        elements.connectionStatus.style.color === "green" &&
        elements.connectionStatus.textContent === "Connected",
      "Test connection success should show green Connected and re-enable button",
    );

    connectError = new Error("bad token");
    await elements.testConnection.dispatch("click");
    assert(
      elements.testConnection.disabled === false &&
        elements.connectionStatus.style.color === "red" &&
        elements.connectionStatus.getAttribute("title")?.includes("bad token"),
      "Test connection failure should show red error and re-enable button",
    );
  }
} finally {
  (globalThis as any).Zotero = prevZotero;
}

console.log("target resolution test: OK");
