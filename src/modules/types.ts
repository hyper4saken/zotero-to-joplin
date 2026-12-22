export type ExportLocationMode = "ask" | "default";
export type DefaultLocationSource = "fixed" | "collections";

export interface PluginSettings {
  joplinBaseUrl: string;
  joplinToken: string;
  notebookName: string;
  exportLocationMode: ExportLocationMode;
  defaultLocationSource: DefaultLocationSource;
  includeImages: boolean;
  includeAbstract: boolean;
  includeTags: boolean;
  includeStudyNotes?: boolean;
  colorLabels?: Record<string, string>;
}

export interface CreatorInfo {
  firstName: string;
  lastName: string;
  name: string;
  role: string;
}

export type AnnotationFormat =
  { kind: "quote" } | { kind: "plain" } | { kind: "code"; language?: string };

export interface AnnotationOutline {
  chapter?: string;
  section?: string;
  context?: string;
}

export interface AnnotationData {
  key: string;
  type: string;
  text: string;
  comment: string;
  color: string;
  pageLabel: string;
  pageIndex: number;
  outline?: AnnotationOutline;
  sortIndex: string;
  tags: string[];
  format?: AnnotationFormat;
  imageDataUri?: string;
}

export interface AttachmentData {
  key: string;
  title: string;
  contentType: string;
  filename: string;
  uri: string;
  annotations: AnnotationData[];
}

export interface NoteData {
  key: string;
  title: string;
  html: string;
  markdown: string;
  uri: string;
}

export interface ItemData {
  key: string;
  version: number;
  itemType: string;
  libraryID: number;
  libraryType: string;
  groupID?: number;
  title: string;
  creators: CreatorInfo[];
  date: string;
  year: string;
  publicationTitle: string;
  journalAbbreviation: string;
  DOI: string;
  url: string;
  abstractNote: string;
  tags: string[];
  collections: string[];
  citekey: string;
  notes: NoteData[];
  attachments: AttachmentData[];
  itemURI: string;
}

export interface SyncSummary {
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  errors: string[];
}

export interface JoplinNoteRecord {
  id: string;
  title?: string;
  body?: string;
  parent_id?: string;
  user_data?: string;
  updated_time?: number;
  deleted_time?: number;
  is_conflict?: number;
  created_time?: number;
}

export interface JoplinNoteInput {
  id: string;
  title: string;
  body: string;
  parent_id?: string;
  user_data?: string;
}

export interface JoplinNoteUpdate {
  title?: string;
  body?: string;
  parent_id?: string;
  user_data?: string;
}

export interface JoplinNotebookEntry {
  id: string;
  title: string;
  path: string;
  parentId: string;
}

export interface JoplinFolderListing {
  rootId: string;
  items: JoplinNotebookEntry[];
}

export interface JoplinTagRecord {
  id: string;
  title: string;
}

export interface JoplinStore {
  ping(): Promise<void>;
  getNote(noteId: string): Promise<JoplinNoteRecord | null>;
  createNote(note: JoplinNoteInput): Promise<any>;
  updateNote(noteId: string, fields: JoplinNoteUpdate): Promise<any>;
  listAllNotesForSync(): Promise<JoplinNoteRecord[]>;
  ensureFolderChain(titles: string[]): Promise<string>;
  ensureCollectionFolder(
    parentId: string,
    libraryID: number,
    key: string,
    title: string,
  ): Promise<string>;
  listNotebooksUnderRoot(rootTitle?: string): Promise<JoplinFolderListing>;
  ensureTag(title: string): Promise<string | undefined>;
  addTagToNote(tagId: string, noteId: string): Promise<void>;
  listNoteTags(noteId: string): Promise<JoplinTagRecord[]>;
  removeTagFromNote(tagId: string, noteId: string): Promise<void>;
  uploadImage(dataUri: string, title: string): Promise<string>;
}
