import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalizeLinkKey } from './markdown.ts';
import type {
  AttachmentRef,
  FolderNode,
  GraphEdge,
  GraphFilterOptions,
  GraphNode,
  GraphPayload,
  LinkPreview,
  LinkedNoteRef,
  ManualLink,
  NoteSource,
  NoteSummary,
  NoteType,
  SharedTagNeighbor,
  TagStat,
} from './types.ts';

export interface IndexedNoteRecord {
  id: string;
  path: string;
  title: string;
  titleNorm: string;
  stemNorm: string;
  folder: string;
  type: NoteType;
  contentHash: string;
  mtimeMs: number;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
  bodyText: string;
  excerpt: string;
  url: string | null;
  linkPreview: LinkPreview | null;
  manualLinks: ManualLink[];
  attachments: AttachmentRef[];
  source: NoteSource | null;
  wordCount: number;
  tags: Array<{ tag: string; origin: 'frontmatter' | 'inline' }>;
  links: Array<{
    targetTitle: string;
    targetNorm: string;
    kind: 'wiki' | 'manual' | 'reply';
    label: string | null;
    context: string | null;
  }>;
}

export interface NoteQueryOptions {
  q?: string;
  folder?: string; // prefix match (includes subfolders) unless exactFolder=true
  exactFolder?: boolean;
  tag?: string;
  type?: NoteType | 'all';
  pinnedOnly?: boolean;
  dateFrom?: string;
  dateTo?: string;
  sort?: 'updated_desc' | 'updated_asc' | 'created_desc' | 'created_asc' | 'title_asc';
  limit?: number;
  offset?: number;
}

const SCHEMA_VERSION = '1';

export class VaultDatabase {
  private db: DatabaseSync;
  public readonly dbPath: string;
  public readonly sqliteVersion: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA temp_store = MEMORY;');

    const vRow = this.db.prepare('SELECT sqlite_version() AS v').get();
    this.sqliteVersion = String(vRow?.v ?? 'unknown');

    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        path TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        title_norm TEXT NOT NULL,
        stem_norm TEXT NOT NULL,
        folder TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL DEFAULT 'note',
        content_hash TEXT NOT NULL,
        mtime_ms REAL NOT NULL,
        size_bytes INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        body_text TEXT NOT NULL DEFAULT '',
        excerpt TEXT NOT NULL DEFAULT '',
        url TEXT,
        link_preview_json TEXT,
        manual_links_json TEXT,
        attachments_json TEXT,
        attachments_count INTEGER NOT NULL DEFAULT 0,
        source_json TEXT,
        source_platform TEXT,
        source_message_id INTEGER,
        source_reply_to INTEGER,
        word_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_notes_folder ON notes(folder);
      CREATE INDEX IF NOT EXISTS idx_notes_type ON notes(type);
      CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_notes_created ON notes(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_notes_title_norm ON notes(title_norm);
      CREATE INDEX IF NOT EXISTS idx_notes_stem_norm ON notes(stem_norm);
      CREATE INDEX IF NOT EXISTS idx_notes_tg_msg ON notes(source_platform, source_message_id);

      CREATE TABLE IF NOT EXISTS tags (
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        tag TEXT NOT NULL,
        origin TEXT NOT NULL DEFAULT 'frontmatter',
        PRIMARY KEY (note_id, tag)
      );

      CREATE INDEX IF NOT EXISTS idx_tags_tag ON tags(tag);

      CREATE TABLE IF NOT EXISTS links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        target_title TEXT NOT NULL,
        target_norm TEXT NOT NULL,
        target_id TEXT REFERENCES notes(id) ON DELETE SET NULL,
        kind TEXT NOT NULL DEFAULT 'wiki',
        label TEXT,
        context TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_links_source ON links(source_id);
      CREATE INDEX IF NOT EXISTS idx_links_target ON links(target_id);
      CREATE INDEX IF NOT EXISTS idx_links_target_norm ON links(target_norm);

      CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
        note_id UNINDEXED,
        title,
        body_text,
        tags_text,
        folder,
        tokenize='unicode61 remove_diacritics 2'
      );
    `);

    this.setMeta('schema_version', SCHEMA_VERSION);
  }

  public resetAll(): void {
    this.transaction(() => {
      this.db.exec(`
        DELETE FROM links;
        DELETE FROM tags;
        DELETE FROM notes;
        DELETE FROM notes_fts;
      `);
    });
  }

  public transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  public close(): void {
    this.db.close();
  }

  public setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  public getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? String(row.value) : null;
  }

  public getIndexedFileStates(): Map<string, { id: string; mtimeMs: number; sizeBytes: number; contentHash: string }> {
    const rows = this.db
      .prepare('SELECT id, path, mtime_ms, size_bytes, content_hash FROM notes')
      .all();
    const map = new Map<string, { id: string; mtimeMs: number; sizeBytes: number; contentHash: string }>();
    for (const r of rows) {
      map.set(String(r.path), {
        id: String(r.id),
        mtimeMs: Number(r.mtime_ms),
        sizeBytes: Number(r.size_bytes),
        contentHash: String(r.content_hash),
      });
    }
    return map;
  }

  public upsertNote(rec: IndexedNoteRecord): void {
    // If another path previously owned this id (rename) or another id owned this path, remove stale rows cleanly
    const existingByPath = this.db
      .prepare('SELECT id FROM notes WHERE path = ?')
      .get(rec.path);
    if (existingByPath && String(existingByPath.id) !== rec.id) {
      this.deleteNoteByIdInternal(String(existingByPath.id));
    }

    this.db.prepare('DELETE FROM notes_fts WHERE note_id = ?').run(rec.id);
    this.db.prepare('DELETE FROM tags WHERE note_id = ?').run(rec.id);
    this.db.prepare('DELETE FROM links WHERE source_id = ?').run(rec.id);

    this.db
      .prepare(`
        INSERT INTO notes (
          id, path, title, title_norm, stem_norm, folder, type,
          content_hash, mtime_ms, size_bytes, created_at, updated_at,
          pinned, body_text, excerpt, url, link_preview_json,
          manual_links_json, attachments_json, attachments_count,
          source_json, source_platform, source_message_id, source_reply_to, word_count
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?, ?
        )
        ON CONFLICT(id) DO UPDATE SET
          path = excluded.path,
          title = excluded.title,
          title_norm = excluded.title_norm,
          stem_norm = excluded.stem_norm,
          folder = excluded.folder,
          type = excluded.type,
          content_hash = excluded.content_hash,
          mtime_ms = excluded.mtime_ms,
          size_bytes = excluded.size_bytes,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          pinned = excluded.pinned,
          body_text = excluded.body_text,
          excerpt = excluded.excerpt,
          url = excluded.url,
          link_preview_json = excluded.link_preview_json,
          manual_links_json = excluded.manual_links_json,
          attachments_json = excluded.attachments_json,
          attachments_count = excluded.attachments_count,
          source_json = excluded.source_json,
          source_platform = excluded.source_platform,
          source_message_id = excluded.source_message_id,
          source_reply_to = excluded.source_reply_to,
          word_count = excluded.word_count
      `)
      .run(
        rec.id,
        rec.path,
        rec.title,
        rec.titleNorm,
        rec.stemNorm,
        rec.folder,
        rec.type,
        rec.contentHash,
        rec.mtimeMs,
        rec.sizeBytes,
        rec.createdAt,
        rec.updatedAt,
        rec.pinned ? 1 : 0,
        rec.bodyText,
        rec.excerpt,
        rec.url,
        rec.linkPreview ? JSON.stringify(rec.linkPreview) : null,
        rec.manualLinks.length > 0 ? JSON.stringify(rec.manualLinks) : null,
        rec.attachments.length > 0 ? JSON.stringify(rec.attachments) : null,
        rec.attachments.length,
        rec.source ? JSON.stringify(rec.source) : null,
        rec.source?.platform ?? null,
        rec.source?.messageId ?? null,
        rec.source?.replyToMessageId ?? null,
        rec.wordCount
      );

    const insertTag = this.db.prepare(
      'INSERT OR IGNORE INTO tags (note_id, tag, origin) VALUES (?, ?, ?)'
    );
    const uniqueTags: string[] = [];
    const seenTags = new Set<string>();
    for (const t of rec.tags) {
      if (!t.tag || seenTags.has(t.tag)) continue;
      seenTags.add(t.tag);
      uniqueTags.push(t.tag);
      insertTag.run(rec.id, t.tag, t.origin);
    }

    const insertLink = this.db.prepare(
      'INSERT INTO links (source_id, target_title, target_norm, target_id, kind, label, context) VALUES (?, ?, ?, NULL, ?, ?, ?)'
    );
    for (const l of rec.links) {
      insertLink.run(rec.id, l.targetTitle, l.targetNorm, l.kind, l.label, l.context);
    }

    this.db
      .prepare('INSERT INTO notes_fts (note_id, title, body_text, tags_text, folder) VALUES (?, ?, ?, ?, ?)')
      .run(rec.id, rec.title, rec.bodyText, uniqueTags.join(' '), rec.folder);
  }

  private deleteNoteByIdInternal(id: string): void {
    this.db.prepare('DELETE FROM notes_fts WHERE note_id = ?').run(id);
    this.db.prepare('DELETE FROM notes WHERE id = ?').run(id);
  }

  public deleteNoteByPath(relPath: string): void {
    const row = this.db.prepare('SELECT id FROM notes WHERE path = ?').get(relPath);
    if (row) {
      this.deleteNoteByIdInternal(String(row.id));
    }
  }

  public deleteNoteById(id: string): void {
    this.deleteNoteByIdInternal(id);
  }

  /**
   * Resolves all link targets (by exact ID, normalized title, filename stem, or relative path).
   * Also creates/refreshes Telegram reply links from `source_reply_to -> source_message_id`.
   */
  public resolveAllLinks(): void {
    const noteRows = this.db
      .prepare('SELECT id, path, title, title_norm, stem_norm, source_platform, source_message_id, source_reply_to FROM notes')
      .all();

    const byId = new Map<string, string>();
    const byTitle = new Map<string, string>();
    const byStem = new Map<string, string>();
    const byPath = new Map<string, string>();
    const byTgMsg = new Map<number, { id: string; title: string }>();

    for (const r of noteRows) {
      const id = String(r.id);
      const title = String(r.title);
      byId.set(id.toLowerCase(), id);
      if (!byTitle.has(String(r.title_norm))) {
        byTitle.set(String(r.title_norm), id);
      }
      if (!byStem.has(String(r.stem_norm))) {
        byStem.set(String(r.stem_norm), id);
      }
      byPath.set(normalizeLinkKey(String(r.path)), id);

      if (r.source_platform === 'telegram' && r.source_message_id != null) {
        byTgMsg.set(Number(r.source_message_id), { id, title });
      }
    }

    // Re-sync implicit Telegram reply edges so cross-import replies resolve too
    this.db.prepare("DELETE FROM links WHERE kind = 'reply'").run();
    const insertReply = this.db.prepare(
      "INSERT INTO links (source_id, target_title, target_norm, target_id, kind, label, context) VALUES (?, ?, ?, ?, 'reply', 'ответ на', 'Ответ на сообщение в Telegram')"
    );
    for (const r of noteRows) {
      if (r.source_platform === 'telegram' && r.source_reply_to != null) {
        const target = byTgMsg.get(Number(r.source_reply_to));
        const srcId = String(r.id);
        if (target && target.id !== srcId) {
          insertReply.run(srcId, target.title, normalizeLinkKey(target.title), target.id);
        }
      }
    }

    const linkRows = this.db
      .prepare("SELECT id, source_id, target_norm, target_id FROM links WHERE kind != 'reply'")
      .all();
    const updateLink = this.db.prepare('UPDATE links SET target_id = ? WHERE id = ?');

    for (const lr of linkRows) {
      const norm = String(lr.target_norm);
      const sourceId = String(lr.source_id);
      const resolved =
        byId.get(norm) ?? byTitle.get(norm) ?? byPath.get(norm) ?? byStem.get(norm) ?? null;
      const finalTarget = resolved && resolved !== sourceId ? resolved : null;
      const currentTarget = lr.target_id ? String(lr.target_id) : null;
      if (finalTarget !== currentTarget) {
        updateLink.run(finalTarget, Number(lr.id));
      }
    }
  }

  public getExistingTelegramMessageIds(): Set<number> {
    const rows = this.db
      .prepare("SELECT source_message_id FROM notes WHERE source_platform = 'telegram' AND source_message_id IS NOT NULL")
      .all();
    const set = new Set<number>();
    for (const r of rows) {
      set.add(Number(r.source_message_id));
    }
    return set;
  }

  public getNoteRowById(id: string): Record<string, unknown> | undefined {
    return this.db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
  }

  public findNoteIdByTitleOrSlug(query: string): string | null {
    const norm = normalizeLinkKey(query);
    if (!norm) return null;
    const byId = this.db.prepare('SELECT id FROM notes WHERE lower(id) = ?').get(norm);
    if (byId) return String(byId.id);
    const byTitle = this.db.prepare('SELECT id FROM notes WHERE title_norm = ?').get(norm);
    if (byTitle) return String(byTitle.id);
    const byStem = this.db.prepare('SELECT id FROM notes WHERE stem_norm = ?').get(norm);
    if (byStem) return String(byStem.id);
    return null;
  }

  private hydrateSummaries(rows: Array<Record<string, unknown>>): NoteSummary[] {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => String(r.id));
    const placeholders = ids.map(() => '?').join(',');

    const tagRows = this.db
      .prepare(`SELECT note_id, tag FROM tags WHERE note_id IN (${placeholders}) ORDER BY tag ASC`)
      .all(...ids);
    const tagMap = new Map<string, string[]>();
    for (const tr of tagRows) {
      const nid = String(tr.note_id);
      const arr = tagMap.get(nid) ?? [];
      arr.push(String(tr.tag));
      tagMap.set(nid, arr);
    }

    const outRows = this.db
      .prepare(`SELECT source_id, COUNT(DISTINCT COALESCE(target_id, target_norm)) AS cnt FROM links WHERE source_id IN (${placeholders}) GROUP BY source_id`)
      .all(...ids);
    const outMap = new Map<string, number>();
    for (const r of outRows) outMap.set(String(r.source_id), Number(r.cnt));

    const inRows = this.db
      .prepare(`SELECT target_id, COUNT(DISTINCT source_id) AS cnt FROM links WHERE target_id IN (${placeholders}) GROUP BY target_id`)
      .all(...ids);
    const inMap = new Map<string, number>();
    for (const r of inRows) inMap.set(String(r.target_id), Number(r.cnt));

    return rows.map((r) => {
      const id = String(r.id);
      return {
        id,
        path: String(r.path),
        title: String(r.title),
        folder: String(r.folder),
        type: String(r.type) as NoteType,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        pinned: Number(r.pinned) === 1,
        excerpt: String(r.excerpt),
        tags: tagMap.get(id) ?? [],
        url: r.url ? String(r.url) : undefined,
        linkPreview: r.link_preview_json
          ? (JSON.parse(String(r.link_preview_json)) as LinkPreview)
          : undefined,
        attachmentsCount: Number(r.attachments_count ?? 0),
        source: r.source_json
          ? (JSON.parse(String(r.source_json)) as NoteSource)
          : undefined,
        wordCount: Number(r.word_count ?? 0),
        sizeBytes: Number(r.size_bytes ?? 0),
        outgoingCount: outMap.get(id) ?? 0,
        incomingCount: inMap.get(id) ?? 0,
        searchSnippet: r.search_snippet ? String(r.search_snippet) : undefined,
        rank: r.rank !== undefined && r.rank !== null ? Number(r.rank) : undefined,
      };
    });
  }

  private buildFtsQuery(raw: string): string | null {
    const tokens = raw
      .trim()
      .replace(/["'`*():^~[\]{}]/g, ' ')
      .split(/\s+/)
      .map((t) => t.replace(/^#+/, '').trim())
      .filter((t) => t.length > 0);
    if (tokens.length === 0) return null;
    // Quote every token safely and append prefix wildcard so Russian inflections match
    return tokens.map((t) => `"${t.replace(/"/g, '')}"*`).join(' AND ');
  }

  public queryNotes(opts: NoteQueryOptions = {}): NoteSummary[] {
    const where: string[] = [];
    const params: unknown[] = [];
    let joinFts = false;
    let selectExtra = '';

    const rawQ = (opts.q ?? '').trim();
    const ftsExpr = rawQ ? this.buildFtsQuery(rawQ) : null;

    if (ftsExpr) {
      joinFts = true;
      selectExtra = `, snippet(notes_fts, 2, '<mark>', '</mark>', '…', 14) AS search_snippet, bm25(notes_fts, 0.0, 6.0, 1.0, 3.0, 1.5) AS rank`;
      where.push('notes_fts MATCH ?');
      params.push(ftsExpr);
    }

    if (opts.folder !== undefined && opts.folder !== '__all__') {
      if (opts.exactFolder) {
        where.push('n.folder = ?');
        params.push(opts.folder);
      } else if (opts.folder === '') {
        where.push("n.folder = ''");
      } else {
        where.push('(n.folder = ? OR n.folder LIKE ?)');
        params.push(opts.folder, `${opts.folder}/%`);
      }
    }

    if (opts.tag) {
      where.push('EXISTS (SELECT 1 FROM tags t WHERE t.note_id = n.id AND t.tag = ?)');
      params.push(opts.tag.toLowerCase());
    }

    if (opts.type && opts.type !== 'all') {
      where.push('n.type = ?');
      params.push(opts.type);
    }

    if (opts.pinnedOnly) {
      where.push('n.pinned = 1');
    }

    if (opts.dateFrom) {
      where.push('n.created_at >= ?');
      params.push(opts.dateFrom);
    }

    if (opts.dateTo) {
      where.push('n.created_at <= ?');
      params.push(opts.dateTo);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    let orderSql = 'ORDER BY n.pinned DESC, n.updated_at DESC';
    if (joinFts) {
      orderSql = 'ORDER BY rank ASC, n.pinned DESC, n.updated_at DESC';
    } else if (opts.sort === 'updated_asc') {
      orderSql = 'ORDER BY n.pinned DESC, n.updated_at ASC';
    } else if (opts.sort === 'created_desc') {
      orderSql = 'ORDER BY n.pinned DESC, n.created_at DESC';
    } else if (opts.sort === 'created_asc') {
      orderSql = 'ORDER BY n.pinned DESC, n.created_at ASC';
    } else if (opts.sort === 'title_asc') {
      orderSql = 'ORDER BY n.pinned DESC, n.title_norm ASC';
    }

    const limit = Math.min(Math.max(opts.limit ?? 500, 1), 5000);
    const offset = Math.max(opts.offset ?? 0, 0);

    const fromSql = joinFts
      ? 'FROM notes_fts JOIN notes n ON n.id = notes_fts.note_id'
      : 'FROM notes n';

    try {
      const rows = this.db
        .prepare(`SELECT n.*${selectExtra} ${fromSql} ${whereSql} ${orderSql} LIMIT ? OFFSET ?`)
        .all(...params, limit, offset);
      return this.hydrateSummaries(rows);
    } catch {
      // Fallback to substring LIKE search if FTS query syntax had unusual chars
      if (!rawQ) return [];
      const like = `%${rawQ.toLowerCase()}%`;
      const fallbackRows = this.db
        .prepare(
          'SELECT n.* FROM notes n WHERE lower(n.title) LIKE ? OR lower(n.body_text) LIKE ? ORDER BY n.pinned DESC, n.updated_at DESC LIMIT ?'
        )
        .all(like, like, limit);
      return this.hydrateSummaries(fallbackRows);
    }
  }

  public getAllNoteTitles(): Array<{ id: string; title: string; folder: string; type: NoteType }> {
    const rows = this.db
      .prepare('SELECT id, title, folder, type FROM notes ORDER BY updated_at DESC')
      .all();
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      folder: String(r.folder),
      type: String(r.type) as NoteType,
    }));
  }

  public getNoteConnections(noteId: string): {
    outgoingLinks: LinkedNoteRef[];
    backlinks: LinkedNoteRef[];
    sharedTagNeighbors: SharedTagNeighbor[];
  } {
    const outRows = this.db
      .prepare(`
        SELECT l.target_title, l.target_id, l.kind, l.label, l.context,
               n.title AS resolved_title, n.path AS resolved_path,
               n.folder AS resolved_folder, n.type AS resolved_type
        FROM links l
        LEFT JOIN notes n ON n.id = l.target_id
        WHERE l.source_id = ?
        ORDER BY l.kind ASC, COALESCE(n.title, l.target_title) ASC
      `)
      .all(noteId);

    const outgoingLinks: LinkedNoteRef[] = outRows.map((r) => ({
      noteId: r.target_id ? String(r.target_id) : null,
      title: r.resolved_title ? String(r.resolved_title) : String(r.target_title),
      path: r.resolved_path ? String(r.resolved_path) : undefined,
      folder: r.resolved_folder !== null && r.resolved_folder !== undefined ? String(r.resolved_folder) : undefined,
      type: r.resolved_type ? (String(r.resolved_type) as NoteType) : undefined,
      kind: String(r.kind) as 'wiki' | 'manual' | 'reply',
      label: r.label ? String(r.label) : undefined,
      context: r.context ? String(r.context) : undefined,
    }));

    const backRows = this.db
      .prepare(`
        SELECT l.source_id, l.kind, l.label, l.context,
               n.title, n.path, n.folder, n.type
        FROM links l
        JOIN notes n ON n.id = l.source_id
        WHERE l.target_id = ?
        ORDER BY n.updated_at DESC
      `)
      .all(noteId);

    const backlinks: LinkedNoteRef[] = backRows.map((r) => ({
      noteId: String(r.source_id),
      title: String(r.title),
      path: String(r.path),
      folder: String(r.folder),
      type: String(r.type) as NoteType,
      kind: String(r.kind) as 'wiki' | 'manual' | 'reply',
      label: r.label ? String(r.label) : undefined,
      context: r.context ? String(r.context) : undefined,
    }));

    const sharedRows = this.db
      .prepare(`
        SELECT t2.note_id, n.title, n.folder, n.type,
               GROUP_CONCAT(t2.tag, ',') AS shared_tags,
               COUNT(*) AS cnt
        FROM tags t1
        JOIN tags t2 ON t1.tag = t2.tag AND t2.note_id != t1.note_id
        JOIN notes n ON n.id = t2.note_id
        WHERE t1.note_id = ?
        GROUP BY t2.note_id
        ORDER BY cnt DESC, n.updated_at DESC
        LIMIT 12
      `)
      .all(noteId);

    const sharedTagNeighbors: SharedTagNeighbor[] = sharedRows.map((r) => ({
      noteId: String(r.note_id),
      title: String(r.title),
      folder: String(r.folder),
      type: String(r.type) as NoteType,
      sharedTags: String(r.shared_tags).split(',').sort(),
      count: Number(r.cnt),
    }));

    return { outgoingLinks, backlinks, sharedTagNeighbors };
  }

  public getFolderTree(diskFolders: string[]): FolderNode[] {
    const countRows = this.db
      .prepare('SELECT folder, COUNT(*) AS cnt FROM notes GROUP BY folder')
      .all();
    const directMap = new Map<string, number>();
    const allFolderPaths = new Set<string>();

    for (const f of diskFolders) {
      if (f) allFolderPaths.add(f);
    }
    for (const r of countRows) {
      const f = String(r.folder);
      directMap.set(f, Number(r.cnt));
      if (f) {
        const parts = f.split('/');
        for (let i = 1; i <= parts.length; i++) {
          allFolderPaths.add(parts.slice(0, i).join('/'));
        }
      }
    }

    const nodeMap = new Map<string, FolderNode>();
    const sortedPaths = Array.from(allFolderPaths).sort((a, b) => a.localeCompare(b, 'ru'));

    for (const fp of sortedPaths) {
      const parts = fp.split('/');
      nodeMap.set(fp, {
        name: parts[parts.length - 1],
        path: fp,
        directCount: directMap.get(fp) ?? 0,
        count: directMap.get(fp) ?? 0,
        children: [],
      });
    }

    const roots: FolderNode[] = [];
    for (const fp of sortedPaths) {
      const node = nodeMap.get(fp)!;
      const lastSlash = fp.lastIndexOf('/');
      if (lastSlash === -1) {
        roots.push(node);
      } else {
        const parentPath = fp.slice(0, lastSlash);
        const parent = nodeMap.get(parentPath);
        if (parent) parent.children.push(node);
        else roots.push(node);
      }
    }

    const rollUp = (node: FolderNode): number => {
      let total = node.directCount;
      for (const child of node.children) {
        total += rollUp(child);
      }
      node.count = total;
      return total;
    };
    for (const r of roots) rollUp(r);

    return roots;
  }

  public getTags(): TagStat[] {
    const rows = this.db
      .prepare('SELECT tag, COUNT(*) AS cnt FROM tags GROUP BY tag ORDER BY cnt DESC, tag ASC')
      .all();
    return rows.map((r) => ({
      tag: String(r.tag),
      count: Number(r.cnt),
    }));
  }

  public getStats(): {
    notesCount: number;
    tagsCount: number;
    linksCount: number;
    vaultFoldersCount: number;
    totalWordCount: number;
    rootNotesCount: number;
  } {
    const n = this.db.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(word_count), 0) AS w FROM notes').get();
    const t = this.db.prepare('SELECT COUNT(DISTINCT tag) AS c FROM tags').get();
    const l = this.db.prepare('SELECT COUNT(*) AS c FROM links WHERE target_id IS NOT NULL').get();
    const f = this.db.prepare("SELECT COUNT(DISTINCT folder) AS c FROM notes WHERE folder != ''").get();
    const r = this.db.prepare("SELECT COUNT(*) AS c FROM notes WHERE folder = ''").get();
    return {
      notesCount: Number(n?.c ?? 0),
      totalWordCount: Number(n?.w ?? 0),
      tagsCount: Number(t?.c ?? 0),
      linksCount: Number(l?.c ?? 0),
      vaultFoldersCount: Number(f?.c ?? 0),
      rootNotesCount: Number(r?.c ?? 0),
    };
  }

  public getGraph(opts: GraphFilterOptions = {}): GraphPayload {
    const includeWiki = opts.includeWiki ?? true;
    const includeManual = opts.includeManual ?? true;
    const includeReply = opts.includeReply ?? true;
    const includeTagEdges = opts.includeTagEdges ?? true;
    const minSharedTags = Math.max(1, opts.minSharedTags ?? 2);
    const maxTagEdgesPerNode = Math.max(1, Math.min(12, opts.maxTagEdgesPerNode ?? 3));
    const includeOrphans = opts.includeOrphans ?? true;
    const includeUnresolved = opts.includeUnresolved ?? false;

    const totalRow = this.db.prepare('SELECT COUNT(*) AS c FROM notes').get();
    const totalNotes = Number(totalRow?.c ?? 0);

    const where: string[] = [];
    const params: unknown[] = [];

    if (opts.folder && opts.folder !== '__all__') {
      where.push('(n.folder = ? OR n.folder LIKE ?)');
      params.push(opts.folder, `${opts.folder}/%`);
    }
    if (opts.type && opts.type !== 'all') {
      where.push('n.type = ?');
      params.push(opts.type);
    }
    if (opts.dateFrom) {
      where.push('n.created_at >= ?');
      params.push(opts.dateFrom);
    }
    if (opts.dateTo) {
      where.push('n.created_at <= ?');
      params.push(opts.dateTo);
    }
    if (opts.tags && opts.tags.length > 0) {
      const cleanTags = opts.tags.map((t) => t.toLowerCase()).filter(Boolean);
      if (cleanTags.length > 0) {
        const ph = cleanTags.map(() => '?').join(',');
        where.push(`EXISTS (SELECT 1 FROM tags t WHERE t.note_id = n.id AND t.tag IN (${ph}))`);
        params.push(...cleanTags);
      }
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const noteRows = this.db
      .prepare(`SELECT id, title, folder, type, excerpt, created_at, updated_at, pinned, word_count, url FROM notes n ${whereSql}`)
      .all(...params);

    const nodeMap = new Map<string, GraphNode>();
    const folderSet = new Set<string>();

    for (const r of noteRows) {
      const id = String(r.id);
      const folder = String(r.folder);
      const topFolder = folder ? folder.split('/')[0] : 'Корень';
      folderSet.add(topFolder);
      nodeMap.set(id, {
        id,
        title: String(r.title),
        folder,
        topFolder,
        type: String(r.type) as NoteType,
        tags: [],
        excerpt: String(r.excerpt),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        pinned: Number(r.pinned) === 1,
        degree: 0,
        wikiDegree: 0,
        wordCount: Number(r.word_count ?? 0),
        url: r.url ? String(r.url) : undefined,
      });
    }

    if (nodeMap.size > 0) {
      const tagRows = this.db.prepare('SELECT note_id, tag FROM tags ORDER BY tag ASC').all();
      for (const tr of tagRows) {
        const node = nodeMap.get(String(tr.note_id));
        if (node) node.tags.push(String(tr.tag));
      }
    }

    const edges: GraphEdge[] = [];
    const seenDirect = new Set<string>();
    const directPairSet = new Set<string>();

    const allowedKinds: string[] = [];
    if (includeWiki) allowedKinds.push('wiki');
    if (includeManual) allowedKinds.push('manual');
    if (includeReply) allowedKinds.push('reply');

    if (allowedKinds.length > 0 && nodeMap.size > 0) {
      const kindPh = allowedKinds.map(() => '?').join(',');
      const linkRows = this.db
        .prepare(`SELECT source_id, target_id, target_title, target_norm, kind, label FROM links WHERE kind IN (${kindPh})`)
        .all(...allowedKinds);

      for (const lr of linkRows) {
        const src = String(lr.source_id);
        if (!nodeMap.has(src)) continue;
        const kind = String(lr.kind) as 'wiki' | 'manual' | 'reply';

        let tgt: string | null = lr.target_id ? String(lr.target_id) : null;
        if (tgt && !nodeMap.has(tgt)) continue;

        if (!tgt) {
          if (!includeUnresolved || kind !== 'wiki') continue;
          const virtualId = `unresolved:${String(lr.target_norm)}`;
          if (!nodeMap.has(virtualId)) {
            nodeMap.set(virtualId, {
              id: virtualId,
              title: String(lr.target_title),
              folder: '',
              topFolder: 'Несозданные',
              type: 'note',
              tags: [],
              excerpt: 'Неразрешённая [[ссылка]] — нажмите, чтобы создать заметку.',
              createdAt: '',
              updatedAt: '',
              pinned: false,
              degree: 0,
              wikiDegree: 0,
              wordCount: 0,
              unresolved: true,
            });
          }
          tgt = virtualId;
        }

        if (src === tgt) continue;
        const key = `${src}->${tgt}:${kind}`;
        if (seenDirect.has(key)) continue;
        seenDirect.add(key);

        const pairKey = src < tgt ? `${src}::${tgt}` : `${tgt}::${src}`;
        directPairSet.add(pairKey);

        edges.push({
          id: key,
          source: src,
          target: tgt,
          kind,
          weight: kind === 'manual' ? 1.4 : kind === 'reply' ? 1.2 : 1.0,
          label: lr.label ? String(lr.label) : undefined,
        });
      }
    }

    // Anti-hairball shared-tag edge generation: skip pairs already directly linked, cap per node
    if (includeTagEdges && nodeMap.size > 1) {
      const tagPairRows = this.db
        .prepare(`
          SELECT t1.note_id AS a, t2.note_id AS b,
                 COUNT(*) AS cnt,
                 GROUP_CONCAT(t1.tag, ',') AS shared
          FROM tags t1
          JOIN tags t2 ON t1.tag = t2.tag AND t1.note_id < t2.note_id
          GROUP BY t1.note_id, t2.note_id
          HAVING cnt >= ?
          ORDER BY cnt DESC
          LIMIT 6000
        `)
        .all(minSharedTags);

      const perNodeTagCount = new Map<string, number>();
      for (const r of tagPairRows) {
        const a = String(r.a);
        const b = String(r.b);
        if (!nodeMap.has(a) || !nodeMap.has(b)) continue;
        const pairKey = `${a}::${b}`;
        if (directPairSet.has(pairKey)) continue;

        const ca = perNodeTagCount.get(a) ?? 0;
        const cb = perNodeTagCount.get(b) ?? 0;
        if (ca >= maxTagEdgesPerNode || cb >= maxTagEdgesPerNode) continue;

        perNodeTagCount.set(a, ca + 1);
        perNodeTagCount.set(b, cb + 1);

        const sharedTags = String(r.shared).split(',').sort();
        edges.push({
          id: `tag:${a}::${b}`,
          source: a,
          target: b,
          kind: 'tag',
          weight: Math.min(1, sharedTags.length * 0.25),
          sharedTags,
        });
      }
    }

    // Optional BFS neighborhood slicing around centerId (used for Local Graph & Focus mode)
    let finalNodes = Array.from(nodeMap.values());
    let finalEdges = edges;

    if (opts.centerId && nodeMap.has(opts.centerId)) {
      const maxDepth = Math.max(1, Math.min(3, opts.depth ?? 1));
      const adj = new Map<string, string[]>();
      for (const e of edges) {
        const la = adj.get(e.source) ?? [];
        la.push(e.target);
        adj.set(e.source, la);
        const lb = adj.get(e.target) ?? [];
        lb.push(e.source);
        adj.set(e.target, lb);
      }

      const visited = new Set<string>([opts.centerId]);
      const queue: Array<{ id: string; d: number }> = [{ id: opts.centerId, d: 0 }];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        if (cur.d >= maxDepth) continue;
        for (const next of adj.get(cur.id) ?? []) {
          if (!visited.has(next)) {
            visited.add(next);
            queue.push({ id: next, d: cur.d + 1 });
          }
        }
      }

      finalNodes = finalNodes.filter((n) => visited.has(n.id));
      finalEdges = finalEdges.filter((e) => visited.has(e.source) && visited.has(e.target));
    }

    // Compute degrees on visible graph
    const degreeMap = new Map<string, number>();
    const wikiDegreeMap = new Map<string, number>();
    for (const e of finalEdges) {
      degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
      degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
      if (e.kind !== 'tag') {
        wikiDegreeMap.set(e.source, (wikiDegreeMap.get(e.source) ?? 0) + 1);
        wikiDegreeMap.set(e.target, (wikiDegreeMap.get(e.target) ?? 0) + 1);
      }
    }

    for (const n of finalNodes) {
      n.degree = degreeMap.get(n.id) ?? 0;
      n.wikiDegree = wikiDegreeMap.get(n.id) ?? 0;
    }

    if (!includeOrphans && !opts.centerId) {
      finalNodes = finalNodes.filter((n) => n.degree > 0);
    }

    let wikiEdges = 0;
    let manualEdges = 0;
    let replyEdges = 0;
    let tagEdges = 0;
    for (const e of finalEdges) {
      if (e.kind === 'wiki') wikiEdges++;
      else if (e.kind === 'manual') manualEdges++;
      else if (e.kind === 'reply') replyEdges++;
      else if (e.kind === 'tag') tagEdges++;
    }

    return {
      nodes: finalNodes,
      edges: finalEdges,
      folders: Array.from(folderSet).sort((a, b) => a.localeCompare(b, 'ru')),
      stats: {
        totalNotes,
        visibleNodes: finalNodes.length,
        visibleEdges: finalEdges.length,
        wikiEdges,
        manualEdges,
        replyEdges,
        tagEdges,
      },
    };
  }
}
