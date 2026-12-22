import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import { JoplinClient } from "../src/modules/joplinClient";
import { JoplinStore, PluginSettings } from "../src/modules/types";

interface MockState {
  notes: Map<string, any>;
  folders: Map<string, any>;
  tags: Map<string, any>;
  noteTags: Map<string, Set<string>>;
  folderCounter: number;
  tagCounter: number;
  pingBody: string;
  rejectFolderUserData: boolean;
  forcedError: {
    method?: string;
    path: string;
    status: number;
    body?: any;
    text?: string;
  } | null;
  folderListRequests: number;
}

function createMockState(): MockState {
  return {
    notes: new Map(),
    folders: new Map(),
    tags: new Map(),
    noteTags: new Map(),
    folderCounter: 1,
    tagCounter: 1,
    pingBody: "JoplinClipperServer",
    rejectFolderUserData: false,
    forcedError: null,
    folderListRequests: 0,
  };
}

function paginate<T>(items: T[], url: URL): { items: T[]; has_more: boolean } {
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const limit = Math.max(1, Number(url.searchParams.get("limit") || 100));
  const start = (page - 1) * limit;
  const end = start + limit;
  return {
    items: items.slice(start, end),
    has_more: end < items.length,
  };
}

function createServer(state: MockState): http.Server {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    let body: any;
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

    if (
      state.forcedError &&
      url.pathname === state.forcedError.path &&
      (!state.forcedError.method || req.method === state.forcedError.method)
    ) {
      const err = state.forcedError;
      return send(err.status, err.body, err.text);
    }

    if (url.pathname === "/ping") {
      return send(200, undefined, state.pingBody);
    }

    if (url.pathname === "/search") {
      const type = url.searchParams.get("type");
      const query = String(url.searchParams.get("query") || "");
      const source =
        type === "folder"
          ? [...state.folders.values()]
          : type === "tag"
            ? [...state.tags.values()]
            : [];
      const items = query
        ? source.filter((entry) => String(entry.title || "").includes(query))
        : source;
      return send(200, { items, has_more: false });
    }

    if (url.pathname === "/folders" && req.method === "POST") {
      if (state.rejectFolderUserData && body?.user_data !== undefined) {
        return send(400, { error: "Invalid field: user_data" });
      }
      const folder = {
        id: body.id || `folder${state.folderCounter++}`,
        title: body.title,
        parent_id: body.parent_id || "",
        user_data: body.user_data || "",
      };
      state.folders.set(folder.id, folder);
      return send(200, folder);
    }

    if (url.pathname === "/folders" && req.method === "GET") {
      state.folderListRequests++;
      if (url.searchParams.get("as_tree") === "1") {
        const build = (parentId: string): any[] =>
          [...state.folders.values()]
            .filter((folder) => (folder.parent_id || "") === parentId)
            .map((folder) => ({
              ...folder,
              children: build(folder.id),
            }));
        return send(200, build(""));
      }
      return send(200, paginate([...state.folders.values()], url));
    }

    if (url.pathname.startsWith("/folders/")) {
      const id = url.pathname.split("/")[2];
      if (req.method === "GET") {
        const folder = state.folders.get(id);
        return folder ? send(200, folder) : send(404, { error: "not found" });
      }
      if (req.method === "PUT") {
        if (state.rejectFolderUserData && body?.user_data !== undefined) {
          return send(400, { error: "Invalid field: user_data" });
        }
        const folder = state.folders.get(id);
        if (!folder) return send(404, { error: "not found" });
        Object.assign(folder, body);
        return send(200, folder);
      }
    }

    if (url.pathname === "/notes" && req.method === "GET") {
      const all = [...state.notes.values()].map((note) => ({
        id: note.id,
        user_data: note.user_data || "",
        is_conflict: 0,
        deleted_time: 0,
        created_time: 0,
        parent_id: note.parent_id || "",
        title: note.title,
      }));
      return send(200, paginate(all, url));
    }

    if (url.pathname === "/notes" && req.method === "POST") {
      state.notes.set(body.id, { ...body });
      return send(200, state.notes.get(body.id));
    }

    if (/^\/notes\/[^/]+\/tags$/.test(url.pathname) && req.method === "GET") {
      const noteId = url.pathname.split("/")[2];
      const tagIds = [...(state.noteTags.get(noteId) || new Set<string>())];
      const items = tagIds
        .map((id) => state.tags.get(id))
        .filter(Boolean)
        .map((tag) => ({ id: tag.id, title: tag.title }));
      return send(200, paginate(items, url));
    }

    if (url.pathname.startsWith("/notes/")) {
      const id = url.pathname.split("/")[2];
      if (req.method === "GET") {
        const note = state.notes.get(id);
        return note ? send(200, note) : send(404, { error: "not found" });
      }
      if (req.method === "PUT") {
        const note = state.notes.get(id);
        if (!note) return send(404, { error: "not found" });
        Object.assign(note, body);
        return send(200, note);
      }
    }

    if (url.pathname === "/tags" && req.method === "POST") {
      const tag = { id: `tag${state.tagCounter++}`, title: body.title };
      state.tags.set(tag.id, tag);
      return send(200, tag);
    }

    if (/^\/tags\/[^/]+\/notes$/.test(url.pathname) && req.method === "POST") {
      const tagId = url.pathname.split("/")[2];
      const noteId = String(body?.id || "");
      if (!state.noteTags.has(noteId)) state.noteTags.set(noteId, new Set());
      state.noteTags.get(noteId)!.add(tagId);
      return send(200, {});
    }

    if (
      /^\/tags\/[^/]+\/notes\/[^/]+$/.test(url.pathname) &&
      req.method === "DELETE"
    ) {
      const parts = url.pathname.split("/");
      const tagId = parts[2];
      const noteId = parts[4];
      state.noteTags.get(noteId)?.delete(tagId);
      return send(200, {});
    }

    if (url.pathname === "/resources" && req.method === "POST") {
      const contentType = String(req.headers["content-type"] || "");
      if (!contentType.startsWith("multipart/form-data; boundary=")) {
        return send(400, { error: `bad content type: ${contentType}` });
      }
      if (
        !raw.includes('name="props"') ||
        !raw.includes('name="data"') ||
        !raw.includes("PNG")
      ) {
        return send(400, { error: "bad multipart body" });
      }
      return send(200, {
        id: "resource1",
        title: "test.png",
        mime: "image/png",
      });
    }

    return send(404, { error: "unknown" });
  });
}

function installZoteroHttpMock() {
  (globalThis as any).Zotero = {
    HTTP: {
      request: async (method: string, url: string, options: any) => {
        const response = await fetch(url, {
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
        return {
          status: response.status,
          response: data,
          responseText: options?.responseType === "json" ? "" : text,
        };
      },
    },
  };
}

function makeSettings(port: number): PluginSettings {
  return {
    joplinBaseUrl: `http://127.0.0.1:${port}`,
    joplinToken: "test-token",
    notebookName: "Zotero",
    exportLocationMode: "default",
    defaultLocationSource: "fixed",
    includeImages: true,
    includeAbstract: false,
    includeTags: true,
  };
}

const state = createMockState();
const server = createServer(state);
installZoteroHttpMock();

await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

try {
  const { port } = server.address() as AddressInfo;
  assert.ok(port > 0, "ephemeral port should be assigned");
  const settings = makeSettings(port);
  const store: JoplinStore = new JoplinClient(settings);

  // 1. Ping validation (valid + invalid)
  await store.ping();
  state.pingBody = "SomethingElse";
  await assert.rejects(() => store.ping(), /not a Joplin Web Clipper service/i);
  state.pingBody = "JoplinClipperServer";

  // 2. Non-2xx JSON and plain-text error parsing
  state.forcedError = {
    method: "GET",
    path: "/notes/err-json",
    status: 403,
    body: { error: "Forbidden token" },
  };
  await assert.rejects(
    () => store.getNote("err-json"),
    /HTTP 403\): Forbidden token/,
  );

  state.forcedError = {
    method: "GET",
    path: "/ping",
    status: 502,
    text: "Bad Gateway",
  };
  await assert.rejects(() => store.ping(), /HTTP 502\): Bad Gateway/);
  state.forcedError = null;

  // 3. Folder chain, slash titles, and listNotebooksUnderRoot
  const missingRoot = await store.listNotebooksUnderRoot("MissingRoot");
  assert.deepEqual(missingRoot, { rootId: "", items: [] });

  const rootId = await store.ensureFolderChain(["Zotero"]);
  const papersId = await store.ensureFolderChain(["Zotero", "Papers"]);
  const slashFolderId = await store.ensureFolderChain([
    "Zotero",
    "A/B Collection",
  ]);
  assert.notEqual(papersId, slashFolderId);

  const listing = await store.listNotebooksUnderRoot("Zotero");
  assert.equal(listing.rootId, rootId);
  assert.ok(
    listing.items.some(
      (entry) => entry.id === papersId && entry.path === "Zotero/Papers",
    ),
    "nested folder path should be preserved",
  );
  assert.ok(
    listing.items.some(
      (entry) =>
        entry.id === slashFolderId &&
        entry.title === "A/B Collection" &&
        entry.path === "Zotero/A/B Collection",
    ),
    "folder title containing slash should not be split",
  );

  // 4. ensureCollectionFolder: create, rename, move, pre-existing migration, user_data fallback
  const collectionId = await store.ensureCollectionFolder(
    rootId,
    1,
    "COL1",
    "My Collection",
  );
  const renamedId = await store.ensureCollectionFolder(
    rootId,
    1,
    "COL1",
    "Renamed Collection",
  );
  assert.equal(
    renamedId,
    collectionId,
    "collection folder should be reused after rename",
  );

  const movedId = await store.ensureCollectionFolder(
    papersId,
    1,
    "COL1",
    "Renamed Collection",
  );
  assert.equal(
    movedId,
    collectionId,
    "collection folder should be reused after move",
  );

  const afterMoveListing = await store.listNotebooksUnderRoot("Zotero");
  const movedEntry = afterMoveListing.items.find(
    (entry) => entry.id === collectionId,
  );
  assert.ok(movedEntry, "moved collection folder missing from root listing");
  assert.equal(movedEntry.parentId, papersId);
  assert.equal(movedEntry.path, "Zotero/Papers/Renamed Collection");

  // Migration of a folder created before collection user_data existed
  const legacyFolderId = await store.ensureFolderChain([
    "Zotero",
    "Legacy Collection",
  ]);
  const migratedId = await store.ensureCollectionFolder(
    rootId,
    1,
    "LEGACY1",
    "Legacy Collection",
  );
  assert.equal(
    migratedId,
    legacyFolderId,
    "legacy folder should be migrated in place",
  );

  // Fallback when Joplin rejects user_data on POST and PUT
  state.rejectFolderUserData = true;
  const legacyNoUserDataId = await store.ensureFolderChain([
    "Zotero",
    "Preexisting NoUserData",
  ]);
  const fallbackUpdatedId = await store.ensureCollectionFolder(
    rootId,
    1,
    "NOUD_PUT",
    "Preexisting NoUserData",
  );
  assert.equal(fallbackUpdatedId, legacyNoUserDataId);

  const fallbackCreatedId = await store.ensureCollectionFolder(
    rootId,
    1,
    "NOUD_POST",
    "Created Without UserData",
  );
  assert.ok(
    fallbackCreatedId,
    "collection folder creation should fall back without user_data",
  );
  state.rejectFolderUserData = false;

  // 5. >100 folders: paginated folder fetching without truncation & unified cache
  for (let i = 1; i <= 140; i++) {
    const id = `bulk_${i}`;
    state.folders.set(id, {
      id,
      title: `Bulk ${String(i).padStart(3, "0")}`,
      parent_id: rootId,
      user_data: "",
    });
  }
  const deepCollectionId = "bulk_collection_target";
  state.folders.set(deepCollectionId, {
    id: deepCollectionId,
    title: "Deep Collection",
    parent_id: rootId,
    user_data: JSON.stringify({
      "zotero-joplin-collection": { libraryID: 2, key: "DEEP1" },
    }),
  });

  const freshStore: JoplinStore = new JoplinClient(settings);
  const requestsBefore = state.folderListRequests;
  const bigListing = await freshStore.listNotebooksUnderRoot("Zotero");
  assert.ok(
    bigListing.items.length >= 145,
    `expected >=145 folders under root, got ${bigListing.items.length}`,
  );
  assert.ok(
    bigListing.items.some((entry) => entry.id === deepCollectionId),
    "folder past 100-item page boundary should be present",
  );

  // ensureCollectionFolder on the same client should reuse the cached complete folder list
  const requestsAfterList = state.folderListRequests;
  assert.ok(
    requestsAfterList - requestsBefore >= 2,
    "should have fetched multiple folder pages",
  );
  const matchedDeepId = await freshStore.ensureCollectionFolder(
    rootId,
    2,
    "DEEP1",
    "Deep Collection",
  );
  assert.equal(matchedDeepId, deepCollectionId);
  assert.equal(
    state.folderListRequests,
    requestsAfterList,
    "ensureCollectionFolder should reuse cached folder records from listNotebooksUnderRoot",
  );

  // Cache invalidation: creating a folder via ensureFolderChain should be visible in subsequent listNotebooksUnderRoot
  const postCacheFolderId = await freshStore.ensureFolderChain([
    "Zotero",
    "PostCache",
  ]);
  const refreshedListing = await freshStore.listNotebooksUnderRoot("Zotero");
  assert.ok(
    refreshedListing.items.some((entry) => entry.id === postCacheFolderId),
    "newly created folder should appear after cache invalidation",
  );

  // 6. Notes CRUD + paginated listAllNotesForSync (>100 notes)
  const noteId = "0123456789abcdef0123456789abcdef";
  const created = await store.createNote({
    id: noteId,
    title: "Title",
    body: "Body",
    parent_id: rootId,
  });
  assert.equal(created.id, noteId);

  const fetched = await store.getNote(noteId);
  assert.ok(fetched && fetched.title === "Title");

  const userData = JSON.stringify({
    "zotero-joplin": { libraryID: 1, key: "TESTKEY1" },
  });
  await store.updateNote(noteId, { body: "Body 2", user_data: userData });
  const updated = await store.getNote(noteId);
  assert.equal(updated?.body, "Body 2");

  const missing = await store.getNote("ffffffffffffffffffffffffffffffff");
  assert.equal(missing, null);

  for (let i = 1; i <= 125; i++) {
    const bulkId = `note_${String(i).padStart(32 - 5, "0")}`;
    state.notes.set(bulkId, {
      id: bulkId,
      title: `Bulk Note ${i}`,
      body: "Body",
      parent_id: rootId,
      user_data: "",
    });
  }
  const allNotes = await store.listAllNotesForSync();
  assert.equal(allNotes.length, 126);
  const indexed = allNotes.find((note) => note.id === noteId);
  assert.ok(indexed && String(indexed.user_data).includes("TESTKEY1"));

  // 7. Tags + paginated listNoteTags (>100 tags)
  for (let i = 1; i <= 125; i++) {
    const tagId = await store.ensureTag(`tag-${i}`);
    assert.ok(tagId);
    await store.addTagToNote(tagId, noteId);
  }
  const noteTags = await store.listNoteTags(noteId);
  assert.equal(noteTags.length, 125);

  const firstTag = noteTags[0];
  await store.removeTagFromNote(firstTag.id, noteId);
  const remainingTags = await store.listNoteTags(noteId);
  assert.equal(remainingTags.length, 124);
  assert.ok(!remainingTags.some((tag) => tag.id === firstTag.id));

  // 8. Resource image upload
  const png1x1 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";
  const resourceId = await store.uploadImage(
    `data:image/png;base64,${png1x1}`,
    "test.png",
  );
  assert.equal(resourceId, "resource1");

  console.log("JoplinClient mock test: OK");
} finally {
  server.close();
}
