export type NoteType = 'note' | 'link' | 'book' | 'video' | 'quote' | 'telegram';

export interface LinkPreview {
  url: string;
  title: string;
  description?: string;
  domain: string;
  siteName?: string;
  image?: string;
  fetchedAt?: string;
  offlineFallback?: boolean;
}

export interface ManualLink {
  target: string; // title or id of target note
  label?: string; // e.g., "развивает", "источник", "контраргумент"
}

export interface AttachmentRef {
  path: string; // relative inside vault, e.g. "attachments/2026-12/file.png"
  name: string;
  mime: string;
  size: number;
}

export interface NoteSource {
  platform: 'telegram' | 'manual' | 'import';
  chat?: string;
  chatId?: string | number;
  messageId?: number;
  replyToMessageId?: number;
  forwardedFrom?: string;
  author?: string;
  originalDate?: string;
}

export interface NoteFrontmatter {
  id: string;
  title: string;
  type: NoteType;
  created: string;
  updated: string;
  tags: string[];
  pinned?: boolean;
  url?: string;
  link_preview?: LinkPreview;
  manual_links?: ManualLink[];
  attachments?: AttachmentRef[];
  source?: NoteSource;
  extra?: Record<string, unknown>;
}

export interface ExtractedLink {
  targetTitle: string;
  alias?: string;
  context: string;
  kind: 'wiki' | 'manual' | 'reply';
  label?: string;
}

export interface ParsedMarkdown {
  frontmatter: Partial<NoteFrontmatter>;
  extraFrontmatter: Record<string, unknown>;
  hasFrontmatter: boolean;
  body: string;
  bodyText: string;
  firstHeading?: string;
  excerpt: string;
  wordCount: number;
  wikiLinks: ExtractedLink[];
  inlineTags: string[];
  firstUrl?: string;
}

export interface NoteSummary {
  id: string;
  path: string; // relative path using POSIX slashes, e.g. "Книги/soren-ahrens.md"
  title: string;
  folder: string; // "" for root, or "Мысли/Архитектура"
  type: NoteType;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
  excerpt: string;
  tags: string[];
  url?: string;
  linkPreview?: LinkPreview;
  attachmentsCount: number;
  source?: NoteSource;
  wordCount: number;
  sizeBytes: number;
  outgoingCount: number;
  incomingCount: number;
  searchSnippet?: string;
  rank?: number;
}

export interface LinkedNoteRef {
  noteId: string | null; // null if unresolved virtual wiki-link
  title: string;
  path?: string;
  folder?: string;
  type?: NoteType;
  kind: 'wiki' | 'manual' | 'reply';
  label?: string;
  context?: string;
}

export interface SharedTagNeighbor {
  noteId: string;
  title: string;
  folder: string;
  type: NoteType;
  sharedTags: string[];
  count: number;
}

export interface NoteDetail extends NoteSummary {
  body: string;
  rawMarkdown: string;
  manualLinks: ManualLink[];
  attachments: AttachmentRef[];
  outgoingLinks: LinkedNoteRef[];
  backlinks: LinkedNoteRef[];
  sharedTagNeighbors: SharedTagNeighbor[];
}

export interface FolderNode {
  name: string;
  path: string;
  count: number; // direct + descendant notes
  directCount: number;
  children: FolderNode[];
}

export interface TagStat {
  tag: string;
  count: number;
}

export interface GraphNode {
  id: string;
  title: string;
  folder: string;
  topFolder: string;
  type: NoteType;
  tags: string[];
  excerpt: string;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
  degree: number;
  wikiDegree: number;
  wordCount: number;
  unresolved?: boolean;
  url?: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: 'wiki' | 'manual' | 'reply' | 'tag';
  weight: number;
  label?: string;
  sharedTags?: string[];
}

export interface GraphPayload {
  nodes: GraphNode[];
  edges: GraphEdge[];
  folders: string[];
  stats: {
    totalNotes: number;
    visibleNodes: number;
    visibleEdges: number;
    wikiEdges: number;
    manualEdges: number;
    replyEdges: number;
    tagEdges: number;
  };
}

export interface GraphFilterOptions {
  folder?: string;
  tags?: string[];
  type?: NoteType | 'all';
  dateFrom?: string;
  dateTo?: string;
  includeWiki?: boolean;
  includeManual?: boolean;
  includeReply?: boolean;
  includeTagEdges?: boolean;
  minSharedTags?: number;
  maxTagEdgesPerNode?: number;
  includeOrphans?: boolean;
  includeUnresolved?: boolean;
  centerId?: string;
  depth?: number;
}

export interface BackupInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  reason: 'startup' | 'scheduled' | 'manual' | 'pre-restore';
  fileCount?: number;
}

export interface NoteRevision {
  id: string;
  filename: string;
  createdAt: string;
  sizeBytes: number;
  excerpt: string;
}

export interface VaultSettings {
  vaultName: string;
  backupOnStartup: boolean;
  backupIntervalMinutes: number; // 0 = disabled, 30, 60, 360, 1440
  maxBackups: number;
  allowLinkPreviewFetch: boolean;
  autoFetchLinkOnPaste: boolean;
  updateWikiLinksOnRename: boolean;
  globalShortcut: string;
  keepNoteHistory: boolean;
  maxRevisionsPerNote: number;
}

export interface VaultStatus {
  vaultPath: string;
  indexPath: string;
  backupsDir: string;
  sqliteVersion: string;
  ftsEnabled: boolean;
  notesCount: number;
  foldersCount: number;
  tagsCount: number;
  linksCount: number;
  attachmentsCount: number;
  attachmentsSizeBytes: number;
  vaultSizeBytes: number;
  indexSizeBytes: number;
  lastScanAt: string | null;
  lastScanDurationMs: number;
  lastBackupAt: string | null;
  backupsCount: number;
  watcherActive: boolean;
  settings: VaultSettings;
}

export interface TelegramImportOptions {
  targetFolder: string;
  groupByMonth: boolean;
  skipServiceMessages: boolean;
  skipDuplicates: boolean;
  mergeWithinMinutes: number; // 0 = no merge
  createReplyLinks: boolean;
  autoTagType: boolean;
  extraTags: string[];
  copyMedia: boolean;
  chatIndex?: number;
}

export interface TelegramSampleNote {
  messageId: number;
  title: string;
  filename: string;
  folder: string;
  type: NoteType;
  date: string;
  tags: string[];
  hasMedia: boolean;
  replyToMessageId?: number;
  previewMarkdown: string;
}

export interface TelegramPreviewResult {
  chats: Array<{ index: number; name: string; type: string; messageCount: number }>;
  selectedChatName: string;
  totalRawMessages: number;
  importableCount: number;
  serviceSkippedCount: number;
  emptySkippedCount: number;
  duplicateCount: number;
  replyLinksCount: number;
  mediaReferencedCount: number;
  mediaMatchedCount: number;
  forwardedCount: number;
  dateRange: { from: string | null; to: string | null };
  topTags: TagStat[];
  samples: TelegramSampleNote[];
}

export interface TelegramImportReport {
  chatName: string;
  targetFolder: string;
  createdCount: number;
  skippedDuplicates: number;
  skippedService: number;
  skippedEmpty: number;
  mergedMessages: number;
  mediaCopied: number;
  replyLinksCreated: number;
  createdNoteIds: string[];
  durationMs: number;
}
