import fs from "node:fs";
import path from "node:path";
import {
  deterministicFolderId,
  deterministicNoteId,
  getSettings,
  mergeManagedRegion,
  parseImageResources,
} from "../src/modules/sync";
import {
  DEFAULT_COLOR_LABELS,
  normalizeColorKey,
  parseColorLabels,
} from "../src/modules/formatter";
import { config } from "../package.json";
import { ItemData } from "../src/modules/types";
import {
  normalizeFixedSegments,
  resolveDefaultTarget,
  ROOT_NOTEBOOK,
} from "../src/modules/target";
import {
  generateNoteId,
  makeUserData,
  paperKey,
  parseUserData,
  parseUserDataTags,
} from "../src/modules/noteIdentity";

const data = {
  key: "ABCD1234",
  libraryID: 1,
} as ItemData;

const literature = await deterministicNoteId(data, "literature");
const notes = await deterministicNoteId(data, "notes");
const annotations = await deterministicNoteId(data, "annotations");
const folder = await deterministicFolderId(data);

const randomId = await generateNoteId(data);
const randomId2 = await generateNoteId(data);
if (!/^[0-9a-f]{32}$/.test(randomId)) {
  throw new Error(`Invalid random note id: ${randomId}`);
}
if (randomId === randomId2) {
  throw new Error("random note ids should not collide");
}
if (paperKey(data) !== "1:ABCD1234") {
  throw new Error("note map key mismatch");
}
const userData = makeUserData(data);
if (parseUserData(userData) !== "1:ABCD1234") {
  throw new Error("user_data round-trip failed");
}
if (parseUserData("{}") !== null) {
  throw new Error("foreign user_data should be ignored");
}
const taggedUserData = makeUserData(data, [
  " important ",
  "to-read",
  "important",
  "",
]);
if (parseUserDataTags(taggedUserData).join(",") !== "important,to-read") {
  throw new Error("user_data tag round-trip failed");
}
if (parseUserDataTags("{}").length !== 0) {
  throw new Error("foreign user_data tags should be empty");
}

const pathCases: Array<[string, string]> = [
  ["", "Zotero"],
  ["Papers", "Zotero/Papers"],
  ["Zotero/Papers", "Zotero/Papers"],
  ["/Zotero/Papers", "Zotero/Papers"],
  ["Other/Papers", "Zotero/Other/Papers"],
];
for (const [input, expected] of pathCases) {
  const actual = normalizeFixedSegments(input).join("/");
  if (actual !== expected) {
    throw new Error(
      `normalizeFixedSegments(${input}) = ${actual}, expected ${expected}`,
    );
  }
}
if (ROOT_NOTEBOOK !== "Zotero") throw new Error("root notebook mismatch");

const fixedTarget = resolveDefaultTarget({
  defaultLocationSource: "fixed",
  notebookName: "",
} as any);
if (fixedTarget.segments.join("/") !== ROOT_NOTEBOOK) {
  throw new Error("empty default notebook should resolve to Zotero root");
}

const markerBody =
  "![Zotero annotation image](:/0123456789abcdef0123456789abcdef)<!-- zotero-joplin-image:ANN1:abc123 -->";
const parsedImage = parseImageResources(markerBody).get("ANN1");
if (
  !parsedImage ||
  parsedImage.resourceId !== "0123456789abcdef0123456789abcdef" ||
  parsedImage.hash !== "abc123"
) {
  throw new Error("image resource marker parse failed");
}

const legacyMarkerBody =
  "![Zotero 注释图片](:/fedcba9876543210fedcba9876543210)<!-- zotero-joplin-image:ANN2:def456 -->";
const parsedLegacyImage = parseImageResources(legacyMarkerBody).get("ANN2");
if (
  !parsedLegacyImage ||
  parsedLegacyImage.resourceId !== "fedcba9876543210fedcba9876543210" ||
  parsedLegacyImage.hash !== "def456"
) {
  throw new Error("legacy image resource marker parse failed");
}

for (const id of [literature, notes, annotations, folder]) {
  if (!/^[0-9a-f]{32}$/.test(id)) {
    throw new Error(`Invalid id: ${id}`);
  }
}
if (new Set([literature, notes, annotations, folder]).size !== 4) {
  throw new Error("IDs should be distinct per kind");
}
const literature2 = await deterministicNoteId(data, "literature");
if (literature !== literature2) throw new Error("deterministic id changed");

const generated = `<!-- zotero-joplin:begin item=ABCD1234 kind=literature -->\nnew\n<!-- zotero-joplin:end -->`;
const existing = `My notes\n\n<!-- zotero-joplin:begin item=ABCD1234 kind=literature -->\nold\n<!-- zotero-joplin:end -->\n\nAfter`;
const merged = mergeManagedRegion(existing, generated);
if (!merged || !merged.includes("My notes") || !merged.includes("After")) {
  throw new Error(`merge lost surrounding text: ${merged}`);
}
if (merged.includes("old") || !merged.includes("new")) {
  throw new Error(`merge did not replace block: ${merged}`);
}
if (mergeManagedRegion("no markers", generated) !== null) {
  throw new Error("missing markers should return null");
}

// mergeManagedRegion preserves edited/deleted Personal Notes and surrounding user content across repeated merges
{
  const blockV1 = [
    "<!-- zotero-joplin:begin item=ABCD1234 kind=document library=1 version=1 -->",
    "",
    "# Paper Title",
    "",
    "v1 body",
    "",
    "<!-- zotero-joplin:end -->",
    "",
  ].join("\n");
  const blockV2 = [
    "<!-- zotero-joplin:begin item=ABCD1234 kind=document library=1 version=2 -->",
    "",
    "# Paper Title",
    "",
    "v2 body",
    "",
    "<!-- zotero-joplin:end -->",
    "",
  ].join("\n");

  const withEditedStudyNotes = [
    "Top user preamble",
    "",
    blockV1.trimEnd(),
    "",
    "## My Study Notes",
    "",
    "Edited personal takeaways.",
    "",
  ].join("\n");

  const mergedOnce = mergeManagedRegion(withEditedStudyNotes, blockV2);
  if (!mergedOnce) {
    throw new Error("expected mergeManagedRegion to succeed with markers");
  }
  const mergedTwice = mergeManagedRegion(mergedOnce, blockV2);
  if (
    !mergedTwice ||
    !mergedTwice.startsWith("Top user preamble\n\n") ||
    !mergedTwice.includes("v2 body") ||
    mergedTwice.includes("v1 body") ||
    !mergedTwice.endsWith(
      "## My Study Notes\n\nEdited personal takeaways.\n",
    ) ||
    mergedTwice.split("<!-- zotero-joplin:begin").length - 1 !== 1 ||
    mergedTwice.split("<!-- zotero-joplin:end -->").length - 1 !== 1
  ) {
    throw new Error(
      `Repeated merge corrupted surrounding/edited Personal Notes:\n${mergedTwice}`,
    );
  }

  const deletedPersonalNotes = blockV1;
  const mergedDeleted = mergeManagedRegion(deletedPersonalNotes, blockV2);
  if (
    !mergedDeleted ||
    mergedDeleted.includes("## My Study Notes") ||
    !mergedDeleted.includes("v2 body") ||
    mergedDeleted.split("<!-- zotero-joplin:begin").length - 1 !== 1
  ) {
    throw new Error(
      `Deleted Personal Notes must remain absent on merge:\n${mergedDeleted}`,
    );
  }

  // Literal '$' replacement sequences ($$, $&, $') inside generated content must not expand
  const dollarBlock = [
    "<!-- zotero-joplin:begin item=ABCD1234 kind=document library=1 version=3 -->",
    "",
    "Formula $$x^2$$, ampersand token $&, and trailing token $' stay literal.",
    "",
    "<!-- zotero-joplin:end -->",
    "",
  ].join("\n");
  const expectedMergedDollar = [
    "Top user preamble\r\n",
    dollarBlock.trim(),
    "\r\n## My Study Notes\n\nKeep byte-for-byte tail.\n",
  ].join("\n");
  const preExistingDollarNote = [
    "Top user preamble\r\n",
    blockV1.trim(),
    "\r\n## My Study Notes\n\nKeep byte-for-byte tail.\n",
  ].join("\n");

  const dollarOnce = mergeManagedRegion(preExistingDollarNote, dollarBlock);
  if (dollarOnce !== expectedMergedDollar) {
    throw new Error(
      `mergeManagedRegion expanded $-sequences or altered surrounding bytes:\n${dollarOnce}`,
    );
  }
  const dollarTwice = mergeManagedRegion(dollarOnce, dollarBlock);
  if (dollarTwice !== expectedMergedDollar) {
    throw new Error(
      `Repeated merge with $-sequences altered content or duplicated block:\n${dollarTwice}`,
    );
  }
}

// Color label normalization and parsing
if (normalizeColorKey("#FFD400") !== "#ffd400") {
  throw new Error("normalizeColorKey should lowercase #hex");
}
if (normalizeColorKey("ffd400") !== "#ffd400") {
  throw new Error("normalizeColorKey should prepend # to bare hex");
}
if (normalizeColorKey("  ") !== "") {
  throw new Error("normalizeColorKey should trim blank strings");
}

const parsedColors = parseColorLabels(
  JSON.stringify({
    " #FFD400 ": " Key Concept ",
    "2ea8e5": "Example",
    "": "Ignored empty key",
    "#ff6666": "   ",
    "#5fb236": 42,
  }),
);
if (
  parsedColors["#ffd400"] !== "Key Concept" ||
  parsedColors["#2ea8e5"] !== "Example" ||
  Object.keys(parsedColors).length !== 2
) {
  throw new Error(
    `parseColorLabels unexpected output: ${JSON.stringify(parsedColors)}`,
  );
}

let invalidReason = "";
const malformed = parseColorLabels("{bad json", (reason) => {
  invalidReason = reason;
});
if (Object.keys(malformed).length !== 0 || !invalidReason) {
  throw new Error("malformed colorLabels should warn and return {}");
}

let arrayReason = "";
const nonObject = parseColorLabels('["#ffd400"]', (reason) => {
  arrayReason = reason;
});
if (Object.keys(nonObject).length !== 0 || !arrayReason) {
  throw new Error("non-object colorLabels should warn and return {}");
}

let emptyReason = "";
const emptyString = parseColorLabels("", (reason) => {
  emptyReason = reason;
});
if (Object.keys(emptyString).length !== 0 || !emptyReason) {
  throw new Error("empty string colorLabels should warn and return {}");
}

let whitespaceReason = "";
const whitespaceString = parseColorLabels("   \t\n ", (reason) => {
  whitespaceReason = reason;
});
if (Object.keys(whitespaceString).length !== 0 || !whitespaceReason) {
  throw new Error("whitespace-only colorLabels should warn and return {}");
}

let unsetWarned = false;
const fromUndefined = parseColorLabels(undefined, () => {
  unsetWarned = true;
});
const fromNull = parseColorLabels(null, () => {
  unsetWarned = true;
});
if (
  Object.keys(fromUndefined).length !== 0 ||
  Object.keys(fromNull).length !== 0 ||
  unsetWarned
) {
  throw new Error(
    "undefined/null colorLabels should return {} without warning",
  );
}

// Built-in default Color Label mappings and addon/prefs.js parity check
{
  const expectedDefaults: Record<string, string> = {
    "#ffd400": "Important Concept",
    "#5fb236": "Definition",
    "#2ea8e5": "Example",
    "#ff6666": "Question / Problem",
  };
  const defaultKeys = Object.keys(DEFAULT_COLOR_LABELS);
  if (defaultKeys.length !== 4) {
    throw new Error(
      `DEFAULT_COLOR_LABELS expected 4 entries, got ${defaultKeys.length}`,
    );
  }
  for (const [hex, label] of Object.entries(expectedDefaults)) {
    if (DEFAULT_COLOR_LABELS[hex] !== label) {
      throw new Error(
        `DEFAULT_COLOR_LABELS[${hex}] = ${DEFAULT_COLOR_LABELS[hex]}, expected ${label}`,
      );
    }
  }

  const prefsSource = fs.readFileSync(
    path.resolve(process.cwd(), "addon/prefs.js"),
    "utf8",
  );
  const loadedPrefs = new Map<string, unknown>();
  const collectPref = (key: string, value: unknown) => {
    loadedPrefs.set(key, value);
  };
  new Function("pref", prefsSource)(collectPref);

  const rawPrefColorLabels = loadedPrefs.get("colorLabels");
  if (typeof rawPrefColorLabels !== "string") {
    throw new Error(
      `addon/prefs.js colorLabels must be a JSON string, got ${typeof rawPrefColorLabels}`,
    );
  }
  let parityError = "";
  const parsedFromPrefs = parseColorLabels(rawPrefColorLabels, (reason) => {
    parityError = reason;
  });
  if (parityError) {
    throw new Error(
      `addon/prefs.js colorLabels failed parseColorLabels: ${parityError}`,
    );
  }
  const prefKeys = Object.keys(parsedFromPrefs);
  if (prefKeys.length !== defaultKeys.length) {
    throw new Error(
      `addon/prefs.js colorLabels parity mismatch: expected ${defaultKeys.length} keys, got ${prefKeys.length}`,
    );
  }
  for (const key of defaultKeys) {
    if (parsedFromPrefs[key] !== DEFAULT_COLOR_LABELS[key]) {
      throw new Error(
        `addon/prefs.js colorLabels[${key}] = ${parsedFromPrefs[key]}, expected ${DEFAULT_COLOR_LABELS[key]}`,
      );
    }
  }
}

// getSettings preference defaults, authoritative overrides, and safe fallbacks
{
  const prevZotero = (globalThis as any).Zotero;
  try {
    let logFileContent = "";
    const store = new Map<string, unknown>([
      [`${config.prefsPrefix}.loggingEnabled`, true],
    ]);
    (globalThis as any).Zotero = {
      Prefs: {
        get: (key: string) => store.get(key),
      },
      DataDirectory: { dir: "/tmp" },
      File: {
        pathToFile: (filePath: string) => filePath,
        getContentsAsync: async () => logFileContent,
        putContentsAsync: async (_filePath: string, content: string) => {
          logFileContent = content;
        },
      },
    };

    // 1. Unset (undefined) colorLabels falls back to built-in 4-color defaults
    const unsetSettings = getSettings();
    if (unsetSettings.includeStudyNotes !== true) {
      throw new Error("includeStudyNotes should default to true when unset");
    }
    if (
      Object.keys(unsetSettings.colorLabels || {}).length !== 4 ||
      unsetSettings.colorLabels?.["#ffd400"] !== "Important Concept" ||
      unsetSettings.colorLabels?.["#5fb236"] !== "Definition" ||
      unsetSettings.colorLabels?.["#2ea8e5"] !== "Example" ||
      unsetSettings.colorLabels?.["#ff6666"] !== "Question / Problem"
    ) {
      throw new Error(
        `unset colorLabels should fall back to built-in defaults, got ${JSON.stringify(unsetSettings.colorLabels)}`,
      );
    }
    // Mutating returned map must not affect DEFAULT_COLOR_LABELS
    unsetSettings.colorLabels!["#ffd400"] = "Mutated";
    if (DEFAULT_COLOR_LABELS["#ffd400"] !== "Important Concept") {
      throw new Error("DEFAULT_COLOR_LABELS must remain immutable");
    }

    // 2. Explicit "{}" disables all built-in mappings
    store.set(`${config.prefsPrefix}.colorLabels`, "{}");
    const optOut = getSettings();
    if (Object.keys(optOut.colorLabels || {}).length !== 0) {
      throw new Error(
        `explicit '{}' should disable all mappings, got ${JSON.stringify(optOut.colorLabels)}`,
      );
    }

    // 3. Partial custom map replaces defaults rather than merging, skipping non-string/blank values
    store.set(`${config.prefsPrefix}.includeStudyNotes`, false);
    store.set(
      `${config.prefsPrefix}.colorLabels`,
      JSON.stringify({
        FFD400: "Important",
        "#5fb236": "   ",
        "#2ea8e5": 42,
        "#ff6666": null,
        "": "Ignored",
        "#aabbcc": "Custom Accent",
      }),
    );
    const configured = getSettings();
    if (configured.includeStudyNotes !== false) {
      throw new Error("includeStudyNotes=false should be respected");
    }
    if (
      Object.keys(configured.colorLabels || {}).length !== 2 ||
      configured.colorLabels?.["#ffd400"] !== "Important" ||
      configured.colorLabels?.["#aabbcc"] !== "Custom Accent" ||
      "#5fb236" in (configured.colorLabels || {}) ||
      "#2ea8e5" in (configured.colorLabels || {}) ||
      "#ff6666" in (configured.colorLabels || {})
    ) {
      throw new Error(
        `partial/custom colorLabels in getSettings should replace defaults and skip invalid entries, got ${JSON.stringify(configured.colorLabels)}`,
      );
    }

    // 3b. HTML-special characters in valid custom colorLabels remain intact in getSettings()
    store.set(
      `${config.prefsPrefix}.colorLabels`,
      JSON.stringify({
        "#ffd400": '  Idea & <Tag> "1"\nLine2  ',
      }),
    );
    const specialCharSettings = getSettings();
    if (
      specialCharSettings.colorLabels?.["#ffd400"] !== 'Idea & <Tag> "1"\nLine2'
    ) {
      throw new Error(
        `getSettings should trim without stripping HTML characters, got ${JSON.stringify(specialCharSettings.colorLabels)}`,
      );
    }

    // 4. Malformed, empty, whitespace, and non-object JSON log warning and fall back to {}
    for (const invalidValue of [
      "{not-valid",
      "",
      "   \t\n ",
      '["#ffd400"]',
      "42",
      "null",
    ]) {
      logFileContent = "";
      store.set(`${config.prefsPrefix}.colorLabels`, invalidValue);
      const recovered = getSettings();
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (Object.keys(recovered.colorLabels || {}).length !== 0) {
        throw new Error(
          `invalid colorLabels (${JSON.stringify(invalidValue)}) in getSettings should fall back to {}`,
        );
      }
      if (!logFileContent.includes("Invalid colorLabels preference ignored")) {
        throw new Error(
          `invalid colorLabels (${JSON.stringify(invalidValue)}) should log a warning, got: ${logFileContent}`,
        );
      }
    }
  } finally {
    (globalThis as any).Zotero = prevZotero;
  }
}

console.log(
  "sync utils test: OK",
  JSON.stringify({ literature, notes, annotations, folder }),
);
