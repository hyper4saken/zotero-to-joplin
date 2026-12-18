import { handleAnnotationContextMenu } from "../src/modules/annotationContextMenu";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

interface MockAnnotationConfig {
  key: string;
  type: string;
  tags?: string[];
}

interface AppendedMenuItem {
  label: string;
  onCommand: () => void | Promise<void>;
}

interface RunMenuOptions {
  lastCodeLanguage?: string;
  promptCodeLanguage?: (defaultValue: string) => string | null;
}

function runMenu(
  annotations: MockAnnotationConfig[],
  ids: string[],
  options: RunMenuOptions = {},
) {
  const prevZotero = (globalThis as any).Zotero;
  const itemsByKey = new Map<string, any>();
  const saveCounts = new Map<string, number>();
  const prefs = new Map<string, any>([
    [
      "extensions.zotero.zoterojoplin.lastCodeLanguage",
      options.lastCodeLanguage ?? "",
    ],
  ]);

  for (const ann of annotations) {
    const tagList = [...(ann.tags ?? [])];
    saveCounts.set(ann.key, 0);
    itemsByKey.set(ann.key, {
      key: ann.key,
      isAnnotation: () => true,
      annotationType: ann.type,
      getTags: () => tagList.map((tag) => ({ tag })),
      removeTag: (tagName: string) => {
        const index = tagList.indexOf(tagName);
        if (index === -1) return false;
        tagList.splice(index, 1);
        return true;
      },
      addTag: (tagName: string) => {
        if (tagList.includes(tagName)) return false;
        tagList.push(tagName);
        return true;
      },
      saveTx: async () => {
        saveCounts.set(ann.key, (saveCounts.get(ann.key) ?? 0) + 1);
        return true;
      },
      _tags: tagList,
    });
  }

  const mockZotero = {
    Items: {
      getByLibraryAndKey: (libraryID: number, key: string) =>
        libraryID === 1 ? (itemsByKey.get(key) ?? null) : null,
      get: () => null,
    },
    Prefs: {
      get: (key: string) => prefs.get(key),
      set: (key: string, value: any) => {
        prefs.set(key, value);
      },
    },
  };

  const withMockZotero = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    const savedPrev = (globalThis as any).Zotero;
    (globalThis as any).Zotero = mockZotero;
    try {
      return await fn();
    } finally {
      (globalThis as any).Zotero = savedPrev;
    }
  };

  const appended: AppendedMenuItem[] = [];
  const savedPrev = (globalThis as any).Zotero;
  (globalThis as any).Zotero = mockZotero;
  try {
    handleAnnotationContextMenu(
      {
        reader: {
          _item: { libraryID: 1 },
        } as any,
        doc: {} as any,
        params: { ids, currentID: ids[0] ?? "", x: 0, y: 0 },
        append: (item: AppendedMenuItem) => {
          appended.push(item);
        },
        type: "createAnnotationContextMenu",
      },
      options.promptCodeLanguage
        ? { promptCodeLanguage: options.promptCodeLanguage }
        : undefined,
    );
  } finally {
    (globalThis as any).Zotero = savedPrev;
  }

  return {
    appended,
    itemsByKey,
    saveCounts,
    prefs,
    runCommand: (item: AppendedMenuItem) =>
      withMockZotero(() => item.onCommand()),
  };
}

// 1. Non-text annotations (image/ink only) do not get format menu items
{
  const { appended } = runMenu(
    [
      { key: "IMG1", type: "image" },
      { key: "INK1", type: "ink" },
    ],
    ["IMG1", "INK1"],
  );
  assert(
    appended.length === 0,
    `Expected no menu items for image/ink selection, got ${appended.map((i) => i.label).join(", ")}`,
  );
}

// 2. Single default highlight shows ✓ on Plain Paragraph (Default)
{
  const { appended } = runMenu([{ key: "H1", type: "highlight" }], ["H1"]);
  assert(
    appended.map((i) => i.label).join(" | ") ===
      "✓ Joplin: Plain Paragraph (Default) | Joplin: Quote | Joplin: Code Block…",
    `Unexpected labels for default highlight: ${appended.map((i) => i.label).join(" | ")}`,
  );
}

// 3. Single legacy underline tagged joplin:plain shows ✓ on Plain Paragraph (Default), and joplin:quote shows ✓ on Quote
{
  const plainLegacy = runMenu(
    [{ key: "U1", type: "underline", tags: ["joplin:plain", "keep"] }],
    ["U1"],
  );
  assert(
    plainLegacy.appended.map((i) => i.label).join(" | ") ===
      "✓ Joplin: Plain Paragraph (Default) | Joplin: Quote | Joplin: Code Block…",
    `Unexpected labels for legacy plain underline: ${plainLegacy.appended.map((i) => i.label).join(" | ")}`,
  );

  const explicitQuote = runMenu(
    [{ key: "H1", type: "highlight", tags: ["joplin:quote", "keep"] }],
    ["H1"],
  );
  assert(
    explicitQuote.appended.map((i) => i.label).join(" | ") ===
      "Joplin: Plain Paragraph (Default) | ✓ Joplin: Quote | Joplin: Code Block…",
    `Unexpected labels for explicit quote highlight: ${explicitQuote.appended.map((i) => i.label).join(" | ")}`,
  );
}

// 4. Mixed selection (default plain highlight + joplin:quote underline + ignored image) shows no ✓
{
  const { appended } = runMenu(
    [
      { key: "H1", type: "highlight" },
      { key: "U1", type: "underline", tags: ["joplin:quote"] },
      { key: "IMG1", type: "image" },
    ],
    ["H1", "U1", "IMG1"],
  );
  assert(
    appended.map((i) => i.label).join(" | ") ===
      "Joplin: Plain Paragraph (Default) | Joplin: Quote | Joplin: Code Block…",
    `Unexpected labels for mixed selection: ${appended.map((i) => i.label).join(" | ")}`,
  );
}

// 5. Choosing Quote replaces prior format tags across multi-select and preserves user tags
{
  const { appended, itemsByKey, saveCounts } = runMenu(
    [
      {
        key: "H1",
        type: "highlight",
        tags: ["joplin:code:bash", "keep-a"],
      },
      {
        key: "U1",
        type: "underline",
        tags: ["joplin:plain", "keep-b"],
      },
      {
        key: "IMG1",
        type: "image",
        tags: ["img-tag"],
      },
    ],
    ["H1", "U1", "IMG1"],
  );

  const quoteItem = appended.find((i) => i.label.includes("Joplin: Quote"));
  assert(quoteItem, "Missing Quote menu item");
  await quoteItem!.onCommand();

  assert(
    itemsByKey.get("H1")._tags.join(",") === "keep-a,joplin:quote",
    `H1 tags mismatch after Quote: ${itemsByKey.get("H1")._tags.join(",")}`,
  );
  assert(
    itemsByKey.get("U1")._tags.join(",") === "keep-b,joplin:quote",
    `U1 tags mismatch after Quote: ${itemsByKey.get("U1")._tags.join(",")}`,
  );
  assert(
    itemsByKey.get("IMG1")._tags.join(",") === "img-tag",
    `IMG1 should stay untouched: ${itemsByKey.get("IMG1")._tags.join(",")}`,
  );
  assert(saveCounts.get("H1") === 1, "H1 should be saved once");
  assert(saveCounts.get("U1") === 1, "U1 should be saved once");
  assert(saveCounts.get("IMG1") === 0, "IMG1 should not be saved");
}

// 6. Choosing Plain Paragraph (Default) removes all format tags while preserving user tags
{
  const { appended, itemsByKey, saveCounts } = runMenu(
    [
      {
        key: "H1",
        type: "highlight",
        tags: ["joplin:quote", "keep-a"],
      },
      {
        key: "U1",
        type: "underline",
        tags: ["joplin:code:sql", "keep-b"],
      },
      {
        key: "H2",
        type: "highlight",
        tags: ["joplin:plain", "keep-c"],
      },
    ],
    ["H1", "U1", "H2"],
  );

  const plainItem = appended.find((i) =>
    i.label.includes("Plain Paragraph (Default)"),
  );
  assert(plainItem, "Missing Plain Paragraph (Default) menu item");
  await plainItem!.onCommand();

  assert(
    itemsByKey.get("H1")._tags.join(",") === "keep-a",
    `H1 tags mismatch after Plain reset: ${itemsByKey.get("H1")._tags.join(",")}`,
  );
  assert(
    itemsByKey.get("U1")._tags.join(",") === "keep-b",
    `U1 tags mismatch after Plain reset: ${itemsByKey.get("U1")._tags.join(",")}`,
  );
  assert(
    itemsByKey.get("H2")._tags.join(",") === "keep-c",
    `H2 tags mismatch after Plain reset: ${itemsByKey.get("H2")._tags.join(",")}`,
  );
  assert(saveCounts.get("H1") === 1, "H1 should be saved once");
  assert(saveCounts.get("U1") === 1, "U1 should be saved once");
  assert(saveCounts.get("H2") === 1, "H2 should be saved once");
}

// 7. Multi-select shared Plain (untagged + legacy joplin:plain) shows ✓, and mixed Code + Plain shows no ✓
{
  const sharedPlain = runMenu(
    [
      { key: "H1", type: "highlight", tags: ["keep-untagged"] },
      { key: "U1", type: "underline", tags: ["joplin:plain", "keep"] },
    ],
    ["H1", "U1"],
  );
  assert(
    sharedPlain.appended.map((i) => i.label).join(" | ") ===
      "✓ Joplin: Plain Paragraph (Default) | Joplin: Quote | Joplin: Code Block…",
    `Expected shared plain checkmark across untagged + joplin:plain multi-select: ${sharedPlain.appended.map((i) => i.label).join(" | ")}`,
  );

  const mixedCodePlain = runMenu(
    [
      { key: "H1", type: "highlight", tags: ["joplin:code:bash"] },
      { key: "U1", type: "underline", tags: ["joplin:plain"] },
    ],
    ["H1", "U1"],
  );
  assert(
    mixedCodePlain.appended.map((i) => i.label).join(" | ") ===
      "Joplin: Plain Paragraph (Default) | Joplin: Quote | Joplin: Code Block…",
    `Expected no checkmark on mixed code+plain selection: ${mixedCodePlain.appended.map((i) => i.label).join(" | ")}`,
  );
}

// 8. Code Block active labels: untyped, typed, and mixed languages
{
  const untyped = runMenu(
    [{ key: "H1", type: "highlight", tags: ["joplin:code"] }],
    ["H1"],
  );
  assert(
    untyped.appended.map((i) => i.label).join(" | ") ===
      "Joplin: Plain Paragraph (Default) | Joplin: Quote | ✓ Joplin: Code Block…",
    `Expected active untyped Code Block label: ${untyped.appended.map((i) => i.label).join(" | ")}`,
  );

  const typed = runMenu(
    [
      { key: "H1", type: "highlight", tags: ["joplin:code:bash"] },
      { key: "U1", type: "underline", tags: ["joplin:code:bash"] },
    ],
    ["H1", "U1"],
  );
  assert(
    typed.appended.map((i) => i.label).join(" | ") ===
      "Joplin: Plain Paragraph (Default) | Joplin: Quote | ✓ Joplin: Code Block (bash)…",
    `Expected active typed Code Block label: ${typed.appended.map((i) => i.label).join(" | ")}`,
  );

  const mixedLanguages = runMenu(
    [
      { key: "H1", type: "highlight", tags: ["joplin:code:bash"] },
      { key: "U1", type: "underline", tags: ["joplin:code:sql"] },
    ],
    ["H1", "U1"],
  );
  assert(
    mixedLanguages.appended.map((i) => i.label).join(" | ") ===
      "Joplin: Plain Paragraph (Default) | Joplin: Quote | Joplin: Code Block…",
    `Expected no checkmark when Code Languages differ: ${mixedLanguages.appended.map((i) => i.label).join(" | ")}`,
  );
}

// 9. Code Block prompt pre-fill precedence (shared language > lastCodeLanguage), cancel no-op, typed + blank persistence
{
  const prefKey = "extensions.zotero.zoterojoplin.lastCodeLanguage";

  // 9a. Shared existing Code Language takes precedence over lastCodeLanguage, and cancel is a no-op
  let seenDefault = "";
  const cancelRun = runMenu(
    [{ key: "H1", type: "highlight", tags: ["joplin:code:java", "keep"] }],
    ["H1"],
    {
      lastCodeLanguage: "python",
      promptCodeLanguage: (defaultValue) => {
        seenDefault = defaultValue;
        return null;
      },
    },
  );
  const cancelCodeItem = cancelRun.appended.find((i) =>
    i.label.includes("Code Block"),
  )!;
  await cancelRun.runCommand(cancelCodeItem);
  assert(
    seenDefault === "java",
    `Expected shared Code Language 'java' as prompt default, got '${seenDefault}'`,
  );
  assert(
    cancelRun.itemsByKey.get("H1")._tags.join(",") === "joplin:code:java,keep",
    "Canceling prompt must leave annotation tags unchanged",
  );
  assert(
    cancelRun.saveCounts.get("H1") === 0,
    "Canceling prompt must not save annotation",
  );
  assert(
    cancelRun.prefs.get(prefKey) === "python",
    "Canceling prompt must leave lastCodeLanguage unchanged",
  );

  // 9b. Unformatted/mixed selection falls back to lastCodeLanguage, sanitizes confirmed language, and updates multi-select
  let fallbackDefault = "";
  const typedRun = runMenu(
    [
      { key: "H1", type: "highlight", tags: ["joplin:plain", "keep-a"] },
      { key: "U1", type: "underline", tags: ["joplin:code:old", "keep-b"] },
    ],
    ["H1", "U1"],
    {
      lastCodeLanguage: "python",
      promptCodeLanguage: (defaultValue) => {
        fallbackDefault = defaultValue;
        return "  bash ` ";
      },
    },
  );
  const typedCodeItem = typedRun.appended.find((i) =>
    i.label.includes("Code Block"),
  )!;
  await typedRun.runCommand(typedCodeItem);
  assert(
    fallbackDefault === "python",
    `Expected fallback to lastCodeLanguage 'python', got '${fallbackDefault}'`,
  );
  assert(
    typedRun.itemsByKey.get("H1")._tags.join(",") === "keep-a,joplin:code:bash",
    `H1 tags mismatch after typed Code Block: ${typedRun.itemsByKey.get("H1")._tags.join(",")}`,
  );
  assert(
    typedRun.itemsByKey.get("U1")._tags.join(",") === "keep-b,joplin:code:bash",
    `U1 tags mismatch after typed Code Block: ${typedRun.itemsByKey.get("U1")._tags.join(",")}`,
  );
  assert(
    typedRun.prefs.get(prefKey) === "bash",
    `Expected lastCodeLanguage updated to 'bash', got '${typedRun.prefs.get(prefKey)}'`,
  );

  // 9c. Blank/whitespace confirmation clears lastCodeLanguage and writes untyped joplin:code
  const blankRun = runMenu(
    [{ key: "H1", type: "highlight", tags: ["joplin:code:bash", "keep"] }],
    ["H1"],
    {
      lastCodeLanguage: "bash",
      promptCodeLanguage: () => "   ",
    },
  );
  const blankCodeItem = blankRun.appended.find((i) =>
    i.label.includes("Code Block"),
  )!;
  await blankRun.runCommand(blankCodeItem);
  assert(
    blankRun.itemsByKey.get("H1")._tags.join(",") === "keep,joplin:code",
    `H1 tags mismatch after blank Code Block: ${blankRun.itemsByKey.get("H1")._tags.join(",")}`,
  );
  assert(
    blankRun.prefs.get(prefKey) === "",
    `Expected lastCodeLanguage cleared to '', got '${blankRun.prefs.get(prefKey)}'`,
  );
  // 9d. Unformatted (Plain Paragraph) annotation also falls back to lastCodeLanguage
  let unformattedDefault = "";
  const unformattedRun = runMenu(
    [{ key: "H1", type: "highlight", tags: ["keep"] }],
    ["H1"],
    {
      lastCodeLanguage: "sql",
      promptCodeLanguage: (defaultValue) => {
        unformattedDefault = defaultValue;
        return null;
      },
    },
  );
  await unformattedRun.runCommand(
    unformattedRun.appended.find((i) => i.label.includes("Code Block"))!,
  );
  assert(
    unformattedDefault === "sql",
    `Expected unformatted annotation to fall back to 'sql', got '${unformattedDefault}'`,
  );
}

console.log("annotation context menu test: OK");
