import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type Request, type Response } from 'express';
import multer from 'multer';
import { VaultEngine } from './vault/engine.ts';
import {
  createDiskMediaSource,
  createMemoryMediaSource,
  type TelegramMediaSource,
} from './vault/telegram.ts';
import type {
  GraphFilterOptions,
  NoteType,
  TelegramImportOptions,
  VaultSettings,
} from './vault/types.ts';

const uploadSingle = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

const uploadTelegram = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 60 * 1024 * 1024, files: 500 },
});

function parseBool(v: unknown, fallback: boolean): boolean {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'boolean') return v;
  const s = String(v).toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  return fallback;
}

function parseTelegramOptions(raw: unknown): TelegramImportOptions {
  let obj: Record<string, unknown> = {};
  if (typeof raw === 'string' && raw.trim()) {
    try {
      obj = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      obj = {};
    }
  } else if (raw && typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  }

  return {
    targetFolder:
      typeof obj.targetFolder === 'string' && obj.targetFolder.trim()
        ? obj.targetFolder.trim()
        : 'Telegram/Импорт',
    groupByMonth: parseBool(obj.groupByMonth, false),
    skipServiceMessages: parseBool(obj.skipServiceMessages, true),
    skipDuplicates: parseBool(obj.skipDuplicates, true),
    mergeWithinMinutes: Math.max(0, Math.min(180, Number(obj.mergeWithinMinutes ?? 0) || 0)),
    createReplyLinks: parseBool(obj.createReplyLinks, true),
    autoTagType: parseBool(obj.autoTagType, true),
    extraTags: Array.isArray(obj.extraTags)
      ? obj.extraTags.map((t) => String(t).trim()).filter(Boolean)
      : [],
    copyMedia: parseBool(obj.copyMedia, true),
    chatIndex: Math.max(0, Number(obj.chatIndex ?? 0) || 0),
  };
}

function extractUploadedTelegramPayload(req: Request): {
  rawJson: unknown;
  mediaSource: TelegramMediaSource;
} {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  let relPaths: string[] = [];
  if (typeof req.body?.relativePaths === 'string') {
    try {
      const parsed = JSON.parse(req.body.relativePaths);
      if (Array.isArray(parsed)) relPaths = parsed.map(String);
    } catch {
      // ignore
    }
  }

  // Case 1: Demo sample requested
  if (parseBool(req.body?.useSample, false)) {
    const sampleDir = path.resolve(process.cwd(), 'samples');
    const sampleJsonPath = path.join(sampleDir, 'telegram-export-sample.json');
    if (!fs.existsSync(sampleJsonPath)) {
      throw new Error('Демо-файл samples/telegram-export-sample.json не найден');
    }
    const rawJson = JSON.parse(fs.readFileSync(sampleJsonPath, 'utf-8'));
    return { rawJson, mediaSource: createDiskMediaSource(sampleDir) };
  }

  // Case 2: Raw JSON passed as text in body
  if (typeof req.body?.jsonText === 'string' && req.body.jsonText.trim() && files.length === 0) {
    return {
      rawJson: JSON.parse(req.body.jsonText),
      mediaSource: createMemoryMediaSource([]),
    };
  }

  // Case 3: Local directory path (desktop / power user)
  if (typeof req.body?.localPath === 'string' && req.body.localPath.trim() && files.length === 0) {
    const lp = path.resolve(req.body.localPath.trim());
    const stat = fs.existsSync(lp) ? fs.statSync(lp) : null;
    if (!stat) throw new Error('Указанный путь не найден на диске');
    const jsonPath = stat.isDirectory() ? path.join(lp, 'result.json') : lp;
    const baseDir = stat.isDirectory() ? lp : path.dirname(lp);
    if (!fs.existsSync(jsonPath)) {
      throw new Error('В указанной папке не найден файл result.json');
    }
    return {
      rawJson: JSON.parse(fs.readFileSync(jsonPath, 'utf-8')),
      mediaSource: createDiskMediaSource(baseDir),
    };
  }

  // Case 4: Multipart files (result.json + optional media files)
  if (files.length === 0) {
    throw new Error('Загрузите result.json или папку экспорта Telegram');
  }

  let jsonFile: Express.Multer.File | undefined;
  const mediaEntries: Array<{ relPath: string; buffer: Buffer }> = [];

  files.forEach((f, idx) => {
    const rel = relPaths[idx] || f.originalname;
    const base = path.basename(rel).toLowerCase();
    if (!jsonFile && (base === 'result.json' || base.endsWith('.json'))) {
      jsonFile = f;
    } else if (base.endsWith('.json') && base === 'result.json') {
      jsonFile = f;
    } else {
      mediaEntries.push({ relPath: rel, buffer: f.buffer });
    }
  });

  if (!jsonFile) {
    throw new Error('Среди загруженных файлов не найден JSON-файл (result.json)');
  }

  const rawJson = JSON.parse(jsonFile.buffer.toString('utf-8'));
  return { rawJson, mediaSource: createMemoryMediaSource(mediaEntries) };
}

export function createApp(
  engine: VaultEngine,
  options?: { staticDistDir?: string }
): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '12mb' }));

  // Serve local vault attachments safely
  app.use(
    '/attachments',
    express.static(engine.attachmentsDir, {
      dotfiles: 'deny',
      index: false,
      maxAge: '1h',
    })
  );

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, app: 'Контур', sqlite: engine.db.sqliteVersion });
  });

  // --- Vault status, scan, rebuild, settings ---

  app.get('/api/vault/status', (_req: Request, res: Response) => {
    res.json(engine.getStatus());
  });

  app.post('/api/vault/scan', (_req: Request, res: Response) => {
    try {
      const report = engine.scanIncremental();
      res.json({ ok: true, report, status: engine.getStatus() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/vault/reindex', (_req: Request, res: Response) => {
    try {
      const report = engine.rebuildIndex();
      res.json({ ok: true, report, status: engine.getStatus() });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/vault/settings', (req: Request, res: Response) => {
    try {
      const updated = engine.updateSettings(req.body as Partial<VaultSettings>);
      res.json({ ok: true, settings: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- Notes CRUD & Search ---

  app.get('/api/notes', (req: Request, res: Response) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const folder = typeof req.query.folder === 'string' ? req.query.folder : undefined;
      const exactFolder = parseBool(req.query.exactFolder, false);
      const tag = typeof req.query.tag === 'string' && req.query.tag ? req.query.tag : undefined;
      const type =
        typeof req.query.type === 'string' && req.query.type
          ? (req.query.type as NoteType | 'all')
          : 'all';
      const pinnedOnly = parseBool(req.query.pinned, false);
      const dateFrom = typeof req.query.dateFrom === 'string' && req.query.dateFrom ? req.query.dateFrom : undefined;
      const dateTo = typeof req.query.dateTo === 'string' && req.query.dateTo ? req.query.dateTo : undefined;
      const sort =
        typeof req.query.sort === 'string'
          ? (req.query.sort as
              | 'updated_desc'
              | 'updated_asc'
              | 'created_desc'
              | 'created_asc'
              | 'title_asc')
          : 'updated_desc';
      const limit = req.query.limit ? Number(req.query.limit) : 500;
      const offset = req.query.offset ? Number(req.query.offset) : 0;

      const items = engine.listNotes({
        q,
        folder,
        exactFolder,
        tag,
        type,
        pinnedOnly,
        dateFrom,
        dateTo,
        sort,
        limit,
        offset,
      });
      res.json({ items, total: items.length });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/notes/titles', (_req: Request, res: Response) => {
    res.json({ items: engine.getAllNoteTitles() });
  });

  app.post('/api/notes/resolve', (req: Request, res: Response) => {
    try {
      const title = String(req.body?.title ?? '').trim();
      if (!title) {
        res.status(400).json({ error: 'Укажите название заметки' });
        return;
      }
      const folder = typeof req.body?.folder === 'string' ? req.body.folder : '';
      const result = engine.resolveOrCreateNoteByTitle(title, folder);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/notes/:id', (req: Request, res: Response) => {
    const note = engine.getNote(String(req.params.id));
    if (!note) {
      res.status(404).json({ error: 'Заметка не найдена' });
      return;
    }
    res.json(note);
  });

  app.get('/api/notes/:id/export', (req: Request, res: Response) => {
    const note = engine.getNote(String(req.params.id));
    if (!note) {
      res.status(404).json({ error: 'Заметка не найдена' });
      return;
    }
    const filename = path.basename(note.path);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
    );
    res.send(note.rawMarkdown);
  });

  app.post('/api/notes', (req: Request, res: Response) => {
    try {
      const note = engine.createNote(req.body ?? {});
      res.status(201).json(note);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/notes/:id', (req: Request, res: Response) => {
    try {
      const note = engine.updateNote(String(req.params.id), req.body ?? {});
      res.json(note);
    } catch (err) {
      const msg = (err as Error).message;
      res.status(msg.includes('не найдена') ? 404 : 400).json({ error: msg });
    }
  });

  app.delete('/api/notes/:id', (req: Request, res: Response) => {
    try {
      engine.deleteNote(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      const msg = (err as Error).message;
      res.status(msg.includes('не найдена') ? 404 : 400).json({ error: msg });
    }
  });

  // --- Manual links between notes ---

  app.post('/api/notes/:id/links', (req: Request, res: Response) => {
    try {
      const target = String(req.body?.target ?? '').trim();
      const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
      const note = engine.addManualLink(String(req.params.id), target, label);
      res.json(note);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/notes/:id/links', (req: Request, res: Response) => {
    try {
      const target = String(req.query.target ?? req.body?.target ?? '').trim();
      const note = engine.removeManualLink(String(req.params.id), target);
      res.json(note);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- Note Version History ---

  app.get('/api/notes/:id/revisions', (req: Request, res: Response) => {
    try {
      res.json({ items: engine.listRevisions(String(req.params.id)) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/notes/:id/revisions/:revId', (req: Request, res: Response) => {
    try {
      const content = engine.getRevisionContent(String(req.params.id), String(req.params.revId));
      res.json({ id: req.params.revId, content });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.post('/api/notes/:id/revisions/:revId/restore', (req: Request, res: Response) => {
    try {
      const note = engine.restoreRevision(String(req.params.id), String(req.params.revId));
      res.json(note);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- Folders ---

  app.get('/api/folders', (_req: Request, res: Response) => {
    const tree = engine.getFolderTree();
    const flat = engine.listDiskFolders();
    const stats = engine.db.getStats();
    res.json({ tree, flat, totalNotes: stats.notesCount, rootNotesCount: stats.rootNotesCount });
  });

  app.post('/api/folders', (req: Request, res: Response) => {
    try {
      const created = engine.createFolder(String(req.body?.path ?? ''));
      res.status(201).json({ ok: true, path: created, tree: engine.getFolderTree(), flat: engine.listDiskFolders() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/folders', (req: Request, res: Response) => {
    try {
      const result = engine.renameFolder(
        String(req.body?.oldPath ?? ''),
        String(req.body?.newPath ?? '')
      );
      res.json({ ok: true, ...result, tree: engine.getFolderTree(), flat: engine.listDiskFolders() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/folders', (req: Request, res: Response) => {
    try {
      const folderPath = String(req.query.path ?? req.body?.path ?? '');
      const moveNotesToRoot = parseBool(req.query.moveNotesToRoot ?? req.body?.moveNotesToRoot, true);
      engine.deleteFolder(folderPath, moveNotesToRoot);
      res.json({ ok: true, tree: engine.getFolderTree(), flat: engine.listDiskFolders() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- Tags ---

  app.get('/api/tags', (_req: Request, res: Response) => {
    res.json({ items: engine.getTags() });
  });

  // --- Graph ---

  app.get('/api/graph', (req: Request, res: Response) => {
    try {
      const tagsRaw = typeof req.query.tags === 'string' ? req.query.tags : '';
      const tags = tagsRaw
        ? tagsRaw
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
        : undefined;

      const opts: GraphFilterOptions = {
        folder: typeof req.query.folder === 'string' && req.query.folder ? req.query.folder : undefined,
        tags,
        type:
          typeof req.query.type === 'string' && req.query.type
            ? (req.query.type as NoteType | 'all')
            : 'all',
        dateFrom: typeof req.query.dateFrom === 'string' && req.query.dateFrom ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === 'string' && req.query.dateTo ? req.query.dateTo : undefined,
        includeWiki: parseBool(req.query.includeWiki, true),
        includeManual: parseBool(req.query.includeManual, true),
        includeReply: parseBool(req.query.includeReply, true),
        includeTagEdges: parseBool(req.query.includeTagEdges, true),
        minSharedTags: req.query.minSharedTags ? Number(req.query.minSharedTags) : 2,
        maxTagEdgesPerNode: req.query.maxTagEdgesPerNode ? Number(req.query.maxTagEdgesPerNode) : 3,
        includeOrphans: parseBool(req.query.includeOrphans, true),
        includeUnresolved: parseBool(req.query.includeUnresolved, false),
        centerId: typeof req.query.centerId === 'string' && req.query.centerId ? req.query.centerId : undefined,
        depth: req.query.depth ? Number(req.query.depth) : 1,
      };

      res.json(engine.getGraph(opts));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // --- Attachments ---

  app.post('/api/attachments', uploadSingle.single('file'), (req: Request, res: Response) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Файл не передан' });
        return;
      }
      const ref = engine.saveAttachment({
        originalname: req.file.originalname,
        mimetype: req.file.mimetype,
        buffer: req.file.buffer,
      });
      res.status(201).json(ref);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- Link Preview ---

  app.post('/api/link-preview', async (req: Request, res: Response) => {
    try {
      const url = String(req.body?.url ?? '').trim();
      if (!url) {
        res.status(400).json({ error: 'Укажите URL' });
        return;
      }
      const preview = await engine.extractLinkPreview(url);
      res.json(preview);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- Backups (ZIP) ---

  app.get('/api/backups', (_req: Request, res: Response) => {
    res.json({ items: engine.listBackups(), backupsDir: engine.backups.backupsDir });
  });

  app.post('/api/backups', async (_req: Request, res: Response) => {
    try {
      const created = await engine.createBackupNow('manual');
      res.status(201).json(created);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/backups/:filename/download', (req: Request, res: Response) => {
    try {
      const filePath = engine.backups.getBackupPath(String(req.params.filename));
      res.download(filePath, path.basename(filePath));
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.get('/api/backups/:filename/contents', (req: Request, res: Response) => {
    try {
      const files = engine.backups.inspectBackup(String(req.params.filename));
      res.json({ filename: req.params.filename, files });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.post('/api/backups/:filename/restore', async (req: Request, res: Response) => {
    try {
      const result = await engine.restoreBackup(String(req.params.filename));
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/backups/:filename', (req: Request, res: Response) => {
    try {
      engine.backups.deleteBackup(String(req.params.filename));
      res.json({ ok: true });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  // --- Telegram Import Wizard ---

  app.post(
    '/api/import/telegram/preview',
    uploadTelegram.array('files', 500),
    (req: Request, res: Response) => {
      try {
        const { rawJson, mediaSource } = extractUploadedTelegramPayload(req);
        const opts = parseTelegramOptions(req.body?.options);
        const preview = engine.previewTelegramImport(rawJson, opts, mediaSource);
        res.json(preview);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/api/import/telegram/execute',
    uploadTelegram.array('files', 500),
    (req: Request, res: Response) => {
      try {
        const { rawJson, mediaSource } = extractUploadedTelegramPayload(req);
        const opts = parseTelegramOptions(req.body?.options);
        const report = engine.executeTelegramImport(rawJson, opts, mediaSource);
        res.status(201).json(report);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  // Serve production SPA build if present
  const distDir = options?.staticDistDir;
  if (distDir && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/attachments/')) {
        res.status(404).json({ error: 'Не найдено' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}
