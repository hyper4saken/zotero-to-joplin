import { getPref, setPref } from "../utils/prefs";
import { JoplinClient } from "./joplinClient";
import type { NotebookSelection, PickNotebookOptions } from "./notebookPicker";
import { JoplinStore, PluginSettings } from "./types";

export const ROOT_NOTEBOOK = "Zotero";
const GROUPS_NOTEBOOK = "Groups";

interface CollectionNode {
  libraryID: number;
  key: string;
  name: string;
}

interface TargetDescriptor {
  segments: string[];
  collectionChain?: CollectionNode[];
  groupName?: string;
}

export type ResolvedTarget = NotebookSelection;

export interface ResolveExportTargetOptions {
  store: JoplinStore;
  settings: PluginSettings;
  /** Collections selected when the export started. */
  selectedCollectionIDs?: number[];
  pickerTitle?: string;
  pickNotebook?: (
    options: PickNotebookOptions,
  ) => Promise<ResolvedTarget | null>;
  getLastTargetFolderId?: () => string;
  setLastTargetFolderId?: (folderId: string) => void;
}

/**
 * All plugin-created notebooks live under the Zotero root. This accepts
 * "Papers", "Zotero/Papers", or "/Zotero/Papers" and always returns a path
 * starting with "Zotero".
 */
export function normalizeFixedSegments(value: string): string[] {
  const parts = String(value || "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);

  if (!parts.length) return [ROOT_NOTEBOOK];
  if (parts[0] === ROOT_NOTEBOOK) return parts;
  return [ROOT_NOTEBOOK, ...parts];
}

/**
 * Normalize a notebook path for preference storage: the Zotero root is stored
 * as "" so the settings input shows it as the default placeholder.
 */
export function normalizeStoredNotebookName(value: string): string {
  const trimmed = String(value || "").trim();
  return trimmed === ROOT_NOTEBOOK ? "" : trimmed;
}

/**
 * Return the IDs of the collections selected in a Zotero main window.
 */
export function getSelectedCollectionIDs(win?: Window): number[] {
  try {
    const pane: any = ((win ?? Zotero.getMainWindow()) as any)?.ZoteroPane;
    if (typeof pane?.getSelectedCollections === "function") {
      return pane.getSelectedCollections(true) || [];
    }
    if (typeof pane?.getSelectedCollection === "function") {
      const id = pane.getSelectedCollection(true);
      return id ? [id] : [];
    }
  } catch {
    // The window may be missing or have no library view.
  }
  return [];
}

/**
 * Return the path and collection chain for the selected Zotero collection.
 * Only a single selected collection is accepted; My Library, saved searches,
 * and multi-collection selections return null.
 */
function getCollectionTarget(selected: number[]): TargetDescriptor | null {
  try {
    if (selected.length !== 1) return null;
    const first = selected[0];
    const collection: any =
      typeof first === "number" ? Zotero.Collections.get(first) : first;
    if (!collection) return null;

    const nodes: any[] = [];
    const seen = new Set<number>();
    let current: any = collection;

    while (current) {
      if (seen.has(current.id)) break;
      seen.add(current.id);
      nodes.unshift(current);

      if (!current.parentID) break;
      current = Zotero.Collections.get(current.parentID);
    }

    const chain: CollectionNode[] = nodes.map((node) => ({
      libraryID: node.libraryID,
      key: node.key,
      name: String(node.name || `Collection ${node.key}`),
    }));

    const library: any = Zotero.Libraries.get(collection.libraryID);
    const groupName =
      library?.libraryType === "group"
        ? library.name || `Group ${library.groupID || collection.libraryID}`
        : undefined;

    const segments = [
      ROOT_NOTEBOOK,
      ...(groupName ? [GROUPS_NOTEBOOK, groupName] : []),
      ...chain.map((node) => node.name),
    ];

    return { segments, collectionChain: chain, groupName };
  } catch {
    return null;
  }
}

export function resolveDefaultTarget(
  settings: PluginSettings,
  selectedCollectionIDs: number[] = getSelectedCollectionIDs(),
): TargetDescriptor {
  if (settings.defaultLocationSource === "collections") {
    return (
      getCollectionTarget(selectedCollectionIDs) || {
        segments: [ROOT_NOTEBOOK],
      }
    );
  }

  return {
    segments: normalizeFixedSegments(settings.notebookName),
  };
}

export async function ensureTarget(
  store: JoplinStore,
  target: TargetDescriptor,
): Promise<ResolvedTarget> {
  if (target.collectionChain?.length) {
    let parentId = target.groupName
      ? await store.ensureFolderChain([
          ROOT_NOTEBOOK,
          GROUPS_NOTEBOOK,
          target.groupName,
        ])
      : await store.ensureFolderChain([ROOT_NOTEBOOK]);

    for (const collection of target.collectionChain) {
      parentId = await store.ensureCollectionFolder(
        parentId,
        collection.libraryID,
        collection.key,
        collection.name,
      );
    }

    return {
      folderId: parentId,
      path: target.segments.join("/"),
    };
  }

  const folderId = await store.ensureFolderChain(target.segments);
  return { folderId, path: target.segments.join("/") };
}

/**
 * Create a Joplin store for the given settings and verify connectivity.
 */
export async function connectJoplin(
  settings: PluginSettings,
  createStore: (settings: PluginSettings) => JoplinStore = (s) =>
    new JoplinClient(s),
): Promise<JoplinStore> {
  const store = createStore(settings);
  await store.ping();
  return store;
}

/**
 * Resolve the export target folder for an export operation, handling `ask` vs.
 * `default` location modes, `lastTargetFolderId` persistence, and materializing
 * newly typed picker paths.
 */
export async function resolveExportTarget(
  options: ResolveExportTargetOptions,
): Promise<ResolvedTarget | null> {
  const { store, settings } = options;
  const readLastFolderId =
    options.getLastTargetFolderId ??
    (() => String(getPref("lastTargetFolderId") || ""));
  const writeLastFolderId =
    options.setLastTargetFolderId ??
    ((folderId: string) => setPref("lastTargetFolderId", folderId));

  let target: ResolvedTarget | null;

  if (settings.exportLocationMode === "ask") {
    if (!options.pickNotebook) {
      throw new Error("Notebook picker adapter is required in ask mode");
    }
    target = await options.pickNotebook({
      store,
      title: options.pickerTitle,
      initialFolderId: String(readLastFolderId() || ""),
      initialPath: ROOT_NOTEBOOK,
      showEffectivePath: true,
    });
    if (target && !target.folderId) {
      target = await ensureTarget(store, {
        segments: normalizeFixedSegments(target.path),
      });
    }
  } else {
    target = await ensureTarget(
      store,
      resolveDefaultTarget(settings, options.selectedCollectionIDs),
    );
  }

  if (!target) return null;

  writeLastFolderId(target.folderId);
  return target;
}
