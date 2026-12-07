import fs from 'node:fs';
import path from 'node:path';
import {
  generateNoteId,
  normalizeTag,
  safeDomain,
  sanitizeFolderPath,
  serializeMarkdownDocument,
  slugifyFilename,
} from './markdown.ts';
import type {
  AttachmentRef,
  NoteFrontmatter,
  NoteType,
  TelegramImportOptions,
  TelegramPreviewResult,
  TelegramSampleNote,
} from './types.ts';

export interface TelegramTextEntity {
  type: string;
  text: string;
  href?: string;
  language?: string;
}

export interface TelegramMessage {
  id: number;
  type: string; // 'message' | 'service'
  date?: string;
  date_unixtime?: string | number;
  edited?: string;
  from?: string;
  from_id?: string;
  forwarded_from?: string;
  reply_to_message_id?: number;
  photo?: string;
  file?: string;
  file_name?: string;
  file_size?: number;
  mime_type?: string;
  media_type?: string; // 'video_file' | 'voice_message' | 'video_message' | 'audio_file' | 'sticker' | 'animation'
  thumbnail?: string;
  width?: number;
  height?: number;
  duration_seconds?: number;
  title?: string;
  performer?: string;
  text?: string | Array<string | TelegramTextEntity>;
  text_entities?: TelegramTextEntity[];
}

export interface TelegramChat {
  name?: string;
  type?: string;
  id?: number | string;
  messages: TelegramMessage[];
}

export interface TelegramMediaSource {
  /** Resolves a Telegram export relative path like "photos/photo_1.jpg" to a Buffer or absolute path */
  has(relPath: string): boolean;
  read(relPath: string): Buffer | null;
}

export function extractTelegramChats(rawJson: unknown): TelegramChat[] {
  if (!rawJson || typeof rawJson !== 'object') {
    throw new Error('JSON-файл не похож на экспорт Telegram');
  }
  const obj = rawJson as Record<string, unknown>;

  // Single chat export: { name, type, id, messages: [...] }
  if (Array.isArray(obj.messages)) {
    return [
      {
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Избранное',
        type: typeof obj.type === 'string' ? obj.type : 'saved_messages',
        id:
          typeof obj.id === 'number' || typeof obj.id === 'string'
            ? obj.id
            : undefined,
        messages: obj.messages as TelegramMessage[],
      },
    ];
  }

  // Full account export: { chats: { list: [ { name, messages: [...] } ] } }
  if (obj.chats && typeof obj.chats === 'object') {
    const list = (obj.chats as Record<string, unknown>).list;
    if (Array.isArray(list)) {
      return list
        .filter((c): c is TelegramChat => Boolean(c && typeof c === 'object' && Array.isArray((c as TelegramChat).messages)))
        .map((c, idx) => ({
          name: c.name?.trim() || (c.type === 'saved_messages' ? 'Избранное' : `Чат #${idx + 1}`),
          type: c.type || 'chat',
          id: c.id,
          messages: c.messages,
        }));
    }
  }

  throw new Error(
    'Не найден массив messages. Экспортируйте чат из Telegram Desktop в формате «Машиночитаемый JSON» (result.json).'
  );
}

function parseTelegramDate(msg: TelegramMessage): string {
  if (msg.date_unixtime !== undefined && msg.date_unixtime !== null) {
    const sec = Number(msg.date_unixtime);
    if (!Number.isNaN(sec) && sec > 0) {
      return new Date(sec * 1000).toISOString();
    }
  }
  if (msg.date) {
    const d = new Date(msg.date);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
}

function convertEntitiesToMarkdown(msg: TelegramMessage): {
  markdown: string;
  plain: string;
  hashtags: string[];
  urls: string[];
  hasBlockquote: boolean;
} {
  const hashtags = new Set<string>();
  const urls: string[] = [];
  let hasBlockquote = false;

  const formatPiece = (piece: string | TelegramTextEntity): { md: string; plain: string } => {
    if (typeof piece === 'string') {
      return { md: piece, plain: piece };
    }
    const text = piece.text ?? '';
    if (!text) return { md: '', plain: '' };

    switch (piece.type) {
      case 'bold': {
        const trimmed = text.trim();
        if (!trimmed) return { md: text, plain: text };
        return {
          md: text.replace(trimmed, `**${trimmed}**`),
          plain: text,
        };
      }
      case 'italic': {
        const trimmed = text.trim();
        if (!trimmed) return { md: text, plain: text };
        return {
          md: text.replace(trimmed, `*${trimmed}*`),
          plain: text,
        };
      }
      case 'strikethrough': {
        const trimmed = text.trim();
        if (!trimmed) return { md: text, plain: text };
        return {
          md: text.replace(trimmed, `~~${trimmed}~~`),
          plain: text,
        };
      }
      case 'underline':
        return { md: `<u>${text}</u>`, plain: text };
      case 'code':
        return { md: `\`${text.replace(/`/g, "'")}\``, plain: text };
      case 'pre': {
        const lang = (piece.language ?? '').trim();
        return {
          md: `\n\`\`\`${lang}\n${text.replace(/\n$/, '')}\n\`\`\`\n`,
          plain: text,
        };
      }
      case 'link': {
        const href = /^https?:\/\//i.test(text.trim())
          ? text.trim()
          : `https://${text.trim()}`;
        urls.push(href);
        return { md: `[${text}](${href})`, plain: text };
      }
      case 'text_link': {
        const href = piece.href?.trim();
        if (href && /^https?:\/\//i.test(href)) {
          urls.push(href);
          return { md: `[${text}](${href})`, plain: text };
        }
        return { md: text, plain: text };
      }
      case 'hashtag': {
        const clean = normalizeTag(text);
        if (clean) hashtags.add(clean);
        return { md: clean ? `#${clean}` : text, plain: text };
      }
      case 'blockquote':
      case 'expandable_blockquote': {
        hasBlockquote = true;
        const quoted = text
          .split('\n')
          .map((line) => `> ${line}`)
          .join('\n');
        return { md: `\n${quoted}\n`, plain: text };
      }
      case 'spoiler':
        return { md: `||${text}||`, plain: text };
      case 'email':
        return { md: `[${text}](mailto:${text.trim()})`, plain: text };
      default:
        return { md: text, plain: text };
    }
  };

  let pieces: Array<string | TelegramTextEntity> = [];
  if (Array.isArray(msg.text)) {
    pieces = msg.text;
  } else if (Array.isArray(msg.text_entities) && msg.text_entities.length > 0) {
    pieces = msg.text_entities;
  } else if (typeof msg.text === 'string') {
    pieces = [msg.text];
  }

  let md = '';
  let plain = '';
  for (const p of pieces) {
    const out = formatPiece(p);
    md += out.md;
    plain += out.plain;
  }

  // Also catch raw hashtags or URLs in plain text strings
  const rawTagRe = /(?:^|[\s(,;:])#([\p{L}][\p{L}\p{N}_/-]{0,48})/gu;
  let tm: RegExpExecArray | null;
  while ((tm = rawTagRe.exec(plain)) !== null) {
    const clean = normalizeTag(tm[1]);
    if (clean) hashtags.add(clean);
  }
  const rawUrlRe = /https?:\/\/[^\s<>()]+/gi;
  let um: RegExpExecArray | null;
  while ((um = rawUrlRe.exec(plain)) !== null) {
    const cleanUrl = um[0].replace(/[.,;:!?)]+$/, '');
    if (!urls.includes(cleanUrl)) urls.push(cleanUrl);
  }

  return {
    markdown: md.replace(/\n{3,}/g, '\n\n').trim(),
    plain: plain.trim(),
    hashtags: Array.from(hashtags),
    urls,
    hasBlockquote,
  };
}

function getMediaPaths(msg: TelegramMessage): Array<{ rel: string; kind: 'image' | 'video' | 'audio' | 'file'; name: string; mime: string }> {
  const out: Array<{ rel: string; kind: 'image' | 'video' | 'audio' | 'file'; name: string; mime: string }> = [];
  const skipNotIncluded = (p?: string): string | null => {
    if (!p || typeof p !== 'string') return null;
    if (p.startsWith('(File not included')) return null;
    return p.replace(/\\/g, '/').replace(/^\/+/, '');
  };

  const photo = skipNotIncluded(msg.photo);
  if (photo) {
    out.push({
      rel: photo,
      kind: 'image',
      name: path.basename(photo),
      mime: guessMimeFromExt(photo, 'image/jpeg'),
    });
  }

  const file = skipNotIncluded(msg.file);
  if (file && file !== photo) {
    const mime = msg.mime_type || guessMimeFromExt(file, 'application/octet-stream');
    let kind: 'image' | 'video' | 'audio' | 'file' = 'file';
    if (mime.startsWith('image/')) kind = 'image';
    else if (mime.startsWith('video/') || msg.media_type === 'video_file' || msg.media_type === 'video_message') kind = 'video';
    else if (mime.startsWith('audio/') || msg.media_type === 'voice_message' || msg.media_type === 'audio_file') kind = 'audio';
    out.push({
      rel: file,
      kind,
      name: msg.file_name || path.basename(file),
      mime,
    });
  }

  return out;
}

export function guessMimeFromExt(filename: string, fallback = 'application/octet-stream'): string {
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.ogg': 'audio/ogg',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.wav': 'audio/wav',
    '.pdf': 'application/pdf',
    '.epub': 'application/epub+zip',
    '.fb2': 'application/x-fictionbook+xml',
    '.zip': 'application/zip',
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.json': 'application/json',
  };
  return map[ext] || fallback;
}

function detectNoteType(
  plain: string,
  urls: string[],
  tags: string[],
  hasBlockquote: boolean,
  media: ReturnType<typeof getMediaPaths>,
  forwardedFrom?: string
): NoteType {
  const tagSet = new Set(tags);
  if (
    tagSet.has('книги') ||
    tagSet.has('книга') ||
    tagSet.has('book') ||
    tagSet.has('books') ||
    media.some((m) => /\.(epub|fb2|mobi|djvu)$/i.test(m.name))
  ) {
    return 'book';
  }
  if (
    tagSet.has('видео') ||
    tagSet.has('лекция') ||
    tagSet.has('video') ||
    media.some((m) => m.kind === 'video') ||
    urls.some((u) => /youtube\.com|youtu\.be|vimeo\.com|rutube\.ru|vk\.com\/video/i.test(u))
  ) {
    return 'video';
  }
  if (
    tagSet.has('цитата') ||
    tagSet.has('цитаты') ||
    tagSet.has('quote') ||
    (hasBlockquote && plain.length < 700)
  ) {
    return 'quote';
  }
  if (urls.length > 0 && plain.length < 480) {
    return 'link';
  }
  if (forwardedFrom) {
    return 'telegram';
  }
  return 'telegram';
}

function deriveTitle(
  plain: string,
  urls: string[],
  media: ReturnType<typeof getMediaPaths>,
  msg: TelegramMessage,
  dateIso: string
): string {
  const firstLine = plain
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').replace(/https?:\/\/\S+/gi, '').replace(/#[\p{L}\p{N}_/-]+/gu, '').trim())
    .find((l) => l.length >= 3);

  if (firstLine) {
    const clean = firstLine
      .replace(/^["'«»—–•\-*>\s]+/, '')
      .replace(/[\s.:;,!?]+$/, '')
      .trim();
    if (clean.length > 0) {
      if (clean.length <= 72) return clean;
      const cut = clean.slice(0, 69);
      const lastSpace = cut.lastIndexOf(' ');
      return `${(lastSpace > 32 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
    }
  }

  if (msg.title) return msg.title.trim().slice(0, 72);
  if (media.length > 0) {
    const stem = path.basename(media[0].name, path.extname(media[0].name));
    return `Медиа: ${stem}`.slice(0, 72);
  }
  if (urls.length > 0) {
    const domain = safeDomain(urls[0]);
    return `Ссылка (${domain || 'web'}) #${msg.id}`;
  }
  const day = dateIso.slice(0, 10);
  return `Заметка из Telegram ${day} #${msg.id}`;
}

export interface PreparedTelegramNote {
  id: string;
  messageId: number;
  mergedIds: number[];
  replyToMessageId?: number;
  title: string;
  folder: string;
  filename: string;
  type: NoteType;
  dateIso: string;
  updatedIso: string;
  tags: string[];
  forwardedFrom?: string;
  author?: string;
  primaryUrl?: string;
  bodyMarkdown: string;
  mediaRefs: ReturnType<typeof getMediaPaths>;
  rawPreview: string;
  frontmatter: NoteFrontmatter;
}

export function prepareTelegramNotes(
  chat: TelegramChat,
  options: TelegramImportOptions,
  existingMessageIds: Set<number>,
  mediaSource?: TelegramMediaSource
): {
  prepared: PreparedTelegramNote[];
  serviceSkippedCount: number;
  emptySkippedCount: number;
  duplicateCount: number;
  mergedMessages: number;
  mediaReferencedCount: number;
  mediaMatchedCount: number;
  forwardedCount: number;
  replyLinksCount: number;
  dateRange: { from: string | null; to: string | null };
  tagCounts: Map<string, number>;
} {
  let serviceSkippedCount = 0;
  let emptySkippedCount = 0;
  let duplicateCount = 0;
  let mergedMessages = 0;
  let mediaReferencedCount = 0;
  let mediaMatchedCount = 0;
  let forwardedCount = 0;

  const baseFolder = sanitizeFolderPath(options.targetFolder || `Telegram/${chat.name || 'Избранное'}`);
  const extraTags = (options.extraTags || []).map(normalizeTag).filter(Boolean);

  // Filter & sort messages chronologically
  const eligible: Array<{
    msg: TelegramMessage;
    dateIso: string;
    ts: number;
    parsed: ReturnType<typeof convertEntitiesToMarkdown>;
    media: ReturnType<typeof getMediaPaths>;
  }> = [];

  for (const msg of chat.messages) {
    if (!msg || typeof msg.id !== 'number') continue;
    if (msg.type !== 'message') {
      if (options.skipServiceMessages) {
        serviceSkippedCount++;
        continue;
      }
    }
    if (options.skipDuplicates && existingMessageIds.has(msg.id)) {
      duplicateCount++;
      continue;
    }

    const parsed = convertEntitiesToMarkdown(msg);
    const media = getMediaPaths(msg);

    if (!parsed.plain && media.length === 0) {
      emptySkippedCount++;
      continue;
    }

    const dateIso = parseTelegramDate(msg);
    eligible.push({
      msg,
      dateIso,
      ts: new Date(dateIso).getTime(),
      parsed,
      media,
    });
  }

  eligible.sort((a, b) => a.ts - b.ts || a.msg.id - b.msg.id);

  // Optional burst merging for consecutive short notes from same author without reply/forward
  type Group = typeof eligible;
  const groups: Group[] = [];
  const mergeMs = Math.max(0, options.mergeWithinMinutes || 0) * 60 * 1000;

  for (const item of eligible) {
    const prevGroup = groups[groups.length - 1];
    const prev = prevGroup?.[prevGroup.length - 1];
    const canMerge =
      mergeMs > 0 &&
      prev &&
      item.ts - prev.ts <= mergeMs &&
      !item.msg.reply_to_message_id &&
      !item.msg.forwarded_from &&
      !prev.msg.forwarded_from &&
      item.msg.from === prev.msg.from;

    if (canMerge) {
      prevGroup.push(item);
      mergedMessages++;
    } else {
      groups.push([item]);
    }
  }

  // First pass: assign titles & build messageId -> title map for reply wiki-links
  const prepared: PreparedTelegramNote[] = [];
  const msgIdToTitle = new Map<number, string>();
  const usedTitles = new Set<string>();
  const tagCounts = new Map<string, number>();

  for (const group of groups) {
    const head = group[0];
    const combinedPlain = group.map((g) => g.parsed.plain).filter(Boolean).join('\n\n');
    const combinedMdParts = group.map((g) => g.parsed.markdown).filter(Boolean);
    const combinedUrls = Array.from(new Set(group.flatMap((g) => g.parsed.urls)));
    const combinedMedia = group.flatMap((g) => g.media);
    const hasBlockquote = group.some((g) => g.parsed.hasBlockquote);
    const forwardedFrom = head.msg.forwarded_from;
    if (forwardedFrom) forwardedCount++;

    for (const m of combinedMedia) {
      mediaReferencedCount++;
      if (mediaSource?.has(m.rel)) mediaMatchedCount++;
    }

    const tagSet = new Set<string>(['telegram', ...extraTags]);
    for (const g of group) {
      for (const t of g.parsed.hashtags) tagSet.add(t);
    }

    const type = detectNoteType(
      combinedPlain,
      combinedUrls,
      Array.from(tagSet),
      hasBlockquote,
      combinedMedia,
      forwardedFrom
    );

    if (options.autoTagType) {
      if (type === 'book') tagSet.add('книги');
      else if (type === 'video') tagSet.add('видео');
      else if (type === 'link') tagSet.add('ссылки');
      else if (type === 'quote') tagSet.add('цитаты');
    }

    const tags = Array.from(tagSet).sort();
    for (const t of tags) {
      tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    }

    let title = deriveTitle(combinedPlain, combinedUrls, combinedMedia, head.msg, head.dateIso);
    const lowerTitle = title.toLowerCase();
    if (usedTitles.has(lowerTitle)) {
      title = `${title} (#${head.msg.id})`;
    }
    usedTitles.add(title.toLowerCase());

    const monthSub = head.dateIso.slice(0, 7); // YYYY-MM
    const folder = options.groupByMonth && baseFolder
      ? `${baseFolder}/${monthSub}`
      : options.groupByMonth
        ? monthSub
        : baseFolder;

    const datePrefix = head.dateIso.slice(0, 10);
    const filename = `${datePrefix}-${slugifyFilename(title, `tg-${head.msg.id}`)}.md`;

    const updatedIso = head.msg.edited
      ? new Date(head.msg.edited).toISOString()
      : group[group.length - 1].dateIso;

    const note: PreparedTelegramNote = {
      id: generateNoteId(),
      messageId: head.msg.id,
      mergedIds: group.map((g) => g.msg.id),
      replyToMessageId: head.msg.reply_to_message_id,
      title,
      folder,
      filename,
      type,
      dateIso: head.dateIso,
      updatedIso,
      tags,
      forwardedFrom,
      author: head.msg.from,
      primaryUrl: combinedUrls[0],
      bodyMarkdown: combinedMdParts.join('\n\n'),
      mediaRefs: combinedMedia,
      rawPreview: '',
      frontmatter: {
        id: '',
        title,
        type,
        created: head.dateIso,
        updated: updatedIso,
        tags,
        url: combinedUrls[0],
        source: {
          platform: 'telegram',
          chat: chat.name || 'Избранное',
          chatId: chat.id,
          messageId: head.msg.id,
          replyToMessageId: head.msg.reply_to_message_id,
          forwardedFrom,
          author: head.msg.from,
          originalDate: head.dateIso,
        },
      },
    };
    note.frontmatter.id = note.id;

    for (const mid of note.mergedIds) {
      msgIdToTitle.set(mid, note.title);
    }
    prepared.push(note);
  }

  // Second pass: decorate bodies with reply [[wiki-links]], forwarded header, and preview markdown
  let replyLinksCount = 0;
  for (const note of prepared) {
    const blocks: string[] = [];

    if (note.forwardedFrom) {
      blocks.push(`> *Переслано от: ${note.forwardedFrom}*`);
    }

    if (options.createReplyLinks && note.replyToMessageId !== undefined) {
      const parentTitle = msgIdToTitle.get(note.replyToMessageId);
      if (parentTitle && parentTitle !== note.title) {
        replyLinksCount++;
        blocks.push(`*Ответ на:* [[${parentTitle}]]`);
      }
    }

    if (note.bodyMarkdown) {
      blocks.push(note.bodyMarkdown);
    }

    if (note.mediaRefs.length > 0 && !options.copyMedia) {
      for (const m of note.mediaRefs) {
        blocks.push(`*Вложение Telegram (не скопировано):* \`${m.rel}\``);
      }
    }

    note.bodyMarkdown = blocks.join('\n\n');
    const previewAttNote =
      note.mediaRefs.length > 0 && options.copyMedia
        ? `\n\n${note.mediaRefs
            .map((m) =>
              m.kind === 'image'
                ? `![${m.name}](/attachments/telegram/${path.basename(m.rel)})`
                : `[📎 ${m.name}](/attachments/telegram/${path.basename(m.rel)})`
            )
            .join('\n')}`
        : '';

    note.rawPreview = serializeMarkdownDocument(
      note.frontmatter,
      `${note.bodyMarkdown}${previewAttNote}`.trim()
    );
  }

  const dateRange = {
    from: prepared.length > 0 ? prepared[0].dateIso : null,
    to: prepared.length > 0 ? prepared[prepared.length - 1].dateIso : null,
  };

  return {
    prepared,
    serviceSkippedCount,
    emptySkippedCount,
    duplicateCount,
    mergedMessages,
    mediaReferencedCount,
    mediaMatchedCount,
    forwardedCount,
    replyLinksCount,
    dateRange,
    tagCounts,
  };
}

export function buildTelegramPreview(
  rawJson: unknown,
  options: TelegramImportOptions,
  existingMessageIds: Set<number>,
  mediaSource?: TelegramMediaSource
): TelegramPreviewResult {
  const chats = extractTelegramChats(rawJson);
  const idx = Math.min(Math.max(options.chatIndex ?? 0, 0), chats.length - 1);
  const selected = chats[idx];

  const analysis = prepareTelegramNotes(selected, options, existingMessageIds, mediaSource);

  const topTags = Array.from(analysis.tagCounts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'ru'))
    .slice(0, 14);

  const samples: TelegramSampleNote[] = analysis.prepared.slice(0, 5).map((p) => ({
    messageId: p.messageId,
    title: p.title,
    filename: p.filename,
    folder: p.folder,
    type: p.type,
    date: p.dateIso,
    tags: p.tags,
    hasMedia: p.mediaRefs.length > 0,
    replyToMessageId: p.replyToMessageId,
    previewMarkdown: p.rawPreview,
  }));

  return {
    chats: chats.map((c, i) => ({
      index: i,
      name: c.name || `Чат #${i + 1}`,
      type: c.type || 'chat',
      messageCount: c.messages.length,
    })),
    selectedChatName: selected.name || 'Избранное',
    totalRawMessages: selected.messages.length,
    importableCount: analysis.prepared.length,
    serviceSkippedCount: analysis.serviceSkippedCount,
    emptySkippedCount: analysis.emptySkippedCount,
    duplicateCount: analysis.duplicateCount,
    replyLinksCount: analysis.replyLinksCount,
    mediaReferencedCount: analysis.mediaReferencedCount,
    mediaMatchedCount: analysis.mediaMatchedCount,
    forwardedCount: analysis.forwardedCount,
    dateRange: analysis.dateRange,
    topTags,
    samples,
  };
}

export function createDiskMediaSource(exportDir: string): TelegramMediaSource {
  const root = path.resolve(exportDir);
  const resolveRel = (rel: string): string | null => {
    const candidate = path.resolve(root, rel);
    if (!candidate.startsWith(root + path.sep)) return null;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    return null;
  };
  return {
    has(rel) {
      return resolveRel(rel) !== null;
    },
    read(rel) {
      const abs = resolveRel(rel);
      return abs ? fs.readFileSync(abs) : null;
    },
  };
}

export function createMemoryMediaSource(
  files: Array<{ relPath: string; buffer: Buffer }>
): TelegramMediaSource {
  const byRel = new Map<string, Buffer>();
  const byBase = new Map<string, Buffer>();

  for (const f of files) {
    const norm = f.relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    byRel.set(norm.toLowerCase(), f.buffer);
    // Strip leading exported folder prefix (e.g. "ChatExport_2026/photos/1.jpg" -> "photos/1.jpg")
    const slashIdx = norm.indexOf('/');
    if (slashIdx !== -1) {
      byRel.set(norm.slice(slashIdx + 1).toLowerCase(), f.buffer);
    }
    const base = path.basename(norm).toLowerCase();
    if (!byBase.has(base)) byBase.set(base, f.buffer);
  }

  const lookup = (rel: string): Buffer | null => {
    const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    return byRel.get(norm) ?? byBase.get(path.basename(norm)) ?? null;
  };

  return {
    has(rel) {
      return lookup(rel) !== null;
    },
    read(rel) {
      return lookup(rel);
    },
  };
}

export function copyMediaIntoVault(
  vaultRoot: string,
  note: PreparedTelegramNote,
  mediaSource?: TelegramMediaSource
): { attachments: AttachmentRef[]; markdownBlock: string; copiedCount: number } {
  if (!mediaSource || note.mediaRefs.length === 0) {
    return { attachments: [], markdownBlock: '', copiedCount: 0 };
  }

  const destDir = path.join(vaultRoot, 'attachments', 'telegram');
  fs.mkdirSync(destDir, { recursive: true });

  const attachments: AttachmentRef[] = [];
  const mdLines: string[] = [];
  let copiedCount = 0;

  for (const m of note.mediaRefs) {
    const buf = mediaSource.read(m.rel);
    if (!buf) {
      mdLines.push(`*Медиафайл из экспорта не приложен:* \`${m.rel}\``);
      continue;
    }
    const safeName = `${note.messageId}-${path.basename(m.name).replace(/[^\p{L}\p{N}._-]/gu, '_')}`;
    let finalName = safeName;
    let counter = 1;
    while (fs.existsSync(path.join(destDir, finalName))) {
      const ext = path.extname(safeName);
      const stem = path.basename(safeName, ext);
      finalName = `${stem}-${counter++}${ext}`;
    }

    fs.writeFileSync(path.join(destDir, finalName), buf);
    const relPath = `attachments/telegram/${finalName}`;
    attachments.push({
      path: relPath,
      name: m.name,
      mime: m.mime,
      size: buf.byteLength,
    });
    copiedCount++;

    if (m.kind === 'image') {
      mdLines.push(`![${m.name}](/${relPath})`);
    } else if (m.kind === 'video') {
      mdLines.push(`[🎬 Видео: ${m.name}](/${relPath})`);
    } else if (m.kind === 'audio') {
      mdLines.push(`[🎙 Аудио: ${m.name}](/${relPath})`);
    } else {
      mdLines.push(`[📎 ${m.name}](/${relPath})`);
    }
  }

  return {
    attachments,
    markdownBlock: mdLines.join('\n\n'),
    copiedCount,
  };
}
