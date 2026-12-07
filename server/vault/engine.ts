import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import { BackupManager } from './backup.ts';
import { VaultDatabase, type IndexedNoteRecord, type NoteQueryOptions } from './database.ts';
import { fetchLinkPreview } from './linkPreview.ts';
import {
  assertInsideVault,
  generateNoteId,
  normalizeLinkKey,
  normalizeTag,
  parseMarkdownDocument,
  rewriteWikiLinksInBody,
  sanitizeFolderPath,
  serializeMarkdownDocument,
  sha1,
  slugifyFilename,
  toPosixPath,
} from './markdown.ts';
import {
  buildTelegramPreview,
  copyMediaIntoVault,
  extractTelegramChats,
  prepareTelegramNotes,
  type TelegramMediaSource,
} from './telegram.ts';
import type {
  AttachmentRef,
  BackupInfo,
  FolderNode,
  GraphFilterOptions,
  GraphPayload,
  LinkPreview,
  ManualLink,
  NoteDetail,
  NoteFrontmatter,
  NoteRevision,
  NoteSource,
  NoteSummary,
  NoteType,
  TagStat,
  TelegramImportOptions,
  TelegramImportReport,
  TelegramPreviewResult,
  VaultSettings,
  VaultStatus,
} from './types.ts';

const DEFAULT_SETTINGS: VaultSettings = {
  vaultName: 'Мой Контур',
  backupOnStartup: true,
  backupIntervalMinutes: 60,
  maxBackups: 15,
  allowLinkPreviewFetch: true,
  autoFetchLinkOnPaste: false,
  updateWikiLinksOnRename: true,
  globalShortcut: 'CommandOrControl+Shift+N',
  keepNoteHistory: true,
  maxRevisionsPerNote: 20,
};

export interface CreateNoteInput {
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
  source?: NoteSource;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateNoteInput {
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

export interface ScanReport {
  totalFiles: number;
  indexed: number;
  skipped: number;
  removed: number;
  durationMs: number;
}

export class VaultEngine {
  public readonly vaultRoot: string;
  public readonly metaDir: string;
  public readonly attachmentsDir: string;
  public readonly historyDir: string;
  private readonly settingsPath: string;
  public readonly db: VaultDatabase;
  public readonly backups: BackupManager;
  private settings: VaultSettings;
  private watcher: FSWatcher | null = null;
  private lastScanAt: string | null = null;
  private lastScanDurationMs = 0;
  private suppressedPaths = new Map<string, number>();
  private lastRevisionTime = new Map<string, number>();

  constructor(vaultRoot: string) {
    this.vaultRoot = path.resolve(vaultRoot);
    this.metaDir = path.join(this.vaultRoot, '.kontur');
    this.attachmentsDir = path.join(this.vaultRoot, 'attachments');
    this.historyDir = path.join(this.metaDir, 'history');
    this.settingsPath = path.join(this.metaDir, 'settings.json');

    fs.mkdirSync(this.vaultRoot, { recursive: true });
    fs.mkdirSync(this.metaDir, { recursive: true });
    fs.mkdirSync(this.attachmentsDir, { recursive: true });
    fs.mkdirSync(this.historyDir, { recursive: true });

    this.settings = this.loadSettings();
    this.db = new VaultDatabase(path.join(this.metaDir, 'index.sqlite'));
    this.backups = new BackupManager(this.vaultRoot);
  }

  public async initialize(options?: {
    watch?: boolean;
    runStartupBackup?: boolean;
  }): Promise<ScanReport> {
    const report = this.scanIncremental();

    if (options?.runStartupBackup !== false && this.settings.backupOnStartup) {
      await this.backups.createBackup('startup', this.settings.maxBackups, true);
    }
    this.backups.configureSchedule(
      this.settings.backupIntervalMinutes,
      this.settings.maxBackups
    );

    if (options?.watch !== false) {
      this.startWatcher();
    }

    return report;
  }

  public close(): void {
    this.backups.stop();
    if (this.watcher) {
      this.watcher.close().catch(() => {});
      this.watcher = null;
    }
    this.db.close();
  }

  private loadSettings(): VaultSettings {
    if (!fs.existsSync(this.settingsPath)) {
      fs.writeFileSync(this.settingsPath, JSON.stringify(DEFAULT_SETTINGS, null, 2), 'utf-8');
      return { ...DEFAULT_SETTINGS };
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf-8')) as Partial<VaultSettings>;
      return { ...DEFAULT_SETTINGS, ...raw };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  public getSettings(): VaultSettings {
    return { ...this.settings };
  }

  public updateSettings(patch: Partial<VaultSettings>): VaultSettings {
    const next: VaultSettings = {
      ...this.settings,
      ...patch,
      maxBackups: Math.max(1, Math.min(200, Number(patch.maxBackups ?? this.settings.maxBackups) || 15)),
      backupIntervalMinutes: Math.max(
        0,
        Math.min(10080, Number(patch.backupIntervalMinutes ?? this.settings.backupIntervalMinutes) || 0)
      ),
      maxRevisionsPerNote: Math.max(
        1,
        Math.min(100, Number(patch.maxRevisionsPerNote ?? this.settings.maxRevisionsPerNote) || 20)
      ),
    };
    this.settings = next;
    fs.writeFileSync(this.settingsPath, JSON.stringify(next, null, 2), 'utf-8');
    this.backups.configureSchedule(next.backupIntervalMinutes, next.maxBackups);
    return { ...next };
  }

  private suppressWatch(relPath: string): void {
    this.suppressedPaths.set(relPath, Date.now() + 1500);
  }

  private isSuppressed(relPath: string): boolean {
    const until = this.suppressedPaths.get(relPath);
    if (!until) return false;
    if (Date.now() > until) {
      this.suppressedPaths.delete(relPath);
      return false;
    }
    return true;
  }

  private startWatcher(): void {
    if (this.watcher) return;
    this.watcher = chokidar.watch(this.vaultRoot, {
      ignored: (p: string) => {
        const rel = toPosixPath(path.relative(this.vaultRoot, p));
        if (!rel) return false;
        return (
          rel === '.kontur' ||
          rel.startsWith('.kontur/') ||
          rel === 'attachments' ||
          rel.startsWith('attachments/') ||
          rel === '.git' ||
          rel.startsWith('.git/') ||
          rel.endsWith('.tmp')
        );
      },
      ignoreInitial: true,
      persistent: true,
      awaitWriteFinish: { stabilityThreshold: 180, pollInterval: 60 },
    });

    const handleAddOrChange = (absPath: string) => {
      if (!absPath.toLowerCase().endsWith('.md')) return;
      const rel = toPosixPath(path.relative(this.vaultRoot, absPath));
      if (this.isSuppressed(rel)) return;
      try {
        this.indexSingleFile(rel);
        this.db.resolveAllLinks();
      } catch {
        // tolerate transient write conflicts
      }
    };

    const handleUnlink = (absPath: string) => {
      if (!absPath.toLowerCase().endsWith('.md')) return;
      const rel = toPosixPath(path.relative(this.vaultRoot, absPath));
      if (this.isSuppressed(rel)) return;
      try {
        this.db.deleteNoteByPath(rel);
        this.db.resolveAllLinks();
      } catch {
        // ignore
      }
    };

    this.watcher.on('add', handleAddOrChange);
    this.watcher.on('change', handleAddOrChange);
    this.watcher.on('unlink', handleUnlink);
  }

  private walkMarkdownFiles(): string[] {
    const out: string[] = [];
    const walk = (dir: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const e of entries) {
        if (e.name === '.kontur' || e.name === 'attachments' || e.name === '.git' || e.name.startsWith('.')) {
          continue;
        }
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) {
          walk(abs);
        } else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
          out.push(toPosixPath(path.relative(this.vaultRoot, abs)));
        }
      }
    };
    walk(this.vaultRoot);
    return out;
  }

  public listDiskFolders(): string[] {
    const out: string[] = [];
    const walk = (dir: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const e of entries) {
        if (
          !e.isDirectory() ||
          e.name === '.kontur' ||
          e.name === 'attachments' ||
          e.name === '.git' ||
          e.name.startsWith('.')
        ) {
          continue;
        }
        const abs = path.join(dir, e.name);
        out.push(toPosixPath(path.relative(this.vaultRoot, abs)));
        walk(abs);
      }
    };
    walk(this.vaultRoot);
    return out.sort((a, b) => a.localeCompare(b, 'ru'));
  }

  private buildIndexRecord(relPath: string, raw: string, stat: fs.Stats): IndexedNoteRecord {
    const parsed = parseMarkdownDocument(raw);
    const fm = parsed.frontmatter;
    const stem = path.basename(relPath, path.extname(relPath));
    const dir = path.dirname(relPath);
    const folder = dir === '.' ? '' : toPosixPath(dir);

    // Deterministic fallback ID for plain .md files without frontmatter id
    const id =
      fm.id ||
      `md-${crypto.createHash('sha1').update(relPath).digest('hex').slice(0, 12)}`;

    const title = fm.title || parsed.firstHeading || stem.replace(/[-_]+/g, ' ').trim() || stem;
    const createdAt = fm.created || (stat.birthtimeMs > 0 ? new Date(stat.birthtimeMs) : stat.mtime).toISOString();
    const updatedAt = fm.updated || stat.mtime.toISOString();
    const type: NoteType = fm.type || (fm.url || parsed.firstUrl ? 'note' : 'note');

    const tags: Array<{ tag: string; origin: 'frontmatter' | 'inline' }> = [];
    const seenTag = new Set<string>();
    for (const t of fm.tags ?? []) {
      const clean = normalizeTag(t);
      if (clean && !seenTag.has(clean)) {
        seenTag.add(clean);
        tags.push({ tag: clean, origin: 'frontmatter' });
      }
    }
    for (const t of parsed.inlineTags) {
      if (t && !seenTag.has(t)) {
        seenTag.add(t);
        tags.push({ tag: t, origin: 'inline' });
      }
    }

    const links: IndexedNoteRecord['links'] = [];
    for (const wl of parsed.wikiLinks) {
      links.push({
        targetTitle: wl.targetTitle,
        targetNorm: normalizeLinkKey(wl.targetTitle),
        kind: 'wiki',
        label: null,
        context: wl.context,
      });
    }
    for (const ml of fm.manual_links ?? []) {
      links.push({
        targetTitle: ml.target,
        targetNorm: normalizeLinkKey(ml.target),
        kind: 'manual',
        label: ml.label ?? null,
        context: ml.label ? `Ручная связь (${ml.label})` : 'Ручная связь',
      });
    }

    return {
      id,
      path: relPath,
      title,
      titleNorm: normalizeLinkKey(title),
      stemNorm: normalizeLinkKey(stem),
      folder,
      type,
      contentHash: sha1(raw),
      mtimeMs: stat.mtimeMs,
      sizeBytes: stat.size,
      createdAt,
      updatedAt,
      pinned: Boolean(fm.pinned),
      bodyText: parsed.bodyText,
      excerpt: parsed.excerpt,
      url: fm.url ?? null,
      linkPreview: fm.link_preview ?? null,
      manualLinks: fm.manual_links ?? [],
      attachments: fm.attachments ?? [],
      source: fm.source ?? null,
      wordCount: parsed.wordCount,
      tags,
      links,
    };
  }

  private indexSingleFile(relPath: string): IndexedNoteRecord | null {
    const abs = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, relPath));
    if (!fs.existsSync(abs)) {
      this.db.deleteNoteByPath(relPath);
      return null;
    }
    const stat = fs.statSync(abs);
    const raw = fs.readFileSync(abs, 'utf-8');
    const rec = this.buildIndexRecord(relPath, raw, stat);
    this.db.upsertNote(rec);
    return rec;
  }

  /**
   * Scans the local vault directory and updates SQLite FTS5 index ONLY for changed/new/removed `.md` files.
   */
  public scanIncremental(): ScanReport {
    const t0 = performance.now();
    const diskFiles = this.walkMarkdownFiles();
    const diskSet = new Set(diskFiles);
    const existing = this.db.getIndexedFileStates();

    let indexed = 0;
    let skipped = 0;
    let removed = 0;

    this.db.transaction(() => {
      for (const rel of existing.keys()) {
        if (!diskSet.has(rel)) {
          this.db.deleteNoteByPath(rel);
          removed++;
        }
      }

      for (const rel of diskFiles) {
        const abs = path.join(this.vaultRoot, rel);
        const stat = fs.statSync(abs);
        const prev = existing.get(rel);
        if (
          prev &&
          Math.abs(prev.mtimeMs - stat.mtimeMs) < 1 &&
          prev.sizeBytes === stat.size
        ) {
          skipped++;
          continue;
        }
        const raw = fs.readFileSync(abs, 'utf-8');
        const hash = sha1(raw);
        if (prev && prev.contentHash === hash) {
          // Only mtime changed, update lightweight or re-upsert
          const rec = this.buildIndexRecord(rel, raw, stat);
          this.db.upsertNote(rec);
          skipped++;
          continue;
        }
        const rec = this.buildIndexRecord(rel, raw, stat);
        this.db.upsertNote(rec);
        indexed++;
      }

      if (indexed > 0 || removed > 0) {
        this.db.resolveAllLinks();
      }
    });

    const durationMs = Math.round((performance.now() - t0) * 10) / 10;
    this.lastScanAt = new Date().toISOString();
    this.lastScanDurationMs = durationMs;
    this.db.setMeta('last_scan_at', this.lastScanAt);
    this.db.setMeta('last_scan_ms', String(durationMs));

    return {
      totalFiles: diskFiles.length,
      indexed,
      skipped,
      removed,
      durationMs,
    };
  }

  /**
   * Drops and completely rebuilds the derived SQLite + FTS5 index from `.md` files on disk.
   */
  public rebuildIndex(): ScanReport {
    this.db.resetAll();
    const report = this.scanIncremental();
    this.db.resolveAllLinks();
    return report;
  }

  private writeAtomic(absPath: string, content: string): void {
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    const tmp = `${absPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, content, 'utf-8');
    fs.renameSync(tmp, absPath);
  }

  private allocateUniquePath(folder: string, preferredStem: string, ignoreRelPath?: string): string {
    const cleanFolder = sanitizeFolderPath(folder);
    const stem = slugifyFilename(preferredStem, 'zametka');
    let candidate = cleanFolder ? `${cleanFolder}/${stem}.md` : `${stem}.md`;
    let counter = 2;
    while (
      candidate !== ignoreRelPath &&
      fs.existsSync(path.join(this.vaultRoot, candidate))
    ) {
      candidate = cleanFolder
        ? `${cleanFolder}/${stem}-${counter++}.md`
        : `${stem}-${counter++}.md`;
    }
    return candidate;
  }

  private saveNoteRevision(noteId: string, rawMarkdown: string, force = false): void {
    if (!this.settings.keepNoteHistory) return;
    const now = Date.now();
    const last = this.lastRevisionTime.get(noteId) ?? 0;
    if (!force && now - last < 90_000) return;

    const dir = path.join(this.historyDir, noteId.replace(/[^a-zA-Z0-9_-]/g, '_'));
    fs.mkdirSync(dir, { recursive: true });

    // Skip if identical to latest snapshot
    const existing = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .sort()
      .reverse();
    if (existing.length > 0) {
      const latestRaw = fs.readFileSync(path.join(dir, existing[0]), 'utf-8');
      if (sha1(latestRaw) === sha1(rawMarkdown)) return;
    }

    const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(dir, `${stamp}.md`), rawMarkdown, 'utf-8');
    this.lastRevisionTime.set(noteId, now);

    // Prune oldest revisions
    const all = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .sort()
      .reverse();
    for (const old of all.slice(this.settings.maxRevisionsPerNote)) {
      try {
        fs.unlinkSync(path.join(dir, old));
      } catch {
        // ignore
      }
    }
  }

  public listNotes(opts?: NoteQueryOptions): NoteSummary[] {
    return this.db.queryNotes(opts);
  }

  public getAllNoteTitles(): Array<{ id: string; title: string; folder: string; type: NoteType }> {
    return this.db.getAllNoteTitles();
  }

  public getNote(id: string): NoteDetail | null {
    const row = this.db.getNoteRowById(id);
    if (!row) return null;
    const relPath = String(row.path);
    const abs = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, relPath));
    if (!fs.existsSync(abs)) {
      this.db.deleteNoteById(id);
      return null;
    }

    const rawMarkdown = fs.readFileSync(abs, 'utf-8');
    const parsed = parseMarkdownDocument(rawMarkdown);
    const connections = this.db.getNoteConnections(id);
    const tags = Array.from(
      new Set([...(parsed.frontmatter.tags ?? []), ...parsed.inlineTags])
    ).sort();

    return {
      id,
      path: relPath,
      title: String(row.title),
      folder: String(row.folder),
      type: String(row.type) as NoteType,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      pinned: Number(row.pinned) === 1,
      excerpt: String(row.excerpt),
      tags,
      url: row.url ? String(row.url) : undefined,
      linkPreview: row.link_preview_json
        ? (JSON.parse(String(row.link_preview_json)) as LinkPreview)
        : undefined,
      manualLinks: parsed.frontmatter.manual_links ?? [],
      attachments: parsed.frontmatter.attachments ?? [],
      attachmentsCount: (parsed.frontmatter.attachments ?? []).length,
      source: row.source_json ? (JSON.parse(String(row.source_json)) as NoteSource) : undefined,
      wordCount: Number(row.word_count ?? 0),
      sizeBytes: Number(row.size_bytes ?? 0),
      outgoingCount: connections.outgoingLinks.length,
      incomingCount: connections.backlinks.length,
      body: parsed.body,
      rawMarkdown,
      outgoingLinks: connections.outgoingLinks,
      backlinks: connections.backlinks,
      sharedTagNeighbors: connections.sharedTagNeighbors,
    };
  }

  public createNote(input: CreateNoteInput): NoteDetail {
    const nowIso = new Date().toISOString();
    const createdAt = input.createdAt || nowIso;
    const updatedAt = input.updatedAt || nowIso;
    const body = input.body ?? '';
    const folder = sanitizeFolderPath(input.folder ?? '');

    let title = (input.title ?? '').trim();
    if (!title) {
      if (input.linkPreview?.title) {
        title = input.linkPreview.title.slice(0, 80);
      } else {
        const firstLine = body
          .split('\n')
          .map((l) => l.replace(/^#+\s*/, '').replace(/^[-*+>\s]+/, '').trim())
          .find((l) => l.length > 0);
        title = firstLine ? firstLine.slice(0, 72) : 'Новая заметка';
      }
    }

    const id = generateNoteId();
    const fm: NoteFrontmatter = {
      id,
      title,
      type: input.type || (input.url ? 'link' : 'note'),
      created: createdAt,
      updated: updatedAt,
      tags: Array.from(new Set((input.tags ?? []).map(normalizeTag).filter(Boolean))),
      pinned: input.pinned || undefined,
      url: input.url?.trim() || undefined,
      link_preview: input.linkPreview,
      manual_links: input.manualLinks,
      attachments: input.attachments,
      source: input.source,
    };

    const relPath = this.allocateUniquePath(folder, title);
    const absPath = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, relPath));
    const serialized = serializeMarkdownDocument(fm, body);

    this.suppressWatch(relPath);
    this.writeAtomic(absPath, serialized);
    this.indexSingleFile(relPath);
    this.db.resolveAllLinks();
    this.saveNoteRevision(id, serialized, true);

    return this.getNote(id)!;
  }

  public updateNote(id: string, patch: UpdateNoteInput): NoteDetail {
    const row = this.db.getNoteRowById(id);
    if (!row) throw new Error('Заметка не найдена');

    const oldRelPath = String(row.path);
    const oldAbsPath = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, oldRelPath));
    if (!fs.existsSync(oldAbsPath)) throw new Error('Файл заметки не найден на диске');

    const prevRaw = fs.readFileSync(oldAbsPath, 'utf-8');
    const parsed = parseMarkdownDocument(prevRaw);
    const oldTitle = String(row.title);
    const oldFolder = String(row.folder);

    const newTitle =
      patch.title !== undefined && patch.title.trim() ? patch.title.trim() : oldTitle;
    const newFolder =
      patch.folder !== undefined ? sanitizeFolderPath(patch.folder) : oldFolder;
    const newBody = patch.body !== undefined ? patch.body : parsed.body;
    const nowIso = new Date().toISOString();

    const fm: NoteFrontmatter = {
      id,
      title: newTitle,
      type: patch.type ?? parsed.frontmatter.type ?? (String(row.type) as NoteType),
      created: parsed.frontmatter.created ?? String(row.created_at),
      updated: nowIso,
      tags:
        patch.tags !== undefined
          ? Array.from(new Set(patch.tags.map(normalizeTag).filter(Boolean)))
          : parsed.frontmatter.tags ?? [],
      pinned:
        patch.pinned !== undefined
          ? patch.pinned || undefined
          : parsed.frontmatter.pinned,
      url:
        patch.url === null
          ? undefined
          : patch.url !== undefined
            ? patch.url.trim() || undefined
            : parsed.frontmatter.url,
      link_preview:
        patch.linkPreview === null
          ? undefined
          : patch.linkPreview !== undefined
            ? patch.linkPreview
            : parsed.frontmatter.link_preview,
      manual_links:
        patch.manualLinks !== undefined
          ? patch.manualLinks
          : parsed.frontmatter.manual_links,
      attachments:
        patch.attachments !== undefined
          ? patch.attachments
          : parsed.frontmatter.attachments,
      source: parsed.frontmatter.source,
      extra: parsed.extraFrontmatter,
    };

    const nextRaw = serializeMarkdownDocument(fm, newBody);

    // Save previous revision before overwriting if changed
    if (sha1(prevRaw) !== sha1(nextRaw)) {
      this.saveNoteRevision(id, prevRaw, false);
    }

    const folderChanged = newFolder !== oldFolder;
    const titleChanged = newTitle !== oldTitle;
    let newRelPath = oldRelPath;

    if (folderChanged || (patch.renameFileOnTitleChange && titleChanged)) {
      const stem =
        patch.renameFileOnTitleChange && titleChanged
          ? newTitle
          : path.basename(oldRelPath, '.md');
      newRelPath = this.allocateUniquePath(newFolder, stem, oldRelPath);
    }

    const newAbsPath = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, newRelPath));
    this.suppressWatch(oldRelPath);
    this.suppressWatch(newRelPath);
    this.writeAtomic(newAbsPath, nextRaw);

    if (newRelPath !== oldRelPath && fs.existsSync(oldAbsPath)) {
      fs.unlinkSync(oldAbsPath);
    }

    // Update [[wiki-links]] and manual_links across other notes when renamed
    if (titleChanged && this.settings.updateWikiLinksOnRename) {
      this.propagateTitleRename(id, oldTitle, newTitle);
    }

    this.indexSingleFile(newRelPath);
    this.db.resolveAllLinks();

    return this.getNote(id)!;
  }

  private propagateTitleRename(renamedId: string, oldTitle: string, newTitle: string): void {
    const oldNorm = normalizeLinkKey(oldTitle);
    const { backlinks } = this.db.getNoteConnections(renamedId);
    const uniqueSourceIds = new Set(backlinks.map((b) => b.noteId).filter(Boolean) as string[]);

    for (const srcId of uniqueSourceIds) {
      if (srcId === renamedId) continue;
      const srcRow = this.db.getNoteRowById(srcId);
      if (!srcRow) continue;
      const srcRel = String(srcRow.path);
      const srcAbs = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, srcRel));
      if (!fs.existsSync(srcAbs)) continue;

      const raw = fs.readFileSync(srcAbs, 'utf-8');
      const parsed = parseMarkdownDocument(raw);
      const bodyResult = rewriteWikiLinksInBody(parsed.body, oldTitle, newTitle);

      let manualChanged = false;
      const nextManual = (parsed.frontmatter.manual_links ?? []).map((ml) => {
        if (normalizeLinkKey(ml.target) === oldNorm) {
          manualChanged = true;
          return { ...ml, target: newTitle };
        }
        return ml;
      });

      if (!bodyResult.changed && !manualChanged) continue;

      const fm: NoteFrontmatter = {
        id: srcId,
        title: String(srcRow.title),
        type: parsed.frontmatter.type ?? (String(srcRow.type) as NoteType),
        created: parsed.frontmatter.created ?? String(srcRow.created_at),
        updated: parsed.frontmatter.updated ?? String(srcRow.updated_at),
        tags: parsed.frontmatter.tags ?? [],
        pinned: parsed.frontmatter.pinned,
        url: parsed.frontmatter.url,
        link_preview: parsed.frontmatter.link_preview,
        manual_links: nextManual.length > 0 ? nextManual : undefined,
        attachments: parsed.frontmatter.attachments,
        source: parsed.frontmatter.source,
        extra: parsed.extraFrontmatter,
      };

      const nextRaw = serializeMarkdownDocument(fm, bodyResult.body);
      this.suppressWatch(srcRel);
      this.writeAtomic(srcAbs, nextRaw);
      this.indexSingleFile(srcRel);
    }
  }

  public deleteNote(id: string): void {
    const row = this.db.getNoteRowById(id);
    if (!row) throw new Error('Заметка не найдена');
    const relPath = String(row.path);
    const absPath = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, relPath));
    this.suppressWatch(relPath);
    if (fs.existsSync(absPath)) {
      const prevRaw = fs.readFileSync(absPath, 'utf-8');
      this.saveNoteRevision(id, prevRaw, true);
      fs.unlinkSync(absPath);
    }
    this.db.deleteNoteById(id);
    this.db.resolveAllLinks();
  }

  public addManualLink(sourceId: string, targetIdOrTitle: string, label?: string): NoteDetail {
    const src = this.getNote(sourceId);
    if (!src) throw new Error('Исходная заметка не найдена');

    const targetRow = this.db.getNoteRowById(targetIdOrTitle);
    const targetTitle = targetRow ? String(targetRow.title) : targetIdOrTitle.trim();
    if (!targetTitle) throw new Error('Укажите целевую заметку');
    if (normalizeLinkKey(targetTitle) === normalizeLinkKey(src.title)) {
      throw new Error('Нельзя связать заметку саму с собой');
    }

    const exists = src.manualLinks.some(
      (ml) => normalizeLinkKey(ml.target) === normalizeLinkKey(targetTitle)
    );
    const nextManual = exists
      ? src.manualLinks.map((ml) =>
          normalizeLinkKey(ml.target) === normalizeLinkKey(targetTitle)
            ? { target: targetTitle, label: label?.trim() || undefined }
            : ml
        )
      : [...src.manualLinks, { target: targetTitle, label: label?.trim() || undefined }];

    return this.updateNote(sourceId, { manualLinks: nextManual });
  }

  public removeManualLink(sourceId: string, targetTitleOrId: string): NoteDetail {
    const src = this.getNote(sourceId);
    if (!src) throw new Error('Заметка не найдена');
    const targetRow = this.db.getNoteRowById(targetTitleOrId);
    const normA = normalizeLinkKey(targetTitleOrId);
    const normB = targetRow ? normalizeLinkKey(String(targetRow.title)) : normA;

    const nextManual = src.manualLinks.filter((ml) => {
      const k = normalizeLinkKey(ml.target);
      return k !== normA && k !== normB;
    });
    return this.updateNote(sourceId, { manualLinks: nextManual });
  }

  public resolveOrCreateNoteByTitle(title: string, defaultFolder = ''): { note: NoteDetail; created: boolean } {
    const existingId = this.db.findNoteIdByTitleOrSlug(title);
    if (existingId) {
      const existing = this.getNote(existingId);
      if (existing) return { note: existing, created: false };
    }
    const created = this.createNote({
      title: title.trim(),
      folder: defaultFolder,
      body: '',
      type: 'note',
    });
    return { note: created, created: true };
  }

  // --- Note Version History ---

  public listRevisions(noteId: string): NoteRevision[] {
    const dir = path.join(this.historyDir, noteId.replace(/[^a-zA-Z0-9_-]/g, '_'));
    if (!fs.existsSync(dir)) return [];
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .sort()
      .reverse();

    return files.map((filename) => {
      const abs = path.join(dir, filename);
      const stat = fs.statSync(abs);
      const raw = fs.readFileSync(abs, 'utf-8');
      const parsed = parseMarkdownDocument(raw);
      return {
        id: filename.replace(/\.md$/, ''),
        filename,
        createdAt: stat.mtime.toISOString(),
        sizeBytes: stat.size,
        excerpt: parsed.excerpt || '(пустая версия)',
      };
    });
  }

  public getRevisionContent(noteId: string, revId: string): string {
    const dir = path.join(this.historyDir, noteId.replace(/[^a-zA-Z0-9_-]/g, '_'));
    const clean = `${path.basename(revId).replace(/\.md$/, '')}.md`;
    const abs = assertInsideVault(dir, path.join(dir, clean));
    if (!fs.existsSync(abs)) throw new Error('Версия не найдена');
    return fs.readFileSync(abs, 'utf-8');
  }

  public restoreRevision(noteId: string, revId: string): NoteDetail {
    const revRaw = this.getRevisionContent(noteId, revId);
    const parsed = parseMarkdownDocument(revRaw);
    const current = this.getNote(noteId);
    if (!current) throw new Error('Заметка не найдена');

    // Preserve current state first
    this.saveNoteRevision(noteId, current.rawMarkdown, true);

    return this.updateNote(noteId, {
      title: parsed.frontmatter.title ?? current.title,
      body: parsed.body,
      tags: parsed.frontmatter.tags ?? current.tags,
      type: parsed.frontmatter.type ?? current.type,
      url: parsed.frontmatter.url ?? null,
      linkPreview: parsed.frontmatter.link_preview ?? null,
      manualLinks: parsed.frontmatter.manual_links ?? [],
      attachments: parsed.frontmatter.attachments ?? current.attachments,
    });
  }

  // --- Folders ---

  public getFolderTree(): FolderNode[] {
    return this.db.getFolderTree(this.listDiskFolders());
  }

  public createFolder(folderPath: string): string {
    const clean = sanitizeFolderPath(folderPath);
    if (!clean) throw new Error('Укажите корректное имя папки');
    const abs = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, clean));
    fs.mkdirSync(abs, { recursive: true });
    return clean;
  }

  public renameFolder(oldFolderPath: string, newFolderPath: string): { oldPath: string; newPath: string } {
    const cleanOld = sanitizeFolderPath(oldFolderPath);
    const cleanNew = sanitizeFolderPath(newFolderPath);
    if (!cleanOld || !cleanNew) throw new Error('Некорректный путь папки');
    if (cleanOld === cleanNew) return { oldPath: cleanOld, newPath: cleanNew };
    if (cleanNew.startsWith(`${cleanOld}/`)) {
      throw new Error('Нельзя переместить папку внутрь самой себя');
    }

    const absOld = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, cleanOld));
    const absNew = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, cleanNew));
    if (!fs.existsSync(absOld)) throw new Error('Папка не найдена');
    if (fs.existsSync(absNew)) throw new Error('Папка с таким именем уже существует');

    fs.mkdirSync(path.dirname(absNew), { recursive: true });
    fs.renameSync(absOld, absNew);
    this.scanIncremental();
    return { oldPath: cleanOld, newPath: cleanNew };
  }

  public deleteFolder(folderPath: string, moveNotesToRoot = true): void {
    const clean = sanitizeFolderPath(folderPath);
    if (!clean) throw new Error('Нельзя удалить корневую папку');
    const abs = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, clean));
    if (!fs.existsSync(abs)) throw new Error('Папка не найдена');

    const affected = this.db.queryNotes({ folder: clean, limit: 5000 });
    if (moveNotesToRoot) {
      for (const n of affected) {
        this.updateNote(n.id, { folder: '' });
      }
    }
    fs.rmSync(abs, { recursive: true, force: true });
    this.scanIncremental();
  }

  // --- Tags & Graph ---

  public getTags(): TagStat[] {
    return this.db.getTags();
  }

  public getGraph(opts?: GraphFilterOptions): GraphPayload {
    return this.db.getGraph(opts);
  }

  // --- Attachments ---

  public saveAttachment(file: {
    originalname: string;
    mimetype: string;
    buffer: Buffer;
  }): AttachmentRef {
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const targetDir = path.join(this.attachmentsDir, month);
    fs.mkdirSync(targetDir, { recursive: true });

    // Decode UTF-8 originalname cleanly (multer sometimes provides latin1)
    let displayName = file.originalname || 'file';
    try {
      const redecoded = Buffer.from(displayName, 'latin1').toString('utf8');
      if (/[\u0400-\u04FF]/.test(redecoded) && !/[\u0400-\u04FF]/.test(displayName)) {
        displayName = redecoded;
      }
    } catch {
      // keep as-is
    }

    const ext = path.extname(displayName).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 12);
    const stem = slugifyFilename(path.basename(displayName, path.extname(displayName)), 'file');
    const unique = `${stem}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    const abs = assertInsideVault(this.attachmentsDir, path.join(targetDir, unique));
    fs.writeFileSync(abs, file.buffer);

    return {
      path: `attachments/${month}/${unique}`,
      name: path.basename(displayName),
      mime: file.mimetype || 'application/octet-stream',
      size: file.buffer.byteLength,
    };
  }

  public deleteAttachmentFile(relPath: string): void {
    const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean.startsWith('attachments/')) return;
    const abs = assertInsideVault(this.attachmentsDir, path.join(this.vaultRoot, clean));
    if (fs.existsSync(abs)) fs.unlinkSync(abs);
  }

  // --- Link Preview ---

  public async extractLinkPreview(url: string): Promise<LinkPreview> {
    return fetchLinkPreview(url, this.settings.allowLinkPreviewFetch);
  }

  // --- Telegram Import ---

  public previewTelegramImport(
    rawJson: unknown,
    options: TelegramImportOptions,
    mediaSource?: TelegramMediaSource
  ): TelegramPreviewResult {
    const existingIds = this.db.getExistingTelegramMessageIds();
    return buildTelegramPreview(rawJson, options, existingIds, mediaSource);
  }

  public executeTelegramImport(
    rawJson: unknown,
    options: TelegramImportOptions,
    mediaSource?: TelegramMediaSource
  ): TelegramImportReport {
    const t0 = performance.now();
    const chats = extractTelegramChats(rawJson);
    const idx = Math.min(Math.max(options.chatIndex ?? 0, 0), chats.length - 1);
    const chat = chats[idx];

    const existingIds = this.db.getExistingTelegramMessageIds();
    const analysis = prepareTelegramNotes(chat, options, existingIds, mediaSource);

    const createdNoteIds: string[] = [];
    let mediaCopied = 0;

    this.db.transaction(() => {
      for (const note of analysis.prepared) {
        let finalBody = note.bodyMarkdown;
        let attachments: AttachmentRef[] = [];

        if (options.copyMedia && note.mediaRefs.length > 0) {
          const copied = copyMediaIntoVault(this.vaultRoot, note, mediaSource);
          attachments = copied.attachments;
          mediaCopied += copied.copiedCount;
          if (copied.markdownBlock) {
            finalBody = finalBody
              ? `${finalBody}\n\n${copied.markdownBlock}`
              : copied.markdownBlock;
          }
        }

        const fm: NoteFrontmatter = {
          ...note.frontmatter,
          attachments: attachments.length > 0 ? attachments : undefined,
        };

        const relPath = this.allocateUniquePath(
          note.folder,
          path.basename(note.filename, '.md')
        );
        const absPath = assertInsideVault(this.vaultRoot, path.join(this.vaultRoot, relPath));
        const serialized = serializeMarkdownDocument(fm, finalBody);

        this.suppressWatch(relPath);
        this.writeAtomic(absPath, serialized);
        this.indexSingleFile(relPath);
        createdNoteIds.push(note.id);
      }

      this.db.resolveAllLinks();
    });

    const durationMs = Math.round((performance.now() - t0) * 10) / 10;
    return {
      chatName: chat.name || 'Избранное',
      targetFolder: sanitizeFolderPath(options.targetFolder || `Telegram/${chat.name || 'Избранное'}`),
      createdCount: createdNoteIds.length,
      skippedDuplicates: analysis.duplicateCount,
      skippedService: analysis.serviceSkippedCount,
      skippedEmpty: analysis.emptySkippedCount,
      mergedMessages: analysis.mergedMessages,
      mediaCopied,
      replyLinksCreated: analysis.replyLinksCount,
      createdNoteIds,
      durationMs,
    };
  }

  // --- Backups & Status ---

  public listBackups(): BackupInfo[] {
    return this.backups.listBackups();
  }

  public async createBackupNow(reason: BackupInfo['reason'] = 'manual'): Promise<BackupInfo> {
    const info = await this.backups.createBackup(reason, this.settings.maxBackups, false);
    if (!info) throw new Error('Не удалось создать резервную копию');
    return info;
  }

  public async restoreBackup(
    filename: string
  ): Promise<{ restoredFiles: number; safetyBackup: string | null; scan: ScanReport }> {
    const res = await this.backups.restoreBackup(filename, this.settings.maxBackups);
    const scan = this.rebuildIndex();
    return { ...res, scan };
  }

  public getStatus(): VaultStatus {
    const dbStats = this.db.getStats();
    const backups = this.backups.listBackups();
    const diskFolders = this.listDiskFolders();

    let attachmentsCount = 0;
    let attachmentsSizeBytes = 0;
    const walkAtt = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) walkAtt(abs);
        else if (e.isFile()) {
          attachmentsCount++;
          attachmentsSizeBytes += fs.statSync(abs).size;
        }
      }
    };
    walkAtt(this.attachmentsDir);

    let mdSizeBytes = 0;
    for (const rel of this.walkMarkdownFiles()) {
      try {
        mdSizeBytes += fs.statSync(path.join(this.vaultRoot, rel)).size;
      } catch {
        // ignore
      }
    }

    let indexSizeBytes = 0;
    try {
      indexSizeBytes = fs.statSync(this.db.dbPath).size;
    } catch {
      // ignore
    }

    return {
      vaultPath: this.vaultRoot,
      indexPath: this.db.dbPath,
      backupsDir: this.backups.backupsDir,
      sqliteVersion: this.db.sqliteVersion,
      ftsEnabled: true,
      notesCount: dbStats.notesCount,
      foldersCount: diskFolders.length,
      tagsCount: dbStats.tagsCount,
      linksCount: dbStats.linksCount,
      attachmentsCount,
      attachmentsSizeBytes,
      vaultSizeBytes: mdSizeBytes + attachmentsSizeBytes,
      indexSizeBytes,
      lastScanAt: this.lastScanAt ?? this.db.getMeta('last_scan_at'),
      lastScanDurationMs: this.lastScanDurationMs,
      lastBackupAt: backups[0]?.createdAt ?? null,
      backupsCount: backups.length,
      watcherActive: this.watcher !== null,
      settings: this.getSettings(),
    };
  }
}
