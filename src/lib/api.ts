import type {
  AttachmentRef,
  BackupInfo,
  FolderNode,
  GraphFilterOptions,
  GraphPayload,
  LinkPreview,
  ManualLink,
  NoteDetail,
  NoteRevision,
  NoteSummary,
  NoteTitleItem,
  NoteType,
  TagStat,
  TelegramImportOptions,
  TelegramImportReport,
  TelegramPreviewResult,
  VaultSettings,
  VaultStatus,
} from './types.ts';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `Ошибка HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

function toQuery(params: Record<string, string | number | boolean | undefined>): string {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === '') continue;
    usp.set(k, String(v));
  }
  const s = usp.toString();
  return s ? `?${s}` : '';
}

export const api = {
  // Vault
  getVaultStatus: () => request<VaultStatus>('/api/vault/status'),
  scanVault: () =>
    request<{
      ok: boolean;
      report: { totalFiles: number; indexed: number; skipped: number; removed: number; durationMs: number };
      status: VaultStatus;
    }>('/api/vault/scan', { method: 'POST' }),
  reindexVault: () =>
    request<{
      ok: boolean;
      report: { totalFiles: number; indexed: number; skipped: number; removed: number; durationMs: number };
      status: VaultStatus;
    }>('/api/vault/reindex', { method: 'POST' }),
  updateSettings: (patch: Partial<VaultSettings>) =>
    request<{ ok: boolean; settings: VaultSettings }>('/api/vault/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  // Notes
  listNotes: (params?: {
    q?: string;
    folder?: string;
    exactFolder?: boolean;
    tag?: string;
    type?: NoteType | 'all';
    pinned?: boolean;
    dateFrom?: string;
    dateTo?: string;
    sort?: 'updated_desc' | 'updated_asc' | 'created_desc' | 'created_asc' | 'title_asc';
    limit?: number;
  }) =>
    request<{ items: NoteSummary[]; total: number }>(
      `/api/notes${toQuery({
        q: params?.q,
        folder: params?.folder,
        exactFolder: params?.exactFolder,
        tag: params?.tag,
        type: params?.type && params.type !== 'all' ? params.type : undefined,
        pinned: params?.pinned ? true : undefined,
        dateFrom: params?.dateFrom,
        dateTo: params?.dateTo,
        sort: params?.sort,
        limit: params?.limit,
      })}`
    ),

  getNoteTitles: () => request<{ items: NoteTitleItem[] }>('/api/notes/titles'),
  getNote: (id: string) => request<NoteDetail>(`/api/notes/${encodeURIComponent(id)}`),
  resolveNote: (title: string, folder = '') =>
    request<{ note: NoteDetail; created: boolean }>('/api/notes/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, folder }),
    }),

  createNote: (input: {
    title?: string;
    body?: string;
    folder?: string;
    type?: NoteType;
    tags?: string[];
    pinned?: boolean;
    url?: string;
    linkPreview?: LinkPreview;
    manualLinks?: ManualLink[];
    attachments?: AttachmentRef[];
  }) =>
    request<NoteDetail>('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),

  updateNote: (
    id: string,
    patch: {
      title?: string;
      body?: string;
      folder?: string;
      type?: NoteType;
      tags?: string[];
      pinned?: boolean;
      url?: string | null;
      linkPreview?: LinkPreview | null;
      manualLinks?: ManualLink[];
      attachments?: AttachmentRef[];
      renameFileOnTitleChange?: boolean;
    }
  ) =>
    request<NoteDetail>(`/api/notes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  deleteNote: (id: string) =>
    request<{ ok: boolean }>(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  addManualLink: (sourceId: string, target: string, label?: string) =>
    request<NoteDetail>(`/api/notes/${encodeURIComponent(sourceId)}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target, label }),
    }),

  removeManualLink: (sourceId: string, target: string) =>
    request<NoteDetail>(
      `/api/notes/${encodeURIComponent(sourceId)}/links${toQuery({ target })}`,
      { method: 'DELETE' }
    ),

  // Revisions
  listRevisions: (noteId: string) =>
    request<{ items: NoteRevision[] }>(`/api/notes/${encodeURIComponent(noteId)}/revisions`),
  getRevision: (noteId: string, revId: string) =>
    request<{ id: string; content: string }>(
      `/api/notes/${encodeURIComponent(noteId)}/revisions/${encodeURIComponent(revId)}`
    ),
  restoreRevision: (noteId: string, revId: string) =>
    request<NoteDetail>(
      `/api/notes/${encodeURIComponent(noteId)}/revisions/${encodeURIComponent(revId)}/restore`,
      { method: 'POST' }
    ),

  // Folders & Tags
  getFolders: () =>
    request<{
      tree: FolderNode[];
      flat: string[];
      totalNotes: number;
      rootNotesCount: number;
    }>('/api/folders'),
  createFolder: (path: string) =>
    request<{ ok: boolean; path: string; tree: FolderNode[]; flat: string[] }>('/api/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }),
  renameFolder: (oldPath: string, newPath: string) =>
    request<{ ok: boolean; oldPath: string; newPath: string; tree: FolderNode[]; flat: string[] }>(
      '/api/folders',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPath, newPath }),
      }
    ),
  deleteFolder: (path: string, moveNotesToRoot = true) =>
    request<{ ok: boolean; tree: FolderNode[]; flat: string[] }>(
      `/api/folders${toQuery({ path, moveNotesToRoot })}`,
      { method: 'DELETE' }
    ),
  getTags: () => request<{ items: TagStat[] }>('/api/tags'),

  // Graph
  getGraph: (opts: GraphFilterOptions = {}) =>
    request<GraphPayload>(
      `/api/graph${toQuery({
        folder: opts.folder,
        tags: opts.tags && opts.tags.length > 0 ? opts.tags.join(',') : undefined,
        type: opts.type && opts.type !== 'all' ? opts.type : undefined,
        dateFrom: opts.dateFrom,
        dateTo: opts.dateTo,
        includeWiki: opts.includeWiki,
        includeManual: opts.includeManual,
        includeReply: opts.includeReply,
        includeTagEdges: opts.includeTagEdges,
        minSharedTags: opts.minSharedTags,
        maxTagEdgesPerNode: opts.maxTagEdgesPerNode,
        includeOrphans: opts.includeOrphans,
        includeUnresolved: opts.includeUnresolved,
        centerId: opts.centerId,
        depth: opts.depth,
      })}`
    ),

  // Attachments & Link preview
  uploadAttachment: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<AttachmentRef>('/api/attachments', { method: 'POST', body: fd });
  },

  fetchLinkPreview: (url: string) =>
    request<LinkPreview>('/api/link-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    }),

  // Backups
  listBackups: () => request<{ items: BackupInfo[]; backupsDir: string }>('/api/backups'),
  createBackup: () => request<BackupInfo>('/api/backups', { method: 'POST' }),
  inspectBackup: (filename: string) =>
    request<{ filename: string; files: Array<{ path: string; sizeBytes: number }> }>(
      `/api/backups/${encodeURIComponent(filename)}/contents`
    ),
  restoreBackup: (filename: string) =>
    request<{ ok: boolean; restoredFiles: number; safetyBackup: string | null }>(
      `/api/backups/${encodeURIComponent(filename)}/restore`,
      { method: 'POST' }
    ),
  deleteBackup: (filename: string) =>
    request<{ ok: boolean }>(`/api/backups/${encodeURIComponent(filename)}`, {
      method: 'DELETE',
    }),

  // Telegram import
  previewTelegram: (payload: {
    files?: File[];
    useSample?: boolean;
    localPath?: string;
    options: TelegramImportOptions;
  }) => {
    const fd = new FormData();
    fd.append('options', JSON.stringify(payload.options));
    if (payload.useSample) fd.append('useSample', 'true');
    if (payload.localPath) fd.append('localPath', payload.localPath);
    if (payload.files && payload.files.length > 0) {
      const rels: string[] = [];
      for (const f of payload.files) {
        fd.append('files', f);
        rels.push((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name);
      }
      fd.append('relativePaths', JSON.stringify(rels));
    }
    return request<TelegramPreviewResult>('/api/import/telegram/preview', {
      method: 'POST',
      body: fd,
    });
  },

  executeTelegram: (payload: {
    files?: File[];
    useSample?: boolean;
    localPath?: string;
    options: TelegramImportOptions;
  }) => {
    const fd = new FormData();
    fd.append('options', JSON.stringify(payload.options));
    if (payload.useSample) fd.append('useSample', 'true');
    if (payload.localPath) fd.append('localPath', payload.localPath);
    if (payload.files && payload.files.length > 0) {
      const rels: string[] = [];
      for (const f of payload.files) {
        fd.append('files', f);
        rels.push((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name);
      }
      fd.append('relativePaths', JSON.stringify(rels));
    }
    return request<TelegramImportReport>('/api/import/telegram/execute', {
      method: 'POST',
      body: fd,
    });
  },
};
