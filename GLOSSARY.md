# Zotero to Joplin

Syncs Zotero literature items, child notes, and PDF/EPUB annotations to Joplin Markdown notes.

## Language

**Annotation**:
A highlight, underline, note, image, or ink mark attached to a Zotero PDF or EPUB attachment, distinct from a Zotero child note.
_Avoid_: Highlight (when referring to annotations generally)

**Annotation Format**:
The Markdown rendering style assigned to a text annotation for Joplin export (`Quote`, `Code Block`, or `Plain Paragraph`).
_Avoid_: Export style, highlight type

**Code Language**:
The optional info-string identifier on a fenced `Code Block` (such as `bash` or `java`).
_Avoid_: Code type, syntax tag

**Annotation Color**:
The color assigned to a Zotero **Annotation** (highlight, underline, note, image, or ink).
_Avoid_: Highlight colour, highlight color

**Color Label**:
A semantic label mapped from an **Annotation Color** using built-in defaults or user-customized preferences, rendered as a pill-style category badge on exported **Annotations** (with unmapped valid colors retaining their color value).
_Avoid_: Highlight category, color meaning

**Outline Heading**:
A PDF outline entry resolved for an **Annotation** (chapter, section, or deeper subsection context).
_Avoid_: Bookmark title, chapter string

**Managed Block**:
The Zotero-owned Markdown region enclosed by `zotero-joplin:begin` and `zotero-joplin:end` markers that is replaced on re-export without altering surrounding text.
_Avoid_: Synced block, full note body

**Personal Notes**:
User-maintained Markdown outside the **Managed Block**, including the optional `My Study Notes` starter section added on new Joplin note creation.
_Avoid_: Annotation comment, custom footer
