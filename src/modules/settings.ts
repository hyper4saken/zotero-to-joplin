import { logWarn } from "../utils/logger";
import { getPref } from "../utils/prefs";
import type { MessageKey } from "./i18n";
import { PluginSettings } from "./types";

export interface BuiltInColorLabelSpec {
  readonly key: string;
  readonly hex: string;
  readonly defaultLabel: string;
  readonly headingColor: string;
  readonly icon: string;
  readonly headingKey: MessageKey;
  readonly priority: number;
  readonly aliases: readonly string[];
}

/**
 * Co-located built-in 4-color Color Label definitions: hex color, default
 * label, heading styling, sort priority, and recognized label aliases.
 */
export const BUILT_IN_COLOR_LABELS: readonly BuiltInColorLabelSpec[] =
  Object.freeze([
    Object.freeze({
      key: "important-concept",
      hex: "#ffd400",
      defaultLabel: "Important Concept",
      headingColor: "#8a6500",
      icon: "🟡 ✦",
      headingKey: "doc.categoryHeading.importantConcept",
      priority: 1,
      aliases: Object.freeze(["important concept", "important concepts"]),
    }),
    Object.freeze({
      key: "definition",
      hex: "#5fb236",
      defaultLabel: "Definition",
      headingColor: "#347b25",
      icon: "🟢 ◆",
      headingKey: "doc.categoryHeading.definition",
      priority: 0,
      aliases: Object.freeze(["definition", "definitions"]),
    }),
    Object.freeze({
      key: "example",
      hex: "#2ea8e5",
      defaultLabel: "Example",
      headingColor: "#176b9a",
      icon: "🔵 ⚗",
      headingKey: "doc.categoryHeading.example",
      priority: 2,
      aliases: Object.freeze(["example", "examples"]),
    }),
    Object.freeze({
      key: "question-problem",
      hex: "#ff6666",
      defaultLabel: "Question / Problem",
      headingColor: "#b52e2e",
      icon: "🔴 ❓",
      headingKey: "doc.categoryHeading.questionProblem",
      priority: 3,
      aliases: Object.freeze(["question / problem", "questions / problems"]),
    }),
  ]);

/**
 * Built-in default semantic Color Label mappings keyed by normalized lowercase
 * `#hex` color, used when `colorLabels` is unset (`undefined`).
 */
export const DEFAULT_COLOR_LABELS: Readonly<Record<string, string>> =
  Object.freeze(
    Object.fromEntries(
      BUILT_IN_COLOR_LABELS.map((spec) => [spec.hex, spec.defaultLabel]),
    ),
  );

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
 * Normalize a raw color-to-label mapping into lowercase `#hex` keys with
 * trimmed non-empty string labels, safely returning `{}` for non-objects.
 */
export function normalizeColorLabels(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const labels: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const normalizedKey = normalizeColorKey(key);
    if (!normalizedKey || typeof value !== "string") continue;
    const label = value.trim();
    if (!label) continue;
    labels[normalizedKey] = label;
  }
  return labels;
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

  return normalizeColorLabels(parsed);
}

export function getSettings(): PluginSettings {
  const mode = String(getPref("exportLocationMode") || "default");
  const source = String(getPref("defaultLocationSource") || "fixed");
  const rawStudyNotes = getPref("includeStudyNotes");
  const rawColorLabels = getPref("colorLabels");
  return {
    joplinBaseUrl:
      String(getPref("joplinBaseUrl") || "").trim() || "http://127.0.0.1:41184",
    joplinToken: String(getPref("joplinToken") || "").trim(),
    notebookName: String(getPref("notebookName") || "").trim(),
    exportLocationMode: mode === "ask" ? "ask" : "default",
    defaultLocationSource: source === "collections" ? "collections" : "fixed",
    includeImages: Boolean(getPref("includeImages")),
    includeAbstract: Boolean(getPref("includeAbstract")),
    includeTags: Boolean(getPref("includeTags")),
    includeStudyNotes:
      rawStudyNotes === undefined ? true : Boolean(rawStudyNotes),
    colorLabels:
      rawColorLabels === undefined
        ? { ...DEFAULT_COLOR_LABELS }
        : parseColorLabels(rawColorLabels, (reason) => {
            void logWarn(`Invalid colorLabels preference ignored: ${reason}`);
          }),
  };
}
