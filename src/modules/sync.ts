import { formatDocumentNote } from "./formatter";
import {
  collectItemData,
  collectSelectedItems,
  collectStandaloneNoteData,
} from "./zoteroData";
import {
  ItemData,
  JoplinNoteRecord,
  JoplinStore,
  JoplinTagRecord,
  PluginSettings,
  SyncSummary,
} from "./types";
import { sha256Hex } from "../utils/hash";
import { t } from "./i18n";
import { logError, logInfo } from "../utils/logger";

const MANAGED_BLOCK_RE =
  /<!-- zotero-joplin:begin[\s\S]*?<!-- zotero-joplin:end -->/;

function paperKey(data: ItemData): string {
  return `${data.libraryID}:${data.key}`;
}

/**
 * Build a unique note ID from the paper identifier plus the current
 * timestamp. The ID is only generated when a note is first created; later
 * exports find the note through its user_data, not by recomputing this ID.
 */
async function generateNoteId(data: ItemData): Promise<string> {
  const value = `${data.libraryID}:${data.key}:${Date.now()}:${Math.random()}`;
  return (await sha256Hex(value)).slice(0, 32);
}

function makeUserData(data: ItemData, trackedTags: string[] = []): string {
  const tags = [
    ...new Set(
      trackedTags.map((tag) => String(tag || "").trim()).filter(Boolean),
    ),
  ];
  return JSON.stringify({
    "zotero-joplin": {
      libraryID: data.libraryID,
      key: data.key,
      tags,
    },
  });
}

/**
 * Extract "libraryID:itemKey" from a note's user_data, or null if the note
 * wasn't created by this plugin.
 */
function parseUserData(value: string): string | null {
  try {
    const parsed = JSON.parse(String(value || ""));
    const data = parsed?.["zotero-joplin"];
    if (data && data.libraryID !== undefined && data.key) {
      return `${data.libraryID}:${data.key}`;
    }
  } catch {
    // Not our user_data.
  }
  return null;
}

/**
 * Tags previously applied by the plugin. They are kept in user_data so a
 * later export can remove tags that are no longer present in Zotero without
 * touching tags the user added manually in Joplin.
 */
function parseUserDataTags(value: string): string[] {
  try {
    const parsed = JSON.parse(String(value || ""));
    const tags = parsed?.["zotero-joplin"]?.tags;
    if (Array.isArray(tags)) {
      return [
        ...new Set(tags.map((tag) => String(tag || "").trim()).filter(Boolean)),
      ];
    }
  } catch {
    // Not our user_data.
  }
  return [];
}

function mergeManagedRegion(
  existingBody: string,
  generatedBlock: string,
): string | null {
  const body = String(existingBody || "");
  if (!MANAGED_BLOCK_RE.test(body)) {
    return null;
  }
  return body.replace(MANAGED_BLOCK_RE, () => generatedBlock.trim());
}

async function legacyLiteratureNoteId(data: ItemData): Promise<string> {
  return (await sha256Hex(`zotero-joplin:${data.libraryID}:${data.key}`)).slice(
    0,
    32,
  );
}

interface ExistingImageResource {
  resourceId: string;
  hash: string;
}

const IMAGE_MARKER_RE =
  /!\[(?:Zotero annotation image|Zotero 注释图片)\]\(:\/([a-f0-9]{32})\)<!-- zotero-joplin-image:([^:\s>]+):([0-9a-f]+) -->/g;

function parseImageResources(body: string): Map<string, ExistingImageResource> {
  const resources = new Map<string, ExistingImageResource>();
  const value = String(body || "");
  let match: RegExpExecArray | null;
  IMAGE_MARKER_RE.lastIndex = 0;
  while ((match = IMAGE_MARKER_RE.exec(value))) {
    resources.set(match[2], {
      resourceId: match[1],
      hash: match[3],
    });
  }
  return resources;
}

async function resolveAnnotationImages(
  store: JoplinStore,
  data: ItemData,
  existingBody = "",
): Promise<Map<string, string>> {
  const imageMarkdownByKey = new Map<string, string>();
  const existingResources = parseImageResources(existingBody);
  const imageAlt = t("doc.imageAlt");

  for (const attachment of data.attachments) {
    for (const annotation of attachment.annotations) {
      if (
        (annotation.type !== "image" && annotation.type !== "ink") ||
        !annotation.imageDataUri
      ) {
        continue;
      }

      const hash = (await sha256Hex(annotation.imageDataUri)).slice(0, 16);
      const cached = existingResources.get(annotation.key);

      if (cached && cached.hash === hash) {
        imageMarkdownByKey.set(
          annotation.key,
          `![${imageAlt}](:/${cached.resourceId})<!-- zotero-joplin-image:${annotation.key}:${hash} -->`,
        );
        continue;
      }

      try {
        const resourceId = await store.uploadImage(
          annotation.imageDataUri,
          `zotero-${data.key}-${annotation.key}.png`,
        );
        imageMarkdownByKey.set(
          annotation.key,
          `![${imageAlt}](:/${resourceId})<!-- zotero-joplin-image:${annotation.key}:${hash} -->`,
        );
      } catch (error) {
        await logError(
          `Image upload failed for item ${data.key}, annotation ${annotation.key}`,
          error,
        );
        imageMarkdownByKey.set(annotation.key, t("error.imageUploadFailed"));
      }
    }
  }
  return imageMarkdownByKey;
}

type UpsertAction = "created" | "updated" | "skipped";

interface UpsertInput {
  id: string;
  title: string;
  managedBlock: string;
  includeStudyNotes: boolean;
  parent_id?: string;
  user_data?: string;
}

function appendStudyNotesSection(markdown: string): string {
  const base = markdown.endsWith("\n") ? markdown : `${markdown}\n`;
  return `${base}\n## ${t("doc.studyNotesHeading")}\n\n${t("doc.studyNotesPlaceholder")}\n`;
}

async function mergeAndUpdate(
  store: JoplinStore,
  input: UpsertInput,
  existing: JoplinNoteRecord,
): Promise<UpsertAction> {
  const merged = mergeManagedRegion(
    String(existing.body || ""),
    input.managedBlock,
  );
  if (merged === null) return "skipped";
  await store.updateNote(input.id, {
    title: input.title,
    body: merged,
    parent_id: input.parent_id,
    user_data: input.user_data,
  });
  return "updated";
}

async function upsertNote(
  store: JoplinStore,
  input: UpsertInput,
  existingNote?: JoplinNoteRecord | null,
): Promise<UpsertAction> {
  const existing =
    existingNote !== undefined ? existingNote : await store.getNote(input.id);
  if (existing) {
    return mergeAndUpdate(store, input, existing);
  }

  const body = input.includeStudyNotes
    ? appendStudyNotesSection(input.managedBlock)
    : input.managedBlock;

  try {
    await store.createNote({
      id: input.id,
      title: input.title,
      body,
      parent_id: input.parent_id,
      user_data: input.user_data,
    });
    if (input.user_data) {
      // Joplin's POST endpoint ignores user_data (it is only copied on PUT).
      try {
        await store.updateNote(input.id, {
          user_data: input.user_data,
        });
      } catch {
        // Retry once; user_data is the lookup key for future exports.
        await store.updateNote(input.id, {
          user_data: input.user_data,
        });
      }
    }
    return "created";
  } catch (error) {
    // The note may exist but getNote() was unavailable. Try an update once
    // before giving up.
    const raced = await store.getNote(input.id);
    if (!raced) throw error;
    return mergeAndUpdate(store, input, raced);
  }
}

function recordAction(
  action: UpsertAction,
  summary: SyncSummary,
  message: string,
): boolean {
  if (action === "created") {
    summary.created++;
    return true;
  }
  if (action === "updated") {
    summary.updated++;
    return true;
  }
  summary.skipped++;
  summary.errors.push(message);
  return false;
}

/**
 * Build an index of "libraryID:itemKey" -> Joplin note ID from the notes'
 * user_data. Deleted notes and Joplin conflict copies are ignored.
 */
async function buildUserDataIndex(
  store: JoplinStore,
): Promise<Map<string, string>> {
  const notes = await store.listAllNotesForSync();
  const index = new Map<string, string>();
  const createdTimes = new Map<string, number>();

  for (const note of notes) {
    if (Number(note.deleted_time || 0) > 0) continue;
    if (Number(note.is_conflict || 0) === 1) continue;

    const key = parseUserData(String(note.user_data || ""));
    if (!key) continue;

    const id = String(note.id || "");
    if (!id) continue;
    const created = Number(note.created_time || 0);
    const existingId = index.get(key);

    if (!existingId) {
      index.set(key, id);
      createdTimes.set(key, created);
      continue;
    }

    // If the user duplicated a note (copying user_data), prefer the oldest
    // non-conflict note.
    const existingTime = createdTimes.get(key) || Number.MAX_SAFE_INTEGER;
    if (created && created < existingTime) {
      index.set(key, id);
      createdTimes.set(key, created);
    }
  }

  return index;
}

function uniqueTags(tags: string[]): string[] {
  return [
    ...new Set(tags.map((tag) => String(tag || "").trim()).filter(Boolean)),
  ];
}

async function applyTags(
  store: JoplinStore,
  noteId: string,
  tags: string[],
  cache: Map<string, string | undefined>,
): Promise<void> {
  for (const tag of uniqueTags(tags)) {
    let tagId = cache.get(tag);
    if (tagId === undefined) {
      tagId = await store.ensureTag(tag);
      cache.set(tag, tagId);
    }
    if (tagId) {
      await store.addTagToNote(tagId, noteId);
    }
  }
}

/**
 * Add the current Zotero tags and remove only tags that this plugin synced
 * earlier. Tags added manually in Joplin are left untouched.
 */
async function syncNoteTags(
  store: JoplinStore,
  noteId: string,
  desiredTags: string[],
  trackedTags: string[],
  cache: Map<string, string | undefined>,
): Promise<void> {
  const desired = uniqueTags(desiredTags);
  const tracked = new Set(uniqueTags(trackedTags));

  await applyTags(store, noteId, desired, cache);
  if (!tracked.size) return;

  let currentTags: JoplinTagRecord[];
  try {
    currentTags = await store.listNoteTags(noteId);
  } catch {
    return;
  }

  const desiredSet = new Set(desired);
  for (const tag of currentTags) {
    if (!tracked.has(tag.title) || desiredSet.has(tag.title)) continue;
    await store.removeTagFromNote(tag.id, noteId);
  }
}

export interface SyncProgress {
  (message: string, progress: number): void;
}

export interface SyncDocumentOptions {
  store: JoplinStore;
  settings: PluginSettings;
  onProgress?: SyncProgress;
}

/**
 * Single-document export: one Joplin note per Zotero item, containing
 * metadata, child notes, and PDF annotations together.
 */
export async function syncZoteroItemsAsDocument(
  items: Zotero.Item[],
  targetFolderId: string,
  options: SyncDocumentOptions,
): Promise<SyncSummary> {
  const { store, settings, onProgress } = options;
  if (!settings.joplinToken) {
    throw new Error(t("error.noToken"));
  }

  onProgress?.(t("progress.reading"), 1);
  const userDataIndex = await buildUserDataIndex(store);

  const { regularItems, standaloneNotes } = collectSelectedItems(items);
  const totalItems = regularItems.length + standaloneNotes.length;

  const summary: SyncSummary = {
    created: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
    errors: [],
  };
  if (!totalItems) return summary;

  await logInfo(
    `Document export start: items=${totalItems} target=${targetFolderId}`,
  );
  const tagCache = new Map<string, string | undefined>();
  const pendingItems: Array<{ item: Zotero.Item; isStandaloneNote: boolean }> =
    [
      ...regularItems.map((item) => ({ item, isStandaloneNote: false })),
      ...standaloneNotes.map((item) => ({ item, isStandaloneNote: true })),
    ];

  for (let index = 0; index < pendingItems.length; index++) {
    const entry = pendingItems[index];
    const progress = Math.round((index / pendingItems.length) * 100);
    const itemKey = String(entry.item.key || entry.item.id || "");
    let itemTitle = itemKey;

    try {
      const data = entry.isStandaloneNote
        ? await collectStandaloneNoteData(entry.item)
        : await collectItemData(entry.item);
      itemTitle = data.title || itemTitle;
      onProgress?.(t("progress.exporting", { title: data.title }), progress);
      await logInfo(`Item ${data.key}: export start`);

      const mapKey = paperKey(data);
      let noteId = userDataIndex.get(mapKey);
      let existingNote: JoplinNoteRecord | null = null;

      if (noteId) {
        existingNote = await store.getNote(noteId);
        if (
          !existingNote ||
          Number(existingNote.deleted_time || 0) > 0 ||
          Number(existingNote.is_conflict || 0) === 1
        ) {
          noteId = undefined;
          existingNote = null;
        }
      }

      // One-time migration from the old deterministic ID. Never reuse an ID
      // that has been deleted: Joplin sync treats that as a conflict.
      if (!noteId) {
        const legacyId = await legacyLiteratureNoteId(data);
        const legacy = await store.getNote(legacyId);
        if (
          legacy &&
          Number(legacy.deleted_time || 0) === 0 &&
          Number(legacy.is_conflict || 0) !== 1
        ) {
          noteId = legacyId;
          existingNote = legacy;
        }
      }

      if (!noteId) {
        noteId = await generateNoteId(data);
      }

      const previousTags = parseUserDataTags(
        String(existingNote?.user_data || ""),
      );
      const desiredTags = settings.includeTags ? uniqueTags(data.tags) : [];
      // Track every tag ever seen in Zotero. This lets the next export remove
      // a tag even if tag syncing was turned off in between.
      const trackedTags = uniqueTags([...previousTags, ...data.tags]);

      const imageMarkdownByKey = settings.includeImages
        ? await resolveAnnotationImages(
            store,
            data,
            String(existingNote?.body || ""),
          )
        : undefined;
      const managedBlock = formatDocumentNote(data, settings, {
        imageMarkdownByKey,
      });

      const action = await upsertNote(
        store,
        {
          id: noteId,
          title: data.title || "Untitled",
          managedBlock,
          includeStudyNotes: Boolean(settings.includeStudyNotes),
          parent_id: targetFolderId,
          user_data: makeUserData(data, trackedTags),
        },
        existingNote,
      );
      const ok = recordAction(
        action,
        summary,
        t("error.missingMarkers", {
          title: data.title,
        }),
      );

      if (ok) {
        userDataIndex.set(mapKey, noteId);
      }

      if (ok) {
        await syncNoteTags(store, noteId, desiredTags, trackedTags, tagCache);
        await logInfo(`Item ${data.key}: ${action}`);
      }
    } catch (error) {
      summary.failed++;
      const message =
        error instanceof Error
          ? error.message
          : String(error || t("error.unknown"));
      summary.errors.push(`${itemTitle}: ${message}`);
      await logError(`Document export failed for ${itemKey}`, error);
    }
  }

  await logInfo(
    `Document export finished: created=${summary.created} updated=${summary.updated} skipped=${summary.skipped} failed=${summary.failed}`,
  );
  onProgress?.(t("progress.done"), 100);
  return summary;
}
