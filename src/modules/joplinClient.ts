import {
  JoplinFolderListing,
  JoplinNotebookEntry,
  JoplinNoteInput,
  JoplinNoteRecord,
  JoplinNoteUpdate,
  JoplinStore,
  JoplinTagRecord,
  PluginSettings,
} from "./types";

interface RequestOptions {
  body?: any;
  query?: Record<string, string | number | boolean | undefined>;
  allow404?: boolean;
  responseType?: "json" | "text";
}

interface DecodedDataUri {
  mime: string;
  bytes: Uint8Array;
}

function decodeBase64(input: string): Uint8Array {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Int16Array(256).fill(-1);
  for (let i = 0; i < alphabet.length; i++) {
    lookup[alphabet.charCodeAt(i)] = i;
  }

  const clean = input.replace(/[^A-Za-z0-9+/=]/g, "");
  let padding = 0;
  if (clean.endsWith("==")) padding = 2;
  else if (clean.endsWith("=")) padding = 1;

  const outLength = Math.floor((clean.length * 3) / 4) - padding;
  const out = new Uint8Array(Math.max(0, outLength));
  let outPos = 0;

  for (let i = 0; i < clean.length; i += 4) {
    const a = lookup[clean.charCodeAt(i)] ?? 0;
    const b = lookup[clean.charCodeAt(i + 1)] ?? 0;
    const c = lookup[clean.charCodeAt(i + 2)] ?? 0;
    const d = lookup[clean.charCodeAt(i + 3)] ?? 0;
    const n = (a << 18) | (b << 12) | ((c & 63) << 6) | (d & 63);
    if (outPos < out.length) out[outPos++] = (n >> 16) & 0xff;
    if (outPos < out.length) out[outPos++] = (n >> 8) & 0xff;
    if (outPos < out.length) out[outPos++] = n & 0xff;
  }

  return out;
}

function utf8Encode(text: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text);
  }
  const escaped = unescape(encodeURIComponent(text));
  const out = new Uint8Array(escaped.length);
  for (let i = 0; i < escaped.length; i++) {
    out[i] = escaped.charCodeAt(i);
  }
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function decodeDataUri(dataUri: string): DecodedDataUri {
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(dataUri);
  if (!match) {
    throw new Error("Invalid image data URI");
  }
  const mime = match[1] || "image/png";
  const isBase64 = !!match[2];
  const payload = match[3];
  return {
    mime,
    bytes: isBase64
      ? decodeBase64(payload)
      : utf8Encode(decodeURIComponent(payload)),
  };
}

function buildMultipartBody(
  boundary: string,
  props: Record<string, unknown>,
  filename: string,
  mime: string,
  bytes: Uint8Array,
): Uint8Array {
  const safeFilename = filename.replace(/["\r\n]/g, "_");
  const head = utf8Encode(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="props"\r\n` +
      `Content-Type: application/json\r\n\r\n` +
      `${JSON.stringify(props)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="data"; filename="${safeFilename}"\r\n` +
      `Content-Type: ${mime}\r\n\r\n`,
  );
  const tail = utf8Encode(`\r\n--${boundary}--\r\n`);
  return concatBytes([head, bytes, tail]);
}

function normalizeBaseUrl(url: string): string {
  let base = String(url || "").trim();
  if (!base) base = "http://127.0.0.1:41184";
  if (!/^https?:\/\//i.test(base)) {
    base = `http://${base}`;
  }
  return base.replace(/\/+$/, "");
}

interface FolderRecord {
  id: string;
  title: string;
  parent_id: string;
  user_data: string;
}

function collectionUserData(libraryID: number, key: string): string {
  return JSON.stringify({
    "zotero-joplin-collection": { libraryID, key },
  });
}

function parseCollectionUserData(
  value: string,
): { libraryID: number; key: string } | null {
  try {
    const parsed = JSON.parse(String(value || ""));
    const data = parsed?.["zotero-joplin-collection"];
    if (data && data.libraryID !== undefined && data.key) {
      return {
        libraryID: Number(data.libraryID),
        key: String(data.key),
      };
    }
  } catch {
    // Not a collection folder.
  }
  return null;
}

export class JoplinClient implements JoplinStore {
  private baseUrl: string;
  private token: string;
  private folderRecords: FolderRecord[] | null = null;
  private collectionFolderIndex: Map<string, FolderRecord> | null = null;

  constructor(settings: PluginSettings) {
    this.baseUrl = normalizeBaseUrl(settings.joplinBaseUrl);
    this.token = String(settings.joplinToken || "").trim();
  }

  private buildUrl(path: string, query?: RequestOptions["query"]): string {
    const url = new URL(path.replace(/^\/+/, ""), `${this.baseUrl}/`);
    if (this.token) {
      url.searchParams.set("token", this.token);
    }
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== "") {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url.toString();
  }

  private invalidateFolderCache(): void {
    this.folderRecords = null;
    this.collectionFolderIndex = null;
  }

  private async request(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<{ status: number; data: any; text: string }> {
    const url = this.buildUrl(path, options.query);
    const headers: Record<string, string> = {};
    let body: string | undefined;
    if (options.body !== undefined) {
      body = JSON.stringify(options.body);
      headers["Content-Type"] = "application/json";
    }

    const xhr = await Zotero.HTTP.request(method, url, {
      body,
      headers,
      responseType: options.responseType || "json",
      successCodes: false,
      timeout: 30000,
    } as any);

    const status = Number(xhr.status || 0);
    const response = (xhr as any).response ?? null;
    let text = "";
    try {
      text = String(xhr.responseText || "");
    } catch {
      // responseText is not available for responseType="json" in some engines.
    }
    if (status === 404 && options.allow404) {
      return { status, data: null, text };
    }
    if (status < 200 || status >= 300) {
      let detail = typeof response?.error === "string" ? response.error : text;
      if (detail === text && text) {
        try {
          detail = JSON.parse(text).error || text;
        } catch {
          // Keep raw text.
        }
      } else if (!detail && response && typeof response === "object") {
        try {
          detail = JSON.stringify(response);
        } catch {
          // Ignore non-serializable response.
        }
      }
      throw new Error(
        `Joplin API ${method} ${path} failed (HTTP ${status})${
          detail ? `: ${detail}` : ""
        }`,
      );
    }
    return { status, data: response, text };
  }

  async ping(): Promise<void> {
    const result = await this.request("GET", "/ping", {
      responseType: "text",
    });
    const body =
      result.text || (typeof result.data === "string" ? result.data : "");
    if (!body.includes("JoplinClipperServer")) {
      throw new Error(
        "Target URL is not a Joplin Web Clipper service. Please check the URL and port.",
      );
    }
  }

  async getNote(noteId: string): Promise<JoplinNoteRecord | null> {
    const result = await this.request("GET", `/notes/${noteId}`, {
      query: {
        fields: "id,title,body,parent_id,updated_time,deleted_time,is_conflict",
      },
      allow404: true,
    });
    return result.status === 404 ? null : result.data;
  }

  async createNote(note: JoplinNoteInput): Promise<any> {
    const result = await this.request("POST", "/notes", {
      body: note,
    });
    return result.data;
  }

  async updateNote(noteId: string, fields: JoplinNoteUpdate): Promise<any> {
    const result = await this.request("PUT", `/notes/${noteId}`, {
      body: fields,
    });
    return result.data;
  }

  /**
   * Fetch all notes (including trash and conflict copies) with just the
   * fields needed to build the Zotero -> Joplin note index.
   */
  async listAllNotesForSync(): Promise<JoplinNoteRecord[]> {
    const notes: any[] = [];
    let page = 1;

    while (true) {
      const result = await this.request("GET", "/notes", {
        query: {
          fields:
            "id,user_data,is_conflict,deleted_time,created_time,parent_id,title",
          include_deleted: 1,
          include_conflicts: 1,
          page,
          limit: 100,
        },
      });
      const items: any[] = Array.isArray(result.data?.items)
        ? result.data.items
        : [];
      notes.push(...items);
      if (!result.data?.has_more || !items.length) break;
      page++;
      if (page > 1000) break;
    }

    return notes;
  }

  private async createFolder(folder: {
    id?: string;
    title: string;
    parent_id?: string;
    user_data?: string;
  }): Promise<any> {
    const result = await this.request("POST", "/folders", {
      body: folder,
    });
    this.invalidateFolderCache();
    return result.data;
  }

  private async updateFolder(
    folderId: string,
    fields: {
      title?: string;
      parent_id?: string;
      user_data?: string;
    },
  ): Promise<any> {
    const result = await this.request("PUT", `/folders/${folderId}`, {
      body: fields,
    });
    this.invalidateFolderCache();
    return result.data;
  }

  private async findFolderByTitle(
    title: string,
    parentId?: string,
  ): Promise<any | null> {
    const trimmed = String(title || "").trim();
    if (!trimmed) return null;
    const wantParent = String(parentId ?? "");

    // Prefer the full folder list over /search: exact matching is reliable
    // even for titles containing "/" or wildcard characters.
    try {
      const records = await this.getFolderRecords();
      const match = records.find(
        (record) => record.title === trimmed && record.parent_id === wantParent,
      );
      return match
        ? {
            id: match.id,
            title: match.title,
            parent_id: match.parent_id,
          }
        : null;
    } catch {
      // Fall back to /search below.
    }

    const result = await this.request("GET", "/search", {
      query: {
        query: trimmed,
        type: "folder",
        fields: "id,title,parent_id",
      },
    });
    const items: any[] = Array.isArray(result.data?.items)
      ? result.data.items
      : [];
    return (
      items.find(
        (item) =>
          item.title === trimmed && String(item.parent_id || "") === wantParent,
      ) || null
    );
  }

  private normalizeFolderRecords(data: any): FolderRecord[] {
    const roots: any[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.items)
        ? data.items
        : [];

    const records: FolderRecord[] = [];
    const seen = new Set<string>();
    const walk = (nodes: any[], parentId: string) => {
      for (const node of nodes) {
        const id = String(node?.id || "");
        if (!id || seen.has(id)) continue;
        seen.add(id);

        records.push({
          id,
          title: String(node?.title || ""),
          parent_id: String(node?.parent_id || parentId || ""),
          user_data: String(node?.user_data || ""),
        });

        if (Array.isArray(node?.children)) {
          walk(node.children, id);
        }
      }
    };
    walk(roots, "");
    return records;
  }

  /**
   * Return the Zotero root notebook and all of its descendants.
   */
  async listNotebooksUnderRoot(
    rootTitle = "Zotero",
  ): Promise<JoplinFolderListing> {
    const records = await this.getFolderRecords();
    const root = records.find(
      (record) => record.title === rootTitle && !record.parent_id,
    );
    if (!root) return { rootId: "", items: [] };

    const children = new Map<string, FolderRecord[]>();
    for (const record of records) {
      if (!record.parent_id) continue;
      const list = children.get(record.parent_id) || [];
      list.push(record);
      children.set(record.parent_id, list);
    }
    for (const list of children.values()) {
      list.sort((a, b) => a.title.localeCompare(b.title));
    }

    const items: JoplinNotebookEntry[] = [];
    const visited = new Set<string>();
    const walk = (record: FolderRecord, path: string) => {
      if (visited.has(record.id)) return;
      visited.add(record.id);
      items.push({
        id: record.id,
        title: record.title,
        path,
        parentId: record.parent_id,
      });
      for (const child of children.get(record.id) || []) {
        walk(child, `${path}/${child.title}`);
      }
    };
    walk(root, root.title);

    return { rootId: root.id, items };
  }

  private async getFolderRecords(): Promise<FolderRecord[]> {
    if (this.folderRecords) return this.folderRecords;

    const rawItems: any[] = [];
    let page = 1;

    while (true) {
      const result = await this.request("GET", "/folders", {
        query: {
          fields: "id,title,parent_id,user_data",
          page,
          limit: 100,
        },
      });
      if (Array.isArray(result.data)) {
        rawItems.push(...result.data);
        break;
      }
      const items: any[] = Array.isArray(result.data?.items)
        ? result.data.items
        : [];
      rawItems.push(...items);
      if (!result.data?.has_more || !items.length) break;
      page++;
      if (page > 1000) break;
    }

    this.folderRecords = this.normalizeFolderRecords(rawItems);
    return this.folderRecords;
  }

  private async getCollectionFolderIndex(): Promise<Map<string, FolderRecord>> {
    if (this.collectionFolderIndex) return this.collectionFolderIndex;

    const index = new Map<string, FolderRecord>();
    for (const record of await this.getFolderRecords()) {
      const parsed = parseCollectionUserData(record.user_data);
      if (parsed) {
        index.set(`${parsed.libraryID}:${parsed.key}`, record);
      }
    }

    this.collectionFolderIndex = index;
    return index;
  }

  /**
   * Find or create the Joplin folder for a Zotero collection, keyed by
   * libraryID + collection key in Joplin folder user_data. Renames and moves
   * update the existing folder instead of creating a duplicate.
   */
  async ensureCollectionFolder(
    parentId: string,
    libraryID: number,
    key: string,
    title: string,
  ): Promise<string> {
    const index = await this.getCollectionFolderIndex();
    const mapKey = `${libraryID}:${key}`;
    const record = index.get(mapKey);

    if (!record) {
      // Migration path for folders created before collection user_data existed.
      const byTitle = await this.findFolderByTitle(title, parentId);
      if (byTitle) {
        const userData = collectionUserData(libraryID, key);
        try {
          await this.updateFolder(String(byTitle.id), {
            title,
            parent_id: parentId,
            user_data: userData,
          });
        } catch {
          // Older Joplin versions may reject user_data on PUT; the folder is
          // still usable via the title/parent fallback.
          await this.updateFolder(String(byTitle.id), {
            title,
            parent_id: parentId,
          });
        }
        return String(byTitle.id);
      }

      let created: any;
      const userData = collectionUserData(libraryID, key);
      try {
        created = await this.createFolder({
          title,
          parent_id: parentId,
          user_data: userData,
        });
      } catch {
        created = await this.createFolder({
          title,
          parent_id: parentId,
        });
      }
      if (!created?.id) {
        throw new Error(`Failed to create Joplin notebook: ${title}`);
      }
      return String(created.id);
    }

    const updates: { title?: string; parent_id?: string } = {};
    if (record.title !== title) updates.title = title;
    if (record.parent_id !== parentId) updates.parent_id = parentId;

    if (updates.title !== undefined || updates.parent_id !== undefined) {
      await this.updateFolder(record.id, updates);
    }

    return record.id;
  }

  /**
   * Ensure a chain of folders exists, using parent IDs rather than a
   * slash-separated path. This handles collection names containing "/".
   */
  async ensureFolderChain(titles: string[]): Promise<string> {
    if (!titles.length) {
      throw new Error("No Joplin folder path provided");
    }

    let parentId: string | undefined;
    for (const rawTitle of titles) {
      const title = String(rawTitle || "").trim();
      if (!title) continue;

      let folder = await this.findFolderByTitle(title, parentId);
      if (!folder) {
        folder = await this.createFolder({
          title,
          parent_id: parentId,
        });
      }
      if (!folder?.id) {
        throw new Error(`Failed to create Joplin notebook: ${title}`);
      }
      parentId = String(folder.id);
    }

    if (!parentId) {
      throw new Error("No Joplin folder path provided");
    }
    return parentId;
  }

  private async findTag(title: string): Promise<any | null> {
    const trimmed = String(title || "").trim();
    if (!trimmed) return null;

    const result = await this.request("GET", "/search", {
      query: {
        query: trimmed,
        type: "tag",
        fields: "id,title",
      },
    });
    const items: any[] = Array.isArray(result.data?.items)
      ? result.data.items
      : [];
    return items.find((item) => item.title === trimmed) || null;
  }

  async ensureTag(title: string): Promise<string | undefined> {
    const trimmed = String(title || "").trim();
    if (!trimmed) return undefined;

    const existing = await this.findTag(trimmed);
    if (existing) return existing.id;

    const result = await this.request("POST", "/tags", {
      body: { title: trimmed },
    });
    return result.data?.id;
  }

  async addTagToNote(tagId: string, noteId: string): Promise<void> {
    try {
      await this.request("POST", `/tags/${tagId}/notes`, {
        body: { id: noteId },
      });
    } catch {
      // The tag may already be attached, or the note may be temporarily
      // unavailable. Tagging is non-critical, so don't fail the sync.
    }
  }

  async listNoteTags(noteId: string): Promise<JoplinTagRecord[]> {
    const out: JoplinTagRecord[] = [];
    let page = 1;
    for (;;) {
      const result = await this.request("GET", `/notes/${noteId}/tags`, {
        query: { fields: "id,title", page, limit: 100 },
      });
      const items: any[] = Array.isArray(result.data?.items)
        ? result.data.items
        : [];
      for (const item of items) {
        const id = String(item?.id || "");
        if (!id) continue;
        out.push({ id, title: String(item?.title || "") });
      }
      if (!result.data?.has_more || !items.length) break;
      page++;
      if (page > 1000) break;
    }
    return out;
  }

  async removeTagFromNote(tagId: string, noteId: string): Promise<void> {
    try {
      await this.request("DELETE", `/tags/${tagId}/notes/${noteId}`, {
        responseType: "text",
      });
    } catch {
      // Tag removal is non-critical; leave the old tag if the API rejects it.
    }
  }

  async uploadImage(dataUri: string, title: string): Promise<string> {
    const { mime, bytes } = decodeDataUri(dataUri);
    const boundary = `----ZoteroJoplin${Date.now().toString(
      16,
    )}${Math.random().toString(16).slice(2)}`;
    const body = buildMultipartBody(boundary, { title }, title, mime, bytes);
    const url = this.buildUrl("/resources");

    const xhr = await Zotero.HTTP.request("POST", url, {
      body,
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
      },
      responseType: "json",
      successCodes: false,
      timeout: 60000,
    } as any);

    const status = Number(xhr.status || 0);
    let data: any = (xhr as any).response;
    let text = "";
    try {
      text = String(xhr.responseText || "");
    } catch {
      // responseText is not available for responseType="json".
    }
    if (!data && text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (status < 200 || status >= 300) {
      const detail = data?.error || text || "";
      throw new Error(
        `Failed to upload image (HTTP ${status})${detail ? `: ${detail}` : ""}`,
      );
    }
    if (!data?.id) {
      throw new Error("Joplin did not return a resource id");
    }
    return String(data.id);
  }
}
