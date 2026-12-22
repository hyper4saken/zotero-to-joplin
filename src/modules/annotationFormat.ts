import { AnnotationFormat } from "./types";

const QUOTE_TAG = "joplin:quote";
const PLAIN_TAG = "joplin:plain";
const CODE_TAG = "joplin:code";
const CODE_TAG_PREFIX = `${CODE_TAG}:`;

export const DEFAULT_ANNOTATION_FORMAT: AnnotationFormat = { kind: "plain" };

export function isTextAnnotationType(type: string): boolean {
  return type === "highlight" || type === "underline";
}

function normalizeRawTagNames(rawTags: unknown): string[] {
  if (!Array.isArray(rawTags)) return [];
  return rawTags
    .map((tag: any) =>
      typeof tag === "string" ? tag : String(tag?.tag || tag?.name || ""),
    )
    .filter(Boolean);
}

function getAnnotationRawTags(annotation: Zotero.Item): string[] {
  try {
    return normalizeRawTagNames((annotation as any).getTags());
  } catch {
    return [];
  }
}

function sameAnnotationFormat(
  a: AnnotationFormat,
  b: AnnotationFormat,
): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "code" && b.kind === "code") {
    return (a.language ?? "") === (b.language ?? "");
  }
  return true;
}

function parseFormatTag(tag: string): AnnotationFormat | null {
  const trimmed = tag.trim();
  if (trimmed === QUOTE_TAG) return { kind: "quote" };
  if (trimmed === PLAIN_TAG) return { kind: "plain" };
  if (trimmed === CODE_TAG) return { kind: "code" };
  if (trimmed.startsWith(CODE_TAG_PREFIX)) {
    const language = sanitizeCodeLanguage(
      trimmed.slice(CODE_TAG_PREFIX.length),
    );
    return language ? { kind: "code", language } : { kind: "code" };
  }
  return null;
}

function isAnnotationFormatTag(tag: string): boolean {
  return parseFormatTag(tag) !== null;
}

function formatToAnnotationTag(format: AnnotationFormat): string | null {
  if (format.kind === "quote") return QUOTE_TAG;
  if (format.kind === "code") {
    const language = sanitizeCodeLanguage(format.language);
    return language ? `${CODE_TAG_PREFIX}${language}` : CODE_TAG;
  }
  return null;
}

export async function applyAnnotationFormat(
  annotations: Zotero.Item[],
  format: AnnotationFormat,
): Promise<void> {
  const targetTag = formatToAnnotationTag(format);

  for (const annotation of annotations) {
    const existingTags = getAnnotationRawTags(annotation);
    let changed = false;

    for (const tag of existingTags) {
      if (isAnnotationFormatTag(tag) && tag !== targetTag) {
        if (annotation.removeTag(tag)) {
          changed = true;
        }
      }
    }

    if (targetTag && !existingTags.includes(targetTag)) {
      if (annotation.addTag(targetTag)) {
        changed = true;
      }
    }

    if (changed) {
      await annotation.saveTx();
    }
  }
}

export function resolveSharedAnnotationFormat(
  annotations: Zotero.Item[],
): AnnotationFormat | null {
  if (!annotations.length) return null;
  const first = parseAnnotationFormatTags(
    getAnnotationRawTags(annotations[0]),
  ).format;
  for (let i = 1; i < annotations.length; i++) {
    const current = parseAnnotationFormatTags(
      getAnnotationRawTags(annotations[i]),
    ).format;
    if (!sameAnnotationFormat(first, current)) {
      return null;
    }
  }
  return first;
}

/**
 * Sanitize a Code Language for a fenced code block info string by trimming
 * whitespace and removing spaces or backticks.
 */
export function sanitizeCodeLanguage(language?: string): string {
  return String(language ?? "")
    .trim()
    .replace(/[\s`]+/g, "");
}

/**
 * Parse internal Joplin format tags from an annotation's tag list and
 * return both the resolved Annotation Format and the remaining user tags.
 */
export function parseAnnotationFormatTags(rawTags: unknown): {
  format: AnnotationFormat;
  userTags: string[];
} {
  let format: AnnotationFormat = DEFAULT_ANNOTATION_FORMAT;
  const userTags: string[] = [];

  for (const tag of normalizeRawTagNames(rawTags)) {
    const parsed = parseFormatTag(tag);
    if (parsed) {
      format = parsed;
      continue;
    }
    userTags.push(tag);
  }

  return { format, userTags };
}
