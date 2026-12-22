# Zotero to Joplin

<img src="assets/icon.svg" width="96" alt="Zotero to Joplin">

Export Zotero items, child notes, standalone notes, and PDF or EPUB annotations to Joplin as Markdown notes with clickable `zotero://` links back to Zotero.

## What the plugin does

- Exports each selected Zotero item as one Joplin note under the `Zotero` notebook. Selecting an attachment or child note exports its parent item; standalone notes export on their own.
- Includes item metadata (`Authors`, `Year`, `Type`, `Publication`, `Journal abbreviation`, `DOI`, `Citekey` from `Extra` or Better BibTeX, `URL`, and `Collections`), plus optional `Abstract` and synced Zotero tags.
- Converts Zotero notes to Markdown and adjusts note heading levels so they sit cleanly under each note's title while leaving code blocks untouched.
- Organizes exported Annotations by Outline Heading (`Chapter → Section → Semantic Category → Numbered Annotation`, with deeper subsection context preserved above each body and Annotations without an Outline Heading under `Unassigned / Front Matter`), adds a Joplin-compatible `### Table of Contents` when Outline Headings exist, and adds a compact `p. X · [↗ Open in Zotero](...)` metadata line on every Annotation.
- Groups annotations under colored semantic category headings (`Definitions`, `Important Concepts`, `Examples`, `Questions / Problems`, `Quotes`, or custom configured labels) with category counts, restarted `01.` numbering, and compact non-highlight type labels (`Underline`, `Note`, `Image`, `Ink`).
- Lets you format individual text annotations as plain paragraphs (default), quotes, or code blocks (with multi-line indentation recovery from PDF coordinates).
- Uploads image and ink annotations as Joplin resources and skips re-uploading unchanged images.
- Preserves any personal notes you write in Joplin outside the plugin's Managed Block when you re-export an item.

## Requirements

- Zotero 8–11 (tested with Zotero 11.0)
- Joplin desktop with the Web Clipper service enabled (tested with Joplin 3.6.15). Joplin must be running when you export.
- No other Zotero or Joplin plugins are required. Better BibTeX is optional if you use it to provide citekeys.

## Installation

1. Download the `.xpi` file from [Releases](https://github.com/hyper4saken/zotero-to-joplin/releases) (or build it from source as described in [Build and test](#build-and-test)).
2. Open Zotero and go to **Tools → Add-ons**.
3. Click the gear icon (**⚙**) and choose **Install Add-on From File…**.
4. Select the downloaded `.xpi` file and restart Zotero if prompted.

## Connect Zotero to Joplin

1. Open Joplin and go to **Settings → Web Clipper**.
2. Enable the Web Clipper service.
3. Copy the authorization token shown on the Web Clipper settings page.
4. In Zotero, open **Settings → Zotero to Joplin**.
5. Under **Connect to Joplin**, verify **Joplin API URL** (default: `http://127.0.0.1:41184`).
6. Paste your token into **Joplin Token**.
7. Click **Test connection**. The status next to the button should change to `Connected`.

## First export

1. Select one or more items (or standalone notes) in your Zotero library.
2. Right-click the selection and choose **Export content to Joplin** (or open **Tools → Export content to Joplin**).
3. If **Export location** is set to **Ask each time**, pick a notebook under `Zotero/` in the dialog and click **OK** (or **Cancel** to abort). If **Use default location** is set, the export starts right away.
4. Wait for the Zotero progress window to show `Export complete`.
5. Open Joplin and look inside the `Zotero` notebook (or the sub-notebook you chose) to view the exported note.

## What gets exported

By default, every export includes item metadata, Zotero notes, and PDF or EPUB annotations. Under **Settings → Zotero to Joplin → Export content**, you can turn the following options on or off:

- **Include image/ink annotations (upload as Joplin resources)** (on by default): Uploads image and ink annotations as PNG resources in Joplin and embeds them in the note. On re-export, unchanged images reuse the existing Joplin resource instead of uploading again.
- **Include abstract** (off by default): Adds an `## Abstract` section from the item's abstract field.
- **Sync Zotero tags to Joplin tags** (on by default): Copies Zotero item tags to Joplin tags. If you remove a tag in Zotero later, the next export removes that tag in Joplin while keeping tags you added manually in Joplin.
- **Add “My Study Notes” section to new notes** (on by default): Appends a starter `## My Study Notes` section at the bottom of newly created Joplin notes.

## Annotation formatting

Right-click one or more `highlight` or `underline` annotations in Zotero's PDF or EPUB reader to choose how each annotation is exported:

- **Joplin: Plain Paragraph (Default)**: Renders the annotation text as ordinary paragraphs without `> ` quote prefixes.
- **Joplin: Quote**: Renders the annotation text as a Markdown blockquote (`> ...`).
- **Joplin: Code Block…**: Prompts for an optional code language (such as `bash`, `java`, or `sql`) and renders a fenced code block (` ```<lang> `), or an untyped ` ``` ` block if left blank. The prompt pre-fills the shared language or your last used language; clicking **Cancel** leaves the annotation unchanged. Embedded triple backticks expand the outer fence automatically.

When all selected text annotations share the same format, the active option shows a `✓` prefix (for example, `✓ Joplin: Code Block (bash)…`). Image and ink annotations ignore text formatting choices.

For `Code Block` annotations whose text Zotero extracted onto a single line, the exporter recovers line breaks, blank lines, and relative indentation from the PDF page coordinates (working both when the PDF tab is open and when the file is closed on disk). If recovery does not match the annotation text, it keeps Zotero's original text.

Format choices are stored on the annotation as internal Zotero tags (`joplin:quote`, `joplin:code`, `joplin:code:<lang>`, and existing `joplin:plain`) so they sync via Zotero Sync without altering your comments. Selecting **Joplin: Plain Paragraph (Default)** clears any internal format tag so untagged annotations use the default plain-paragraph formatting. These internal tags are stripped from the `Tags:` line in Joplin and can also be viewed or edited directly in Zotero's annotation tag box.

## Annotation organization and categories

Exported PDF Annotations are organized by Outline Heading chapter and section (with Annotations lacking an Outline Heading grouped under `Unassigned / Front Matter`), displaying section page ranges and Annotation counts where reliable. Within each section, Annotations are grouped under colored HTML `<h5>` semantic category headings with counts and restarted `01.` numbering, followed by a compact `<small>` line showing the page reference, non-highlight type (if any), and `↗ Open in Zotero` Markdown link.

### Default categories

| Annotation Color   | Hex Code  | Default Color Label  | Heading Display                          |
| ------------------ | --------- | -------------------- | ---------------------------------------- |
| Green              | `#5fb236` | `Definition`         | `🟢 ◆ Definitions` (`#347b25`)           |
| Yellow             | `#ffd400` | `Important Concept`  | `🟡 ✦ Important Concepts` (`#8a6500`)    |
| Blue               | `#2ea8e5` | `Example`            | `🔵 ⚗ Examples` (`#176b9a`)              |
| Red                | `#ff6666` | `Question / Problem` | `🔴 ❓ Questions / Problems` (`#b52e2e`) |
| _(Quote fallback)_ | —         | `Quote`              | `❝ Quotes` (`#495057`)                   |

Mapped categories never leak raw hex codes, and custom `colorLabels` entries keep their configured label text verbatim.

### Quote fallback, uncategorized, and invalid colors

- **Quote fallback**: Annotations formatted as `Quote` (`joplin:quote`) whose color is missing or unmapped group under `❝ Quotes`. Annotations with a mapped **Annotation Color** stay in that color's category while still rendering as a blockquote.
- **Uncategorized annotations**: Annotations with neither a mapped **Color Label** nor `Quote` format appear under a neutral `📝 Notes` heading when mixed with categorized annotations in the same section, or directly without a category heading when all annotations in the section are uncategorized. Setting `colorLabels` to `{}` disables all built-in **Color Labels**.
- **Invalid color values**: Non-hex or malformed color strings are ignored so invalid CSS is never inserted into `style="..."`.

### Annotation type indicators

Highlight annotations (and empty or unrecognized types) omit a type label. Non-highlight annotations include a localized type label inside the `<small>` metadata line (`Underline`, `Note`, `Image`, `Ink`).

### Advanced: customizing Color Labels

You can override the default **Annotation Color** to **Color Label** mappings in Zotero's Config Editor (**Settings → Advanced → Config Editor**) using the preference `extensions.zotero.zoterojoplin.colorLabels`.

Set the value to a JSON object mapping hex colors to labels. Matching is case-insensitive and the leading `#` is optional:

```json
{
  "#ffd400": "Core Idea",
  "#5fb236": "Definition",
  "#a28ae5": "Methodology"
}
```

Any valid JSON object replaces the built-in defaults completely rather than merging with them. To disable all **Color Labels**, set the value to `{}`. If the preference contains invalid JSON, the plugin logs a warning (when logging is enabled) and falls back to `{}` so exports still complete.

## Export location behavior

Under **Settings → Zotero to Joplin → Export location**, all notebooks and notes created by the plugin remain inside the `Zotero` root notebook. Other notebooks in Joplin are never modified.

- **Ask each time**: Opens a notebook picker on every export showing only notebooks under `Zotero/`. It preselects your last target and falls back to the `Zotero` root.
- **Use default location — Set default notebook**: Exports all items to the selected notebook under `Zotero/`, or to the `Zotero` root when left empty.
- **Use default location — Follow Zotero collections**: Exports to the single Zotero collection selected in the current view (group libraries map under `Zotero/Groups/<Group Name>/...`). If no single collection is selected (for example, My Library, a saved search, or multiple collections), exports go to the `Zotero` root.

If you rename or move a Zotero collection, the matching Joplin notebook updates on the next export. If you delete a collection, the next export moves its notes back to the `Zotero` root. The plugin never deletes Joplin notebooks automatically.

## Re-exporting and preserving personal notes

Re-exporting an item updates its existing Joplin note rather than creating a duplicate. The plugin locates the existing note by its Zotero item identity in Joplin's note metadata, ignoring deleted notes and Joplin conflict copies.

Inside each note, Zotero-generated content is enclosed in a Managed Block:

```markdown
<!-- zotero-joplin:begin item=... -->

...
<!-- zotero-joplin:end -->
```

- **Updating the Managed Block**: On re-export, only the text between `<!-- zotero-joplin:begin ... -->` and `<!-- zotero-joplin:end -->` is replaced.
- **Preserving Personal Notes**: Anything you write outside those markers—above the begin marker or below the end marker, including edits inside `## My Study Notes`—is left intact.
- **Starter section behavior**: `## My Study Notes` is added only when creating a new Joplin note while **Add “My Study Notes” section to new notes** is enabled. Re-exporting never inserts it into pre-existing notes and does not recreate it if you delete it.
- **Missing markers**: If you delete or break the `<!-- zotero-joplin:begin ... -->` or `<!-- zotero-joplin:end -->` markers in Joplin, the plugin skips updating that note on re-export instead of overwriting your changes.

## Troubleshooting

- **`Joplin Token is not configured`**: Open Joplin **Settings → Web Clipper**, copy the authorization token, paste it into Zotero **Settings → Zotero to Joplin → Joplin Token**, and click **Test connection**.
- **`Connection failed` when testing or exporting**: Make sure Joplin desktop is running and **Web Clipper** is enabled. Confirm **Joplin API URL** in Zotero matches the URL and port shown in Joplin's Web Clipper settings (default `http://127.0.0.1:41184`).
- **`Target URL is not a Joplin Web Clipper service`**: Another program may be using that port, or the URL points to the wrong address. Check **Settings → Web Clipper** in Joplin and update **Joplin API URL** in Zotero.
- **Note skipped during re-export (`managed block markers not found; skipped.`)**: The `<!-- zotero-joplin:begin ... -->` or `<!-- zotero-joplin:end -->` markers in that Joplin note were removed or altered. Restore the missing or altered markers around the Zotero-managed section. If you no longer need the existing note, delete it before exporting the Zotero item again to create a new note.
- **Custom `colorLabels` falling back to uncategorized `Notes` or missing expected Color Labels**: Check `extensions.zotero.zoterojoplin.colorLabels` in Zotero's Config Editor to make sure it is valid JSON. Remember that a partial JSON object replaces the built-in defaults rather than extending them, and invalid JSON falls back to `{}`.
- **Checking export errors**: Enable [Logging](#logging), reproduce the issue, and inspect `zotero-joplin.log` in your Zotero data directory.

## Logging

Enable **Settings → Zotero to Joplin → Logging → Enable runtime log** to record export activity, warnings, and errors to `zotero-joplin.log` in your Zotero data directory. The log does not record note or paper text, and rotates automatically once it exceeds about 2 MB (keeping the most recent ~1 MB).

## Build and test

```bash
npm install
npm run build
# Output: .scaffold/build/zotero-to-joplin.xpi
```

Run unit tests and lint/format checks:

```bash
npm run test:unit
npm run lint:check
```

## License

AGPL-3.0-or-later
