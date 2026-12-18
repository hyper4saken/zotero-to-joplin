import {
  DEFAULT_ANNOTATION_FORMAT,
  isAnnotationFormatTag,
  sanitizeCodeLanguage,
} from "./annotationFormat";
import { MessageKey, t } from "./i18n";
import { annotationUrl } from "./links";
import { HeadingSlugTracker, scanMarkdownHeadings } from "./markdownSlug";
import {
  AnnotationData,
  AnnotationOutline,
  AttachmentData,
  CreatorInfo,
  ItemData,
  NoteKind,
  PluginSettings,
} from "./types";

function escapeLinkText(text: string): string {
  return String(text || "")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\r?\n/g, " ");
}

function formatAuthors(creators: CreatorInfo[]): string {
  const authors = creators.filter((creator) => creator.role === "author");
  const list = authors.length ? authors : creators;
  return list
    .map((creator) => creator.name || creator.lastName)
    .filter(Boolean)
    .join("; ");
}

function quote(text: string): string {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join("\n");
}

function normalizePlainBody(text: string): string {
  const normalized = String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, "");
  return normalized.trim() ? normalized : "";
}

function normalizeCodeBody(text: string): string {
  const normalized = String(text || "").replace(/\r\n/g, "\n");
  return normalized.trim() ? normalized : "";
}

function codeFenceFor(body: string): string {
  let maxBackticks = 0;
  for (const match of body.matchAll(/`+/g)) {
    if (match[0].length > maxBackticks) {
      maxBackticks = match[0].length;
    }
  }
  return "`".repeat(Math.max(3, maxBackticks + 1));
}

function renderAnnotationText(annotation: AnnotationData): string {
  const format = annotation.format ?? DEFAULT_ANNOTATION_FORMAT;
  if (format.kind === "plain") {
    return normalizePlainBody(annotation.text);
  }
  if (format.kind === "code") {
    const body = normalizeCodeBody(annotation.text);
    if (!body) return "";
    const fence = codeFenceFor(body);
    const language = sanitizeCodeLanguage(format.language);
    return [`${fence}${language}`, body, fence].join("\n");
  }
  return quote(annotation.text);
}

function inlineCode(value: string): string {
  return `\`${String(value).replace(/`/g, "'")}\``;
}

/**
 * Built-in default semantic Color Label mappings keyed by normalized lowercase
 * `#hex` color, used when `colorLabels` is unset (`undefined`).
 */
export const DEFAULT_COLOR_LABELS: Readonly<Record<string, string>> =
  Object.freeze({
    "#ffd400": "Important Concept",
    "#5fb236": "Definition",
    "#2ea8e5": "Example",
    "#ff6666": "Question / Problem",
  });

/**
 * Normalize an Annotation Color string for case-insensitive lookup, adding a
 * leading `#` when the trimmed value is an unprefixed hex code.
 */
export function normalizeColorKey(color: string): string {
  const trimmed = String(color ?? "")
    .trim()
    .toLowerCase();
  if (!trimmed) return "";
  if (/^[0-9a-f]{3,8}$/.test(trimmed)) {
    return `#${trimmed}`;
  }
  return trimmed;
}

/**
 * Parse a `colorLabels` preference value into a normalized color-to-label map,
 * safely ignoring malformed JSON or invalid entries.
 */
export function parseColorLabels(
  raw: unknown,
  onInvalid?: (reason: string) => void,
): Record<string, string> {
  if (raw === undefined || raw === null) return {};

  let parsed: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      onInvalid?.(error instanceof Error ? error.message : String(error));
      return {};
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    onInvalid?.("colorLabels must be a JSON object");
    return {};
  }

  const labels: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    const normalizedKey = normalizeColorKey(key);
    if (!normalizedKey || typeof value !== "string") continue;
    const label = value.trim();
    if (!label) continue;
    labels[normalizedKey] = label;
  }
  return labels;
}

const NOTE_CONTENT_HEADING_LEVEL = 4;

/**
 * Re-level the headings inside a Zotero note so they become children of the
 * note's own heading (`### [note title]`). The shallowest heading is moved to
 * `startLevel`; deeper headings keep their relative order. Headings inside
 * fenced code blocks are left untouched.
 */
function nestNoteHeadings(
  markdown: string,
  startLevel = NOTE_CONTENT_HEADING_LEVEL,
): string {
  const source = String(markdown || "");
  const lines = source.split(/\r?\n/);
  const headings = scanMarkdownHeadings(lines);
  if (!headings.length) return source;

  let minLevel = 6;
  for (const heading of headings) {
    if (heading.level < minLevel) minLevel = heading.level;
  }
  const shift = startLevel - minLevel;

  for (const heading of headings) {
    const level = Math.max(1, Math.min(6, heading.level + shift));
    const line = lines[heading.lineIndex];
    const prefixLength = heading.indent.length + heading.level;
    lines[heading.lineIndex] =
      `${heading.indent}${"#".repeat(level)}${line.slice(prefixLength)}`;
  }

  return lines.join("\n");
}

function getAnnotationOutline(annotation: AnnotationData): AnnotationOutline {
  if (annotation.outline) {
    return {
      chapter: annotation.outline.chapter?.trim() || undefined,
      section: annotation.outline.section?.trim() || undefined,
      context: annotation.outline.context?.trim() || undefined,
    };
  }
  const legacyChapter = annotation.chapter?.trim();
  return legacyChapter ? { chapter: legacyChapter } : {};
}

function normalizeColorMap(
  raw: Record<string, string> | undefined,
): Record<string, string> {
  if (raw === undefined) return { ...DEFAULT_COLOR_LABELS };
  const map: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const normalizedKey = normalizeColorKey(key);
    const label = typeof value === "string" ? value.trim() : "";
    if (normalizedKey && label) {
      map[normalizedKey] = label;
    }
  }
  return map;
}

interface BadgeColors {
  backgroundColor: string;
  color: string;
}

const DEFAULT_BADGE_COLORS: Readonly<Record<string, BadgeColors>> =
  Object.freeze({
    "#ffd400": { backgroundColor: "#fff4bf", color: "#8a6500" },
    "#5fb236": { backgroundColor: "#e3f4dc", color: "#347b25" },
    "#2ea8e5": { backgroundColor: "#e0f2fc", color: "#176b9a" },
    "#ff6666": { backgroundColor: "#ffe5e5", color: "#b52e2e" },
  });

const STRICT_CSS_HEX_RE =
  /^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function formatRgbHex(r: number, g: number, b: number): string {
  const toHex = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function parseStrictCssHex(
  rawColor: string,
): { r: number; g: number; b: number; a: number } | null {
  const trimmed = String(rawColor ?? "").trim();
  if (!trimmed) return null;
  const hex = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  if (!STRICT_CSS_HEX_RE.test(hex)) return null;

  if (hex.length === 3 || hex.length === 4) {
    const r = Number.parseInt(hex[0] + hex[0], 16);
    const g = Number.parseInt(hex[1] + hex[1], 16);
    const b = Number.parseInt(hex[2] + hex[2], 16);
    const a = hex.length === 4 ? Number.parseInt(hex[3] + hex[3], 16) : 255;
    return { r, g, b, a };
  }

  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) : 255;
  return { r, g, b, a };
}

function compositeOverWhite(channel: number, alpha: number): number {
  return Math.round(channel * alpha + 255 * (1 - alpha));
}

function linearizeSrgbChannel(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(r: number, g: number, b: number): number {
  return (
    0.2126 * linearizeSrgbChannel(r) +
    0.7152 * linearizeSrgbChannel(g) +
    0.0722 * linearizeSrgbChannel(b)
  );
}

function contrastRatio(
  bg: readonly [number, number, number],
  fg: readonly [number, number, number],
): number {
  const lBg = relativeLuminance(bg[0], bg[1], bg[2]);
  const lFg = relativeLuminance(fg[0], fg[1], fg[2]);
  return (Math.max(lBg, lFg) + 0.05) / (Math.min(lBg, lFg) + 0.05);
}

function resolveBadgeColors(rawColor: string): BadgeColors | null {
  const parsed = parseStrictCssHex(rawColor);
  if (!parsed) return null;

  const { r, g, b, a } = parsed;
  if (a === 255) {
    const reference = DEFAULT_BADGE_COLORS[formatRgbHex(r, g, b)];
    if (reference) return reference;
  }

  const alpha = a / 255;
  const rComp = compositeOverWhite(r, alpha);
  const gComp = compositeOverWhite(g, alpha);
  const bComp = compositeOverWhite(b, alpha);

  const bg: [number, number, number] = [
    Math.round(rComp * 0.16 + 255 * 0.84),
    Math.round(gComp * 0.16 + 255 * 0.84),
    Math.round(bComp * 0.16 + 255 * 0.84),
  ];
  const backgroundColor = formatRgbHex(bg[0], bg[1], bg[2]);

  for (let step = 9; step >= 0; step--) {
    const factor = step / 20;
    const fg: [number, number, number] = [
      Math.round(rComp * factor),
      Math.round(gComp * factor),
      Math.round(bComp * factor),
    ];
    if (contrastRatio(bg, fg) >= 4.5) {
      return {
        backgroundColor,
        color: formatRgbHex(fg[0], fg[1], fg[2]),
      };
    }
  }

  return { backgroundColor, color: "#000000" };
}

function escapeHtml(text: string): string {
  return String(text ?? "")
    .replace(/\r?\n/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const TYPE_BADGE_COLORS: BadgeColors = Object.freeze({
  backgroundColor: "#f1f3f5",
  color: "#495057",
});

const ANNOTATION_TYPE_MESSAGE_KEYS: Readonly<Record<string, MessageKey>> =
  Object.freeze({
    underline: "doc.annotationType.underline",
    note: "doc.annotationType.note",
    image: "doc.annotationType.image",
    ink: "doc.annotationType.ink",
  });

function formatPillBadge(label: string, colors: BadgeColors): string {
  return `<span style="display:inline-block;background-color:${colors.backgroundColor};color:${colors.color};border-radius:20px;padding:3px 10px;font-size:0.85em;font-weight:600;">${escapeHtml(label)}</span>`;
}

function formatCategoryBadge(
  annotation: AnnotationData,
  colorMap: Record<string, string>,
): string {
  const color = String(annotation.color || "").trim();
  if (!color) return "";
  const badgeColors = resolveBadgeColors(color);
  if (!badgeColors) return "";
  const label = colorMap[normalizeColorKey(color)] || color;
  return formatPillBadge(label, badgeColors);
}

function formatTypeBadge(annotation: AnnotationData): string {
  const normalizedType = String(annotation.type || "")
    .trim()
    .toLowerCase();
  const key = Object.prototype.hasOwnProperty.call(
    ANNOTATION_TYPE_MESSAGE_KEYS,
    normalizedType,
  )
    ? ANNOTATION_TYPE_MESSAGE_KEYS[normalizedType]
    : undefined;
  if (!key) return "";
  return formatPillBadge(t(key), TYPE_BADGE_COLORS);
}

function formatAnnotationMetadataLine(
  annotation: AnnotationData,
  colorMap: Record<string, string>,
): string {
  const badges = [
    formatCategoryBadge(annotation, colorMap),
    formatTypeBadge(annotation),
  ].filter(Boolean);
  return badges.join(" ");
}

function formatCommentLines(comment: string): string[] {
  const trimmed = String(comment || "")
    .replace(/\r?\n/g, "\n")
    .trim();
  if (!trimmed) return [];
  const lines = trimmed.split("\n");
  for (const heading of scanMarkdownHeadings(lines)) {
    const line = lines[heading.lineIndex];
    const hashIndex = heading.indent.length;
    lines[heading.lineIndex] =
      `${line.slice(0, hashIndex)}\\${line.slice(hashIndex)}`;
  }
  return lines;
}

function renderAnnotation(
  attachment: AttachmentData,
  annotation: AnnotationData,
  settings: PluginSettings,
  outline: AnnotationOutline,
  colorMap: Record<string, string>,
): string[] {
  const lines: string[] = [];

  if (outline.context) {
    lines.push(`**${outline.context.replace(/\r?\n/g, " ")}**`, "");
  }

  if (annotation.type === "image" || annotation.type === "ink") {
    if (annotation.imageDataUri && settings.includeImages) {
      lines.push(
        `![${t("doc.imageAlt")}]({{ZOTERO_JOPLIN_IMAGE:${annotation.key}}})`,
      );
    }
  } else if (annotation.text) {
    const rendered = renderAnnotationText(annotation);
    if (rendered) {
      lines.push(...rendered.split(/\r?\n/));
    }
  }

  const link = annotationUrl(attachment, annotation);
  if (lines.length && lines[lines.length - 1] !== "") {
    lines.push("");
  }
  lines.push(`[${t("doc.openAnnotationInZotero")}](${link})`);

  const metadataLine = formatAnnotationMetadataLine(annotation, colorMap);
  if (metadataLine) {
    lines.push("", metadataLine);
  }

  const commentLines = formatCommentLines(annotation.comment);
  if (commentLines.length) {
    lines.push("", ...commentLines);
  }

  const userTags = annotation.tags.filter(
    (tag) => !isAnnotationFormatTag(String(tag).trim()),
  );
  if (userTags.length) {
    lines.push(
      "",
      `${t("doc.tagsInline")}: ${userTags
        .map((tag) => inlineCode(tag))
        .join(", ")}`,
    );
  }

  lines.push("");
  return lines;
}

function annotationPageLabel(annotation: AnnotationData): string {
  const pageLabel = annotation.pageLabel?.trim();
  if (pageLabel) return `${t("doc.pagePrefix")} ${pageLabel}`;
  if (annotation.pageIndex >= 0) {
    return `${t("doc.pagePrefix")} ${annotation.pageIndex + 1}`;
  }
  return t("doc.unknownPage");
}

function annotationPageKey(annotation: AnnotationData): string {
  if (annotation.pageIndex >= 0) return `index:${annotation.pageIndex}`;
  const pageLabel = annotation.pageLabel?.trim();
  if (pageLabel) return `label:${pageLabel}`;
  return "unknown";
}

interface AttachmentTocEntry {
  kind: "chapter" | "section";
  title: string;
  lineIndex: number;
  hasChapter: boolean;
}

interface RenderedAttachment {
  attachmentTitle: string;
  attachmentHeadingLine: number;
  lines: string[];
  tocEntries: AttachmentTocEntry[];
  hasOutlines: boolean;
}

function renderAttachment(
  attachment: AttachmentData,
  settings: PluginSettings,
  colorMap: Record<string, string>,
): RenderedAttachment | null {
  if (!attachment.annotations.length) return null;
  const lines: string[] = [];
  const attachmentTitle = attachment.title || t("doc.pdfFallback");
  const attachmentHeadingLine = lines.length;
  lines.push(`### [${escapeLinkText(attachmentTitle)}](${attachment.uri})`, "");

  const tocEntries: AttachmentTocEntry[] = [];
  let currentChapter = "";
  let currentSection = "";
  let currentPageKey = "";

  for (const annotation of attachment.annotations) {
    const outline = getAnnotationOutline(annotation);
    const chapter = outline.chapter ?? "";
    const section = outline.section ?? "";
    const pageKey = annotationPageKey(annotation);

    if (chapter !== currentChapter) {
      currentChapter = chapter;
      currentSection = "";
      currentPageKey = "";
      if (chapter) {
        tocEntries.push({
          kind: "chapter",
          title: chapter.replace(/\r?\n/g, " "),
          lineIndex: lines.length,
          hasChapter: true,
        });
        lines.push(`#### ${chapter.replace(/\r?\n/g, " ")}`, "");
      }
    }

    if (section !== currentSection) {
      currentSection = section;
      currentPageKey = "";
      if (section) {
        tocEntries.push({
          kind: "section",
          title: section.replace(/\r?\n/g, " "),
          lineIndex: lines.length,
          hasChapter: Boolean(currentChapter),
        });
        lines.push(`##### ${section.replace(/\r?\n/g, " ")}`, "");
      }
    }

    if (pageKey !== currentPageKey) {
      currentPageKey = pageKey;
      const pageLevel = currentChapter || currentSection ? "######" : "####";
      lines.push(`${pageLevel} ${annotationPageLabel(annotation)}`, "");
    }

    lines.push(
      ...renderAnnotation(attachment, annotation, settings, outline, colorMap),
    );
  }

  return {
    attachmentTitle: attachmentTitle.replace(/\r?\n/g, " "),
    attachmentHeadingLine,
    lines,
    tocEntries,
    hasOutlines: tocEntries.length > 0,
  };
}

function renderItemHeader(data: ItemData): string[] {
  return [`# ${data.title || t("doc.untitled")}`, ""];
}

function renderMetadata(data: ItemData, settings: PluginSettings): string[] {
  const lines: string[] = [];
  const authors = formatAuthors(data.creators);
  const meta: Array<[string, string]> = [];
  if (authors) meta.push([t("doc.authors"), authors]);
  if (data.year) meta.push([t("doc.year"), data.year]);
  if (data.itemType) meta.push([t("doc.type"), data.itemType]);
  if (data.publicationTitle) {
    meta.push([t("doc.publication"), data.publicationTitle]);
  }
  if (
    data.journalAbbreviation &&
    data.journalAbbreviation !== data.publicationTitle
  ) {
    meta.push([t("doc.journalAbbrev"), data.journalAbbreviation]);
  }
  if (data.DOI) {
    meta.push([
      t("doc.doi"),
      `[${escapeLinkText(data.DOI)}](https://doi.org/${encodeURI(data.DOI)})`,
    ]);
  }
  if (data.citekey) {
    meta.push([t("doc.citekey"), inlineCode(data.citekey)]);
  }
  if (data.url) {
    meta.push([t("doc.url"), `[${escapeLinkText(data.url)}](${data.url})`]);
  }
  meta.push([t("doc.zotero"), `[${t("doc.openInZotero")}](${data.itemURI})`]);
  if (settings.includeTags && data.tags.length) {
    meta.push([
      t("doc.tags"),
      data.tags.map((tag) => inlineCode(tag)).join(", "),
    ]);
  }
  if (data.collections.length) {
    meta.push([t("doc.collections"), data.collections.join(" / ")]);
  }

  for (const [label, value] of meta) {
    lines.push(`- **${label}**: ${value}`);
  }
  lines.push("");

  if (settings.includeAbstract && data.abstractNote) {
    lines.push(`## ${t("doc.abstract")}`);
    lines.push("");
    lines.push(data.abstractNote.trim());
    lines.push("");
  }
  return lines;
}

function renderNotesSection(data: ItemData): string[] {
  if (!data.notes.length) return [];
  const lines: string[] = [`## ${t("doc.notes")}`, ""];

  for (const note of data.notes) {
    const markdown = nestNoteHeadings(note.markdown);
    if (!markdown) continue;
    lines.push(
      `### [${escapeLinkText(
        note.title || t("doc.noteFallback"),
      )}](${note.uri})`,
    );
    lines.push("");
    lines.push(markdown);
    lines.push("");
  }

  return lines.length > 2 ? lines : [];
}

function renderAnnotationsSection(
  data: ItemData,
  settings: PluginSettings,
  prefixLines: string[],
): string[] {
  const colorMap = normalizeColorMap(settings.colorLabels);
  const attachmentResults = data.attachments
    .map((attachment) => renderAttachment(attachment, settings, colorMap))
    .filter((result): result is RenderedAttachment => result !== null);
  if (!attachmentResults.length) return [];

  const outlineAttachmentCount = attachmentResults.filter(
    (result) => result.hasOutlines,
  ).length;
  const lines: string[] = [`## ${t("doc.annotations")}`, ""];

  if (outlineAttachmentCount > 0) {
    const preTocLines = [
      ...prefixLines,
      `## ${t("doc.annotations")}`,
      "",
      `### ${t("doc.toc")}`,
      "",
    ].flatMap((line) => line.split(/\r?\n/));
    const slugTracker = new HeadingSlugTracker();
    for (const heading of scanMarkdownHeadings(preTocLines)) {
      slugTracker.register(heading.text);
    }

    const slugsByAttachment = attachmentResults.map((result) => {
      const map = new Map<number, string>();
      for (const heading of scanMarkdownHeadings(result.lines)) {
        map.set(heading.lineIndex, slugTracker.register(heading.text));
      }
      return map;
    });

    const multiAttachment = outlineAttachmentCount >= 2;
    lines.push(`### ${t("doc.toc")}`, "");
    attachmentResults.forEach((result, attIdx) => {
      if (!result.hasOutlines) return;
      const attSlugs = slugsByAttachment[attIdx];
      if (multiAttachment) {
        const attSlug = attSlugs.get(result.attachmentHeadingLine) || "";
        lines.push(
          attSlug
            ? `- [${escapeLinkText(result.attachmentTitle)}](#${attSlug})`
            : `- ${result.attachmentTitle}`,
        );
      }
      for (const entry of result.tocEntries) {
        const slug = attSlugs.get(entry.lineIndex) || "";
        const indent = " ".repeat(
          (multiAttachment ? 2 : 0) +
            (entry.kind === "section" && entry.hasChapter ? 2 : 0),
        );
        lines.push(
          slug
            ? `${indent}- [${escapeLinkText(entry.title)}](#${slug})`
            : `${indent}- ${entry.title}`,
        );
      }
    });
    lines.push("");
  }

  for (const result of attachmentResults) {
    lines.push(...result.lines);
  }
  return lines;
}

function wrapManaged(
  kind: NoteKind | "document",
  data: ItemData,
  body: string[],
): string {
  return [
    `<!-- zotero-joplin:begin item=${data.key} kind=${kind} library=${data.libraryID} version=${data.version} -->`,
    "",
    ...body,
    "<!-- zotero-joplin:end -->",
    "",
  ].join("\n");
}

export interface LiteratureLinks {
  notesNoteId?: string;
  annotationsNoteId?: string;
}

export function formatLiteratureNote(
  data: ItemData,
  settings: PluginSettings,
  links: LiteratureLinks = {},
): string {
  const body = [...renderItemHeader(data), ...renderMetadata(data, settings)];

  const linkLines: string[] = [];
  if (links.notesNoteId) {
    linkLines.push(
      `- **${t("doc.notesLink")}**: [${t("doc.openNotes")}](:/${links.notesNoteId})`,
    );
  }
  if (links.annotationsNoteId) {
    linkLines.push(
      `- **${t("doc.annotationsLink")}**: [${t("doc.openAnnotations")}](:/${links.annotationsNoteId})`,
    );
  }
  if (linkLines.length) {
    body.push(`## ${t("doc.related")}`, "", ...linkLines, "");
  }

  return wrapManaged("literature", data, body);
}

export function formatNotesNote(data: ItemData): string {
  const section = renderNotesSection(data);
  if (!section.length) return "";
  const body = [
    ...renderItemHeader(data),
    `[${t("doc.openInZotero")}](${data.itemURI})`,
    "",
    ...section,
  ];
  return wrapManaged("notes", data, body);
}

export function formatAnnotationsNote(
  data: ItemData,
  settings: PluginSettings,
): string {
  const prefix = [
    ...renderItemHeader(data),
    `[${t("doc.openInZotero")}](${data.itemURI})`,
    "",
  ];
  const section = renderAnnotationsSection(data, settings, prefix);
  if (!section.length) return "";
  return wrapManaged("annotations", data, [...prefix, ...section]);
}

function renderCombinedBody(
  data: ItemData,
  settings: PluginSettings,
): string[] {
  const prefix = [
    ...renderItemHeader(data),
    ...renderMetadata(data, settings),
    ...renderNotesSection(data),
  ];
  return [...prefix, ...renderAnnotationsSection(data, settings, prefix)];
}

/**
 * Single-document export: one Joplin note per Zotero item containing
 * literature metadata, child notes, and PDF annotations.
 */
export function formatDocumentNote(
  data: ItemData,
  settings: PluginSettings,
): string {
  return wrapManaged("document", data, renderCombinedBody(data, settings));
}

export function hasNotes(data: ItemData): boolean {
  return data.notes.some((note) => Boolean(note.markdown));
}

export function hasAnnotations(data: ItemData): boolean {
  return data.attachments.some((attachment) =>
    attachment.annotations.some((annotation) => Boolean(annotation.key)),
  );
}
