import { DEFAULT_ANNOTATION_FORMAT } from "./annotationFormat";
import { MessageKey, t } from "./i18n";
import { HeadingSlugTracker, scanMarkdownHeadings } from "./markdownSlug";
import {
  BUILT_IN_COLOR_LABELS,
  BuiltInColorLabelSpec,
  DEFAULT_COLOR_LABELS,
  normalizeColorKey,
  normalizeColorLabels,
} from "./settings";
import {
  AnnotationData,
  AnnotationOutline,
  AttachmentData,
  CreatorInfo,
  ItemData,
  PluginSettings,
} from "./types";

function collapseNewlines(text: string, trim = true): string {
  const singleLine = String(text ?? "").replace(/\r?\n/g, " ");
  return trim ? singleLine.trim() : singleLine;
}

function pushSeparator(lines: string[]): void {
  lines.push("---", "");
}

function escapeLinkText(text: string): string {
  return collapseNewlines(text, false)
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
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
  if (format.kind === "code") {
    const body = normalizeCodeBody(annotation.text);
    if (!body) return "";
    const fence = codeFenceFor(body);
    const language = format.language ?? "";
    return [`${fence}${language}`, body, fence].join("\n");
  }
  return quote(annotation.text);
}

function inlineCode(value: string): string {
  return `\`${String(value).replace(/`/g, "'")}\``;
}

function annotationUrl(
  attachment: AttachmentData,
  annotation: AnnotationData,
): string {
  const page = annotation.pageIndex >= 0 ? annotation.pageIndex + 1 : 1;
  return `${attachment.uri}?page=${page}&annotation=${annotation.key}`;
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
  if (!annotation.outline) return {};
  return {
    chapter: annotation.outline.chapter?.trim() || undefined,
    section: annotation.outline.section?.trim() || undefined,
    context: annotation.outline.context?.trim() || undefined,
  };
}

const WHITE_RGB: readonly [number, number, number] = [255, 255, 255];

const BUILT_IN_COLOR_BY_HEX = new Map<string, BuiltInColorLabelSpec>(
  BUILT_IN_COLOR_LABELS.map((spec) => [spec.hex, spec]),
);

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

interface ResolvedHeadingColor {
  color: string;
  canonicalHex: string;
}

function resolveCategoryHeadingColor(
  rawColor: string,
): ResolvedHeadingColor | null {
  const parsed = parseStrictCssHex(rawColor);
  if (!parsed) return null;

  const { r, g, b, a } = parsed;
  const opaqueHex = formatRgbHex(r, g, b);
  const canonicalHex =
    a === 255 ? opaqueHex : `${opaqueHex}${a.toString(16).padStart(2, "0")}`;

  if (a === 255) {
    const reference = BUILT_IN_COLOR_BY_HEX.get(opaqueHex)?.headingColor;
    if (reference) return { color: reference, canonicalHex };
  }

  const alpha = a / 255;
  const rComp = compositeOverWhite(r, alpha);
  const gComp = compositeOverWhite(g, alpha);
  const bComp = compositeOverWhite(b, alpha);

  for (let step = 9; step >= 0; step--) {
    const factor = step / 20;
    const fg: [number, number, number] = [
      Math.round(rComp * factor),
      Math.round(gComp * factor),
      Math.round(bComp * factor),
    ];
    if (contrastRatio(WHITE_RGB, fg) >= 4.5) {
      return { color: formatRgbHex(fg[0], fg[1], fg[2]), canonicalHex };
    }
  }

  return { color: "#000000", canonicalHex };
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

const ANNOTATION_TYPE_MESSAGE_KEYS: Readonly<Record<string, MessageKey>> =
  Object.freeze({
    underline: "doc.annotationType.underline",
    note: "doc.annotationType.note",
    image: "doc.annotationType.image",
    ink: "doc.annotationType.ink",
  });

function getAnnotationTypeLabel(annotation: AnnotationData): string {
  const normalizedType = String(annotation.type || "")
    .trim()
    .toLowerCase();
  const key = Object.prototype.hasOwnProperty.call(
    ANNOTATION_TYPE_MESSAGE_KEYS,
    normalizedType,
  )
    ? ANNOTATION_TYPE_MESSAGE_KEYS[normalizedType]
    : undefined;
  return key ? t(key) : "";
}

function renderCompactAnnotationMeta(
  attachment: AttachmentData,
  annotation: AnnotationData,
): string {
  const pageDisplay = getAnnotationPageInfo(annotation)?.display;
  const pageText = pageDisplay
    ? `📄 ${t("doc.pageShortPrefix")} ${pageDisplay}`
    : "";
  const typeText = getAnnotationTypeLabel(annotation);
  const link = annotationUrl(attachment, annotation);
  const parts = [
    pageText ? escapeHtml(pageText) : "",
    typeText ? escapeHtml(typeText) : "",
    `[${t("doc.openInZoteroArrow")}](${link})`,
  ].filter(Boolean);
  return `<small>${parts.join(" · ")}</small>`;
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

function startsWithMarkdownBlock(line: string): boolean {
  return (
    /^ {0,3}#{1,6}(?:\s|$)/.test(line) ||
    /^ {0,3}`{3,}[^`]*$/.test(line) ||
    /^ {0,3}~{3,}/.test(line) ||
    /^ {0,3}>/.test(line) ||
    /^ {0,3}[-*+]\s/.test(line) ||
    /^ {0,3}\d{1,9}[.)]\s/.test(line) ||
    /^ {0,3}(?:(?:- *){3,}|(?:\* *){3,}|(?:_ *){3,})$/.test(line) ||
    /^(?: {4}|\t)/.test(line)
  );
}

function formatNumberedPlainBody(num: string, plainBody: string): string[] {
  const plainLines = plainBody.split(/\r?\n/);
  const firstLine = plainLines[0];

  if (startsWithMarkdownBlock(firstLine)) {
    return [`**${num}.**`, "", ...plainLines];
  }

  const leadingBold = firstLine.match(
    /^ {0,3}\*\*(?!\*|\s)((?:(?!\*\*).)+?)(?<!\s)\*\*(.*)$/,
  );
  if (leadingBold) {
    return [
      `**${num}. ${leadingBold[1]}**${leadingBold[2]}`,
      ...plainLines.slice(1),
    ];
  }

  return [`**${num}.** ${firstLine}`, ...plainLines.slice(1)];
}

function renderNonInlineAnnotationBody(
  annotation: AnnotationData,
  settings: PluginSettings,
  imageMarkdownByKey?: ReadonlyMap<string, string>,
): string[] {
  if (annotation.type === "image" || annotation.type === "ink") {
    if (!annotation.imageDataUri || !settings.includeImages) {
      return [];
    }
    const resolved = imageMarkdownByKey?.get(annotation.key);
    return [
      resolved !== undefined
        ? resolved
        : `![${t("doc.imageAlt")}]({{ZOTERO_JOPLIN_IMAGE:${annotation.key}}})`,
    ];
  }
  const rendered = annotation.text ? renderAnnotationText(annotation) : "";
  return rendered ? rendered.split(/\r?\n/) : [];
}

function renderAnnotation(
  attachment: AttachmentData,
  annotation: AnnotationData,
  settings: PluginSettings,
  outline: AnnotationOutline,
  index: number,
  slugTracker?: HeadingSlugTracker,
  imageMarkdownByKey?: ReadonlyMap<string, string>,
): string[] {
  const lines: string[] = [];
  const num = String(index + 1).padStart(2, "0");
  const format = annotation.format ?? DEFAULT_ANNOTATION_FORMAT;
  const contextText = outline.context ? collapseNewlines(outline.context) : "";
  const headingPrefix = contextText
    ? `**${num}. ${contextText}**`
    : `**${num}.**`;
  const isImageLike = annotation.type === "image" || annotation.type === "ink";

  if (!isImageLike && annotation.text && format.kind === "plain") {
    const plainBody = normalizePlainBody(annotation.text);
    const bodyLines = plainBody
      ? contextText
        ? [headingPrefix, "", ...plainBody.split("\n")]
        : formatNumberedPlainBody(num, plainBody)
      : [headingPrefix];
    if (slugTracker && plainBody) {
      for (const heading of scanMarkdownHeadings(bodyLines)) {
        slugTracker.register(heading.text);
      }
    }
    lines.push(...bodyLines);
  } else {
    lines.push(headingPrefix);
    const bodyLines = renderNonInlineAnnotationBody(
      annotation,
      settings,
      imageMarkdownByKey,
    );
    if (bodyLines.length) {
      lines.push("", ...bodyLines);
    }
  }

  lines.push("", renderCompactAnnotationMeta(attachment, annotation));

  const commentLines = formatCommentLines(annotation.comment);
  if (commentLines.length) {
    lines.push("", ...commentLines);
  }

  if (annotation.tags.length) {
    lines.push(
      "",
      `${t("doc.tagsInline")}: ${annotation.tags
        .map((tag) => inlineCode(tag))
        .join(", ")}`,
    );
  }

  lines.push("");
  return lines;
}

interface AnnotationPageInfo {
  numericOrder: number | null;
  display: string;
}

function getAnnotationPageInfo(
  annotation: AnnotationData,
): AnnotationPageInfo | null {
  const pageLabel = annotation.pageLabel?.trim();
  if (annotation.pageIndex >= 0) {
    return {
      numericOrder: annotation.pageIndex,
      display: pageLabel || String(annotation.pageIndex + 1),
    };
  }
  if (pageLabel) {
    return {
      numericOrder: /^\d+$/.test(pageLabel)
        ? Number.parseInt(pageLabel, 10) - 1
        : null,
      display: pageLabel,
    };
  }
  return null;
}

function computePageRangeLabel(annotations: AnnotationData[]): string {
  let firstPageInfo: AnnotationPageInfo | null = null;
  let lastPageInfo: AnnotationPageInfo | null = null;
  let minNumeric: { order: number; display: string } | null = null;
  let maxNumeric: { order: number; display: string } | null = null;
  let allNumeric = true;

  for (const annotation of annotations) {
    const info = getAnnotationPageInfo(annotation);
    if (!info) continue;
    firstPageInfo ??= info;
    lastPageInfo = info;
    if (info.numericOrder === null) {
      allNumeric = false;
      continue;
    }
    const numericEntry = { order: info.numericOrder, display: info.display };
    if (!minNumeric || numericEntry.order < minNumeric.order) {
      minNumeric = numericEntry;
    }
    if (!maxNumeric || numericEntry.order >= maxNumeric.order) {
      maxNumeric = numericEntry;
    }
  }

  if (!firstPageInfo || !lastPageInfo) return "";
  const startDisplay =
    allNumeric && minNumeric ? minNumeric.display : firstPageInfo.display;
  const endDisplay =
    allNumeric && maxNumeric ? maxNumeric.display : lastPageInfo.display;
  if (startDisplay === endDisplay) {
    return t("doc.pageSingle", { page: startDisplay });
  }
  return t("doc.pageRange", { start: startDisplay, end: endDisplay });
}

function formatAnnotationCount(count: number): string {
  return count === 1
    ? t("doc.annotationCountSingular", { count })
    : t("doc.annotationCountPlural", { count });
}

function formatSectionSubtitle(annotations: AnnotationData[]): string {
  const pageRange = computePageRangeLabel(annotations);
  const countText = formatAnnotationCount(annotations.length);
  const summary = pageRange ? `${pageRange} · ${countText}` : countText;
  return `<small>${escapeHtml(summary)}</small>`;
}

interface SectionGroup {
  title: string;
  annotations: AnnotationData[];
}

interface ChapterGroup {
  title: string;
  sections: SectionGroup[];
  allAnnotations: AnnotationData[];
}

interface AttachmentSections {
  chapters: ChapterGroup[];
  unassigned: AnnotationData[];
}

function groupAttachmentSections(
  annotations: AnnotationData[],
): AttachmentSections {
  const chapters: ChapterGroup[] = [];
  const unassigned: AnnotationData[] = [];

  let currentChapter: ChapterGroup | null = null;
  let currentSection: SectionGroup | null = null;

  for (const annotation of annotations) {
    const outline = getAnnotationOutline(annotation);
    const rawChapter = outline.chapter ? collapseNewlines(outline.chapter) : "";
    const rawSection = outline.section ? collapseNewlines(outline.section) : "";

    if (!rawChapter && !rawSection) {
      unassigned.push(annotation);
      continue;
    }

    const chapterTitle = rawChapter || rawSection;
    const sectionTitle = rawChapter ? rawSection : "";

    if (!currentChapter || currentChapter.title !== chapterTitle) {
      currentChapter = {
        title: chapterTitle,
        sections: [],
        allAnnotations: [],
      };
      chapters.push(currentChapter);
      currentSection = null;
    }

    if (!currentSection || currentSection.title !== sectionTitle) {
      currentSection = {
        title: sectionTitle,
        annotations: [],
      };
      currentChapter.sections.push(currentSection);
    }

    currentSection.annotations.push(annotation);
    currentChapter.allAnnotations.push(annotation);
  }

  return { chapters, unassigned };
}

interface CategoryDescriptor {
  key: string;
  heading: string;
  icon: string;
  color: string;
  colorRank: number;
  colorSortKey: string;
  priority: number;
  isUncategorized: boolean;
}

type BuiltInCategorySpec = Omit<
  BuiltInColorLabelSpec,
  "hex" | "defaultLabel" | "headingColor"
> & {
  readonly hex?: string;
};

const NEUTRAL_CATEGORY_COLOR = "#495057";

const QUOTE_CATEGORY_SPEC: BuiltInCategorySpec = {
  key: "quote",
  icon: "❝",
  headingKey: "doc.categoryHeading.quote",
  priority: 4,
  aliases: ["quote", "quotes"],
};

const BUILT_IN_CATEGORY_BY_ALIAS = new Map<string, BuiltInCategorySpec>(
  [...BUILT_IN_COLOR_LABELS, QUOTE_CATEGORY_SPEC].flatMap((spec) =>
    spec.aliases.map((alias) => [alias, spec] as const),
  ),
);

const COLOR_RANK_DEFAULT = 0;
const COLOR_RANK_FALLBACK = 1;
const COLOR_RANK_CUSTOM = 2;
const COLOR_RANK_NONE = 3;

function buildBuiltInDescriptor(
  spec: BuiltInCategorySpec,
  color: string,
  colorRank: number,
  colorSortKey: string,
): CategoryDescriptor {
  return {
    key: `builtin:${spec.key}`,
    heading: t(spec.headingKey),
    icon: spec.icon,
    color,
    colorRank,
    colorSortKey,
    priority: spec.priority,
    isUncategorized: false,
  };
}

function hasHigherColorPrecedence(
  candidate: CategoryDescriptor,
  current: CategoryDescriptor,
): boolean {
  if (candidate.colorRank !== current.colorRank) {
    return candidate.colorRank < current.colorRank;
  }
  return candidate.colorSortKey < current.colorSortKey;
}

function resolveAnnotationCategory(
  annotation: AnnotationData,
  colorMap: Readonly<Record<string, string>>,
): CategoryDescriptor {
  const rawColor = String(annotation.color || "").trim();
  const resolvedHeadingColor = rawColor
    ? resolveCategoryHeadingColor(rawColor)
    : null;
  if (resolvedHeadingColor) {
    const normColor = normalizeColorKey(rawColor);
    const mappedLabel = colorMap[normColor];
    if (mappedLabel) {
      const builtIn = BUILT_IN_CATEGORY_BY_ALIAS.get(
        mappedLabel.trim().toLowerCase(),
      );
      if (builtIn) {
        const isCanonicalDefault =
          builtIn.hex === resolvedHeadingColor.canonicalHex;
        return buildBuiltInDescriptor(
          builtIn,
          resolvedHeadingColor.color,
          isCanonicalDefault ? COLOR_RANK_DEFAULT : COLOR_RANK_CUSTOM,
          resolvedHeadingColor.canonicalHex,
        );
      }
      const cleanLabel = collapseNewlines(mappedLabel);
      return {
        key: `custom:${normColor}:${cleanLabel}`,
        heading: cleanLabel,
        icon: BUILT_IN_COLOR_BY_HEX.get(normColor)?.icon || "",
        color: resolvedHeadingColor.color,
        colorRank: COLOR_RANK_CUSTOM,
        colorSortKey: resolvedHeadingColor.canonicalHex,
        priority: 10,
        isUncategorized: false,
      };
    }
  }

  const format = annotation.format ?? DEFAULT_ANNOTATION_FORMAT;
  if (format.kind === "quote") {
    return buildBuiltInDescriptor(
      QUOTE_CATEGORY_SPEC,
      NEUTRAL_CATEGORY_COLOR,
      COLOR_RANK_FALLBACK,
      "",
    );
  }

  return {
    key: "uncategorized",
    heading: t("doc.uncategorizedHeading"),
    icon: "📝",
    color: NEUTRAL_CATEGORY_COLOR,
    colorRank: COLOR_RANK_NONE,
    colorSortKey: "",
    priority: 20,
    isUncategorized: true,
  };
}

interface CategoryGroup {
  descriptor: CategoryDescriptor;
  annotations: AnnotationData[];
}

function groupByCategory(
  annotations: AnnotationData[],
  colorMap: Readonly<Record<string, string>>,
): CategoryGroup[] {
  const groupsByKey = new Map<string, CategoryGroup>();

  for (const annotation of annotations) {
    const descriptor = resolveAnnotationCategory(annotation, colorMap);
    let group = groupsByKey.get(descriptor.key);
    if (!group) {
      group = { descriptor, annotations: [] };
      groupsByKey.set(descriptor.key, group);
    } else if (hasHigherColorPrecedence(descriptor, group.descriptor)) {
      group.descriptor = descriptor;
    }
    group.annotations.push(annotation);
  }

  return [...groupsByKey.values()].sort(
    (a, b) => a.descriptor.priority - b.descriptor.priority,
  );
}

interface AttachmentTocEntry {
  kind: "chapter" | "section" | "unassigned";
  title: string;
  slug: string;
}

interface RenderedAttachment {
  attachmentTitle: string;
  attachmentSlug: string;
  lines: string[];
  tocEntries: AttachmentTocEntry[];
  hasOutlines: boolean;
}

function renderCategoryList(
  attachment: AttachmentData,
  annotations: AnnotationData[],
  settings: PluginSettings,
  colorMap: Readonly<Record<string, string>>,
  slugTracker?: HeadingSlugTracker,
  imageMarkdownByKey?: ReadonlyMap<string, string>,
): string[] {
  const lines: string[] = [];
  const groups = groupByCategory(annotations, colorMap);
  const hasCategorized = groups.some(
    (group) => !group.descriptor.isUncategorized,
  );

  for (const group of groups) {
    const showHeading = !group.descriptor.isUncategorized || hasCategorized;
    if (showHeading) {
      const iconPrefix = group.descriptor.icon
        ? `${group.descriptor.icon} `
        : "";
      lines.push(
        `<h5 style="color:${group.descriptor.color};">${iconPrefix}${escapeHtml(group.descriptor.heading)} · ${group.annotations.length}</h5>`,
        "",
      );
    }

    group.annotations.forEach((annotation, index) => {
      lines.push(
        ...renderAnnotation(
          attachment,
          annotation,
          settings,
          getAnnotationOutline(annotation),
          index,
          slugTracker,
          imageMarkdownByKey,
        ),
      );
    });
  }

  return lines;
}

function renderAttachment(
  attachment: AttachmentData,
  sections: AttachmentSections,
  settings: PluginSettings,
  colorMap: Readonly<Record<string, string>>,
  slugTracker?: HeadingSlugTracker,
  imageMarkdownByKey?: ReadonlyMap<string, string>,
): RenderedAttachment {
  const lines: string[] = [];
  const registerSlug = (text: string): string =>
    slugTracker ? slugTracker.register(text) : "";
  const attachmentTitle = attachment.title || t("doc.pdfFallback");
  const attachmentHeadingText = `[${escapeLinkText(attachmentTitle)}](${attachment.uri})`;
  const attachmentSlug = registerSlug(attachmentHeadingText);
  lines.push(`### ${attachmentHeadingText}`, "");
  pushSeparator(lines);

  const tocEntries: AttachmentTocEntry[] = [];
  const { chapters, unassigned } = sections;

  chapters.forEach((chapter, chapterIdx) => {
    if (chapterIdx > 0) {
      pushSeparator(lines);
    }
    tocEntries.push({
      kind: "chapter",
      title: chapter.title,
      slug: registerSlug(chapter.title),
    });
    lines.push(
      `#### ${chapter.title}`,
      "",
      formatSectionSubtitle(chapter.allAnnotations),
      "",
    );

    chapter.sections.forEach((section, sectionIdx) => {
      if (sectionIdx > 0) {
        pushSeparator(lines);
      }
      if (section.title) {
        tocEntries.push({
          kind: "section",
          title: section.title,
          slug: registerSlug(section.title),
        });
        lines.push(
          `##### ${section.title}`,
          "",
          formatSectionSubtitle(section.annotations),
          "",
        );
      }
      lines.push(
        ...renderCategoryList(
          attachment,
          section.annotations,
          settings,
          colorMap,
          slugTracker,
          imageMarkdownByKey,
        ),
      );
    });
  });

  if (unassigned.length > 0) {
    if (chapters.length > 0) {
      pushSeparator(lines);
    }
    const unassignedTitle = t("doc.unassignedHeading");
    tocEntries.push({
      kind: "unassigned",
      title: unassignedTitle,
      slug: registerSlug(unassignedTitle),
    });
    lines.push(
      `#### ${unassignedTitle}`,
      "",
      `<small>${escapeHtml(t("doc.unassignedSubtitle"))}</small>`,
      "",
    );
    lines.push(
      ...renderCategoryList(
        attachment,
        unassigned,
        settings,
        colorMap,
        slugTracker,
        imageMarkdownByKey,
      ),
    );
  }

  return {
    attachmentTitle: collapseNewlines(attachmentTitle, false),
    attachmentSlug,
    lines,
    tocEntries,
    hasOutlines: chapters.length > 0,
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

function formatTocLine(indent: string, title: string, slug: string): string {
  return slug
    ? `${indent}- [${escapeLinkText(title)}](#${slug})`
    : `${indent}- ${title}`;
}

function renderAnnotationsSection(
  data: ItemData,
  settings: PluginSettings,
  createSlugTracker: (annotationsHeaderLines: string[]) => HeadingSlugTracker,
  imageMarkdownByKey?: ReadonlyMap<string, string>,
): string[] {
  const colorMap =
    settings.colorLabels === undefined
      ? DEFAULT_COLOR_LABELS
      : normalizeColorLabels(settings.colorLabels);
  const groupedAttachments = data.attachments
    .filter((attachment) => attachment.annotations.length > 0)
    .map((attachment) => ({
      attachment,
      sections: groupAttachmentSections(attachment.annotations),
    }));
  if (!groupedAttachments.length) return [];

  const outlineAttachmentCount = groupedAttachments.filter(
    ({ sections }) => sections.chapters.length > 0,
  ).length;
  const annotationsHeaderLines: string[] = [];
  pushSeparator(annotationsHeaderLines);
  annotationsHeaderLines.push(`## ${t("doc.annotations")}`, "");
  const lines: string[] = [...annotationsHeaderLines];

  const slugTracker =
    outlineAttachmentCount > 0
      ? createSlugTracker(annotationsHeaderLines)
      : undefined;

  const attachmentResults = groupedAttachments.map(({ attachment, sections }) =>
    renderAttachment(
      attachment,
      sections,
      settings,
      colorMap,
      slugTracker,
      imageMarkdownByKey,
    ),
  );

  if (slugTracker) {
    const multiAttachment = outlineAttachmentCount >= 2;
    lines.push(`### ${t("doc.toc")}`, "");
    for (const result of attachmentResults) {
      if (!result.hasOutlines) continue;
      if (multiAttachment) {
        lines.push(
          formatTocLine("", result.attachmentTitle, result.attachmentSlug),
        );
      }
      for (const entry of result.tocEntries) {
        const indent = " ".repeat(
          (multiAttachment ? 2 : 0) + (entry.kind === "section" ? 2 : 0),
        );
        lines.push(formatTocLine(indent, entry.title, entry.slug));
      }
    }
    lines.push("");
    pushSeparator(lines);
  }

  attachmentResults.forEach((result, attIdx) => {
    if (attIdx > 0) {
      pushSeparator(lines);
    }
    lines.push(...result.lines);
  });
  pushSeparator(lines);
  lines.push(`<small>${escapeHtml(t("doc.footer"))}</small>`, "");
  return lines;
}

function wrapManaged(data: ItemData, body: string[]): string {
  return [
    `<!-- zotero-joplin:begin item=${data.key} kind=document library=${data.libraryID} version=${data.version} -->`,
    "",
    ...body,
    "<!-- zotero-joplin:end -->",
    "",
  ].join("\n");
}

export interface FormatDocumentOptions {
  imageMarkdownByKey?: ReadonlyMap<string, string>;
}

function renderCombinedBody(
  data: ItemData,
  settings: PluginSettings,
  options?: FormatDocumentOptions,
): string[] {
  const leadingLines = [
    ...renderItemHeader(data),
    ...renderMetadata(data, settings),
    ...renderNotesSection(data),
  ];
  const annotationsLines = renderAnnotationsSection(
    data,
    settings,
    (annotationsHeaderLines) => {
      const preTocLines = [
        ...leadingLines,
        ...annotationsHeaderLines,
        `### ${t("doc.toc")}`,
        "",
      ].flatMap((line) => line.split(/\r?\n/));
      const tracker = new HeadingSlugTracker();
      for (const heading of scanMarkdownHeadings(preTocLines)) {
        tracker.register(heading.text);
      }
      return tracker;
    },
    options?.imageMarkdownByKey,
  );
  return [...leadingLines, ...annotationsLines];
}

/**
 * Single-document export: one Joplin note per Zotero item containing
 * literature metadata, child notes, and PDF annotations.
 */
export function formatDocumentNote(
  data: ItemData,
  settings: PluginSettings,
  options?: FormatDocumentOptions,
): string {
  return wrapManaged(data, renderCombinedBody(data, settings, options));
}
