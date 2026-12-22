import {
  HeadingSlugTracker,
  joplinSlugify,
  scanMarkdownHeadings,
  stripHeadingMarkdown,
} from "../src/modules/markdownSlug";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

// 1. Inline Markdown stripping in heading titles
assert(
  stripHeadingMarkdown(
    "[paper.pdf](zotero://open-pdf/library/items/ATTACH01)",
  ) === "paper.pdf",
  "Link label extraction mismatch",
);
assert(
  stripHeadingMarkdown("Testing \\[brackets\\]") === "Testing [brackets]",
  "Escaped bracket unescaping mismatch",
);
assert(
  stripHeadingMarkdown("**Bold** _italic_ `my_code` and snake_case") ===
    "Bold italic my_code and snake_case",
  "Inline formatting stripping mismatch",
);
assert(
  stripHeadingMarkdown(
    "[Function](https://en.wikipedia.org/wiki/Foo_(bar_(baz)))",
  ) === "Function",
  "Deeply nested parenthesis link unwrapping mismatch",
);
assert(
  stripHeadingMarkdown(
    "![Alt \\[1\\]](https://example.com/fig_(1_(2)).png) \\*Note\\* & \\_raw\\_",
  ) === "Alt [1] *Note* & _raw_",
  "Image heading with escaped punctuation mismatch",
);
assert(
  stripHeadingMarkdown("\\`literal\\`") === "`literal`",
  "Escaped backtick should stay literal",
);

// 2. Joplin uslug behavior: ASCII, Unicode, punctuation, and empty slugs
const slugCases: Array<[string, string]> = [
  ["Chapter 2 — Methods", "chapter-2-methods"],
  ["1.1 Background", "11-background"],
  ["[paper.pdf](zotero://open-pdf/library/items/ATTACH01)", "paperpdf"],
  ["[Function](https://en.wikipedia.org/wiki/Foo_(bar_(baz)))", "function"],
  ["Testing \\[brackets\\]", "testing-brackets"],
  [
    "![Alt \\[1\\]](https://example.com/fig_(1_(2)).png) \\*Note\\* & \\_raw\\_",
    "alt-1-note-_raw_",
  ],
  ["ﬁle and ① ＡＢＣ　ｘ² ㎓ ™", "file-and-1-abc-x2-ghz-tm"],
  ["Iñtërnâtiônàlizætiøn", "iñtërnâtiônàlizætiøn"],
  ["Быстрее и лучше!", "быстрее-и-лучше"],
  ["第一章 概述", "第一章-概述"],
  ["my_var ~ 1", "my_var-~-1"],
  ["---", ""],
  ["***", ""],
  ["   ", ""],
];

for (const [input, expected] of slugCases) {
  const actual = joplinSlugify(input);
  assert(
    actual === expected,
    `joplinSlugify(${JSON.stringify(input)}) = ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
  );
}

// 3. Duplicate heading collision probing (uniqueSlugStartIndex: 2)
{
  const tracker = new HeadingSlugTracker();
  const seq1 = ["Overview", "Overview", "Overview 2", "Overview"].map((h) =>
    tracker.register(h),
  );
  assert(
    seq1.join(",") === "overview,overview-2,overview-2-2,overview-3",
    `Unexpected duplicate sequence 1: ${seq1.join(",")}`,
  );

  const tracker2 = new HeadingSlugTracker();
  const seq2 = ["Overview", "Overview 2", "Overview"].map((h) =>
    tracker2.register(h),
  );
  assert(
    seq2.join(",") === "overview,overview-2,overview-3",
    `Unexpected duplicate sequence 2: ${seq2.join(",")}`,
  );

  // Empty slugs must not consume suffix slots or register empty IDs
  assert(
    tracker2.register("---") === "",
    "Empty slug should return empty string",
  );
  assert(!tracker2.has(""), "Empty slug should not be tracked");
}

// 4. Document-wide heading scanning ignoring fenced code blocks
{
  const docLines = [
    "# Paper Title",
    "",
    "## Zotero Notes",
    "",
    "### [Note](zotero://select/library/items/NOTE1)",
    "",
    "#### Overview",
    "",
    "```markdown",
    "# Not a heading",
    "#### Overview",
    "```",
    "",
    "~~~bash",
    "# Also not a heading",
    "~~~",
    "",
    "## PDF Annotations",
    "",
    "### Table of Contents",
    "",
    "### [paper.pdf](zotero://open-pdf/library/items/ATT1)",
    "",
    "#### Table of Contents",
    "",
    "##### Overview",
    "",
    "###### ---",
  ];

  const headings = scanMarkdownHeadings(docLines);
  assert(
    headings.length === 10,
    `Expected 10 headings outside code fences, got ${headings.length}`,
  );

  const tracker = new HeadingSlugTracker();
  const slugMap = new Map<number, string>();
  for (const heading of headings) {
    slugMap.set(heading.lineIndex, tracker.register(heading.text));
  }
  assert(
    slugMap.get(6) === "overview",
    `Expected first Overview slug 'overview', got ${slugMap.get(6)}`,
  );
  assert(
    slugMap.get(19) === "table-of-contents",
    `Expected TOC heading slug 'table-of-contents', got ${slugMap.get(19)}`,
  );
  assert(
    slugMap.get(21) === "paperpdf",
    `Expected attachment slug 'paperpdf', got ${slugMap.get(21)}`,
  );
  assert(
    slugMap.get(23) === "table-of-contents-2",
    `Expected PDF TOC chapter slug 'table-of-contents-2', got ${slugMap.get(23)}`,
  );
  assert(
    slugMap.get(25) === "overview-2",
    `Expected PDF Overview slug 'overview-2', got ${slugMap.get(25)}`,
  );
  assert(
    slugMap.get(27) === "",
    `Expected pure-punctuation heading slug '', got ${slugMap.get(27)}`,
  );
}

console.log("markdown slug test: OK");
