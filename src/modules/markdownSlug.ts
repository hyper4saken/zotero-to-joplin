export interface MarkdownHeading {
  lineIndex: number;
  indent: string;
  level: number;
  text: string;
}

const ASCII_PUNCT_RE = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;

/**
 * Find ATX headings outside fenced code blocks (```` ``` ```` or `~~~`).
 */
export function scanMarkdownHeadings(lines: string[]): MarkdownHeading[] {
  const headings: MarkdownHeading[] = [];
  let fenceChar = "";
  let fenceLength = 0;

  lines.forEach((line, lineIndex) => {
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      const marker = fence[1];
      const char = marker[0];
      if (!fenceChar) {
        if (!(char === "`" && fence[2].includes("`"))) {
          fenceChar = char;
          fenceLength = marker.length;
          return;
        }
      } else if (
        char === fenceChar &&
        marker.length >= fenceLength &&
        !fence[2].trim()
      ) {
        fenceChar = "";
        fenceLength = 0;
        return;
      }
    }
    if (fenceChar) return;

    const heading = line.match(/^( {0,3})(#{1,6})(?=\s|$)(.*)$/);
    if (heading) {
      const text = heading[3]
        .replace(/^[ \t]+/, "")
        .replace(/(?:^|[ \t]+)#+[ \t]*$/, "")
        .trim();
      headings.push({
        lineIndex,
        indent: heading[1],
        level: heading[2].length,
        text,
      });
    }
  });

  return headings;
}

function maskCodeSpansAndEscapes(
  raw: string,
  codeSpans: string[],
  escapedChars: string[],
): string {
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length && ASCII_PUNCT_RE.test(raw[i + 1])) {
      const token = `\uE000ESC${escapedChars.length}\uE001`;
      escapedChars.push(raw[i + 1]);
      out += token;
      i += 2;
      continue;
    }
    if (ch === "`") {
      let tickLen = 1;
      while (raw[i + tickLen] === "`") {
        tickLen++;
      }
      let j = i + tickLen;
      let closeStart = -1;
      while (j < raw.length) {
        if (raw[j] === "`") {
          let run = 1;
          while (raw[j + run] === "`") {
            run++;
          }
          if (run === tickLen) {
            closeStart = j;
            break;
          }
          j += run;
        } else {
          j++;
        }
      }
      if (closeStart !== -1) {
        const inner = raw.slice(i + tickLen, closeStart);
        const token = `\uE000CODE${codeSpans.length}\uE001`;
        codeSpans.push(inner);
        out += token;
        i = closeStart + tickLen;
        continue;
      }
      out += raw.slice(i, i + tickLen);
      i += tickLen;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function findMatchingDelimiter(
  text: string,
  openIndex: number,
  openChar: string,
  closeChar: string,
): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function unwrapMarkdownLinks(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const isImage = text[i] === "!" && text[i + 1] === "[";
    const bracketStart = isImage ? i + 1 : text[i] === "[" ? i : -1;
    if (bracketStart !== -1) {
      const bracketEnd = findMatchingDelimiter(text, bracketStart, "[", "]");
      if (bracketEnd !== -1 && text[bracketEnd + 1] === "(") {
        const parenEnd = findMatchingDelimiter(text, bracketEnd + 1, "(", ")");
        if (parenEnd !== -1) {
          out += unwrapMarkdownLinks(text.slice(bracketStart + 1, bracketEnd));
          i = parenEnd + 1;
          continue;
        }
      }
    }
    out += text[i];
    i++;
  }
  return out;
}

/**
 * Extract plain heading text matching markdown-it inline token text for
 * anchor slugification (resolving links/images, unescaping punctuation, and
 * stripping code-span backticks and emphasis delimiters).
 */
export function stripHeadingMarkdown(raw: string): string {
  const codeSpans: string[] = [];
  const escapedChars: string[] = [];

  // Mask backslash-escaped punctuation and verbatim inline code spans left-to-right.
  let text = maskCodeSpansAndEscapes(
    String(raw ?? ""),
    codeSpans,
    escapedChars,
  );

  // Unwrap Markdown images/links (supporting nested parentheses in destinations).
  text = unwrapMarkdownLinks(text);

  // Strip emphasis and strikethrough delimiters while keeping word-internal underscores.
  text = text.replace(/\*\*|~~|\*/g, "");
  for (let pass = 0; pass < 2; pass++) {
    text = text
      .replace(/(^|[^\p{L}\p{N}])(__|_)(?=\S)/gu, "$1")
      .replace(/(\S)(__|_)(?=$|[^\p{L}\p{N}])/gu, "$1");
  }

  text = text.replace(/\uE000ESC(\d+)\uE001/g, (_m, idx) => {
    return escapedChars[Number(idx)] ?? "";
  });
  text = text.replace(/\uE000CODE(\d+)\uE001/g, (_m, idx) => {
    return codeSpans[Number(idx)] ?? "";
  });

  return text;
}

/**
 * Generate a Joplin-compatible heading slug matching `@joplin/fork-uslug`
 * defaults (`allowedChars: "-_~"`, spaces replaced by `-`, lowercase).
 */
export function joplinSlugify(headingText: string): string {
  const plain = stripHeadingMarkdown(headingText)
    .normalize("NFKC")
    .trim()
    .toLowerCase();
  if (!plain) return "";

  let out = "";
  for (const ch of plain) {
    if (
      /[\p{L}\p{M}\p{N}]/u.test(ch) ||
      ch === "-" ||
      ch === "_" ||
      ch === "~"
    ) {
      out += ch;
    } else if (/[\s\p{Z}]/u.test(ch)) {
      out += "-";
    }
  }

  return out.replace(/-+/g, "-").replace(/^-+|-+$/g, "");
}

/**
 * Track heading slugs across a full Markdown document using Joplin's
 * `markdown-it-anchor` duplicate numbering (`uniqueSlugStartIndex: 2`).
 */
export class HeadingSlugTracker {
  private readonly used = new Set<string>();

  register(headingText: string): string {
    const base = joplinSlugify(headingText);
    if (!base) return "";

    let candidate = base;
    let suffix = 2;
    while (this.used.has(candidate)) {
      candidate = `${base}-${suffix}`;
      suffix++;
    }
    this.used.add(candidate);
    return candidate;
  }

  has(slug: string): boolean {
    return this.used.has(slug);
  }
}

/**
 * Scan all ATX headings outside fenced code blocks in `lines` and return a
 * map from line index to assigned Joplin anchor slug.
 */
export function assignDocumentHeadingSlugs(
  lines: string[],
): Map<number, string> {
  const tracker = new HeadingSlugTracker();
  const slugs = new Map<number, string>();
  for (const heading of scanMarkdownHeadings(lines)) {
    slugs.set(heading.lineIndex, tracker.register(heading.text));
  }
  return slugs;
}
