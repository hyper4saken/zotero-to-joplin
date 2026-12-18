import { getPref, setPref } from "../utils/prefs";
import {
  applyAnnotationFormat,
  isTextAnnotationType,
  resolveSharedAnnotationFormat,
  sanitizeCodeLanguage,
} from "./annotationFormat";
import { t } from "./i18n";
import { AnnotationFormat } from "./types";

export interface AnnotationContextMenuOptions {
  promptCodeLanguage?: (defaultValue: string) => string | null;
}

function getReaderLibraryID(reader: _ZoteroTypes.ReaderInstance): number {
  const itemLib = (reader as any)?._item?.libraryID;
  if (typeof itemLib === "number") return itemLib;
  const itemID = reader?.itemID;
  if (typeof itemID === "number") {
    const item = Zotero.Items.get(itemID);
    if (item && typeof item.libraryID === "number") return item.libraryID;
  }
  return (Zotero.Libraries as any)?.userLibraryID ?? 1;
}

function resolveAnnotationItem(
  libraryID: number,
  id: string,
): Zotero.Item | null {
  const byKey = (Zotero.Items as any).getByLibraryAndKey?.(libraryID, id);
  if (byKey) return byKey;
  const numeric = Number(id);
  if (Number.isInteger(numeric) && numeric > 0) {
    const byId = Zotero.Items.get(numeric);
    if (byId) return byId;
  }
  return null;
}

function getSelectedTextAnnotations(
  reader: _ZoteroTypes.ReaderInstance,
  ids: string[],
): Zotero.Item[] {
  const libraryID = getReaderLibraryID(reader);
  const items: Zotero.Item[] = [];
  const seen = new Set<string>();

  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const item = resolveAnnotationItem(libraryID, id);
    if (item?.isAnnotation() && isTextAnnotationType(item.annotationType)) {
      items.push(item);
    }
  }

  return items;
}

function withActivePrefix(label: string, active: boolean): string {
  return active ? `✓ ${label}` : label;
}

async function updateAnnotationsFormat(
  annotations: Zotero.Item[],
  format: AnnotationFormat,
): Promise<boolean> {
  try {
    await applyAnnotationFormat(annotations, format);
    return true;
  } catch (error) {
    if (typeof Zotero !== "undefined") {
      Zotero.debug?.(
        `[Zotero to Joplin] Failed to update annotation format: ${error}`,
      );
    }
    return false;
  }
}

function defaultPromptCodeLanguage(
  reader: _ZoteroTypes.ReaderInstance,
  defaultValue: string,
): string | null {
  const input = { value: defaultValue };
  const parentWindow =
    (reader as any)?._window ?? Zotero.getMainWindow() ?? null;
  const confirmed = Services.prompt.prompt(
    parentWindow as any,
    t("prompt.codeLanguage.title"),
    t("prompt.codeLanguage.message"),
    input,
    null as any,
    {} as any,
  );
  return confirmed ? input.value : null;
}

function getSharedCodeLanguage(shared: AnnotationFormat | null): string {
  return shared?.kind === "code" && shared.language ? shared.language : "";
}

function getInitialCodeLanguage(shared: AnnotationFormat | null): string {
  const sharedLanguage = getSharedCodeLanguage(shared);
  if (sharedLanguage) {
    return sharedLanguage;
  }
  try {
    return sanitizeCodeLanguage(String(getPref("lastCodeLanguage") || ""));
  } catch {
    return "";
  }
}

async function applyCodeBlockFromPrompt(
  annotations: Zotero.Item[],
  shared: AnnotationFormat | null,
  promptCodeLanguage: (defaultValue: string) => string | null,
): Promise<void> {
  const rawLanguage = promptCodeLanguage(getInitialCodeLanguage(shared));
  if (rawLanguage === null) return;

  const language = sanitizeCodeLanguage(rawLanguage);
  const format: AnnotationFormat = language
    ? { kind: "code", language }
    : { kind: "code" };
  const updated = await updateAnnotationsFormat(annotations, format);
  if (updated) {
    try {
      setPref("lastCodeLanguage", language);
    } catch {
      // Ignore preference write errors outside Zotero.
    }
  }
}

export function handleAnnotationContextMenu(
  event: _ZoteroTypes.Reader.EventParams<"createAnnotationContextMenu">,
  options: AnnotationContextMenuOptions = {},
): void {
  const annotations = getSelectedTextAnnotations(
    event.reader,
    event.params?.ids ?? [],
  );
  if (!annotations.length) return;

  const shared = resolveSharedAnnotationFormat(annotations);
  const promptCodeLanguage =
    options.promptCodeLanguage ??
    ((defaultValue: string) =>
      defaultPromptCodeLanguage(event.reader, defaultValue));
  const sharedLanguage = getSharedCodeLanguage(shared);
  const codeLabel = sharedLanguage
    ? t("menu.annotationFormat.codeWithLanguage", {
        language: sharedLanguage,
      })
    : t("menu.annotationFormat.code");

  const items: Array<{
    label: string;
    active: boolean;
    onCommand: () => Promise<void>;
  }> = [
    {
      label: t("menu.annotationFormat.plain"),
      active: shared?.kind === "plain",
      onCommand: async () => {
        await updateAnnotationsFormat(annotations, { kind: "plain" });
      },
    },
    {
      label: t("menu.annotationFormat.quote"),
      active: shared?.kind === "quote",
      onCommand: async () => {
        await updateAnnotationsFormat(annotations, { kind: "quote" });
      },
    },
    {
      label: codeLabel,
      active: shared?.kind === "code",
      onCommand: () =>
        applyCodeBlockFromPrompt(annotations, shared, promptCodeLanguage),
    },
  ];

  for (const item of items) {
    event.append({
      label: withActivePrefix(item.label, item.active),
      onCommand: item.onCommand,
    });
  }
}
