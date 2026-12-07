import crypto from 'node:crypto';
import path from 'node:path';
import yaml from 'js-yaml';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { visit } from 'unist-util-visit';
import type {
  AttachmentRef,
  ExtractedLink,
  LinkPreview,
  ManualLink,
  NoteFrontmatter,
  NoteSource,
  NoteType,
  ParsedMarkdown,
} from './types.ts';

const VALID_TYPES = new Set<NoteType>(['note', 'link', 'book', 'video', 'quote', 'telegram']);
const KNOWN_FM_KEYS = new Set([
  'id',
  'title',
  'type',
  'created',
  'updated',
  'tags',
  'pinned',
  'url',
  'link_preview',
  'manual_links',
  'attachments',
  'source',
]);

const markdownProcessor = unified().use(remarkParse).use(remarkGfm);

/**
 * Splits optional YAML frontmatter (`--- ... ---`) from the Markdown body.
 */
export function splitFrontmatter(raw: string): {
  yamlText: string | null;
  body: string;
} {
  const normalized = raw.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n') && normalized !== '---') {
    return { yamlText: null, body: normalized };
  }
  const endMatch = normalized.slice(4).match(/\n---[ \t]*(?:\n|$)/);
  if (!endMatch || endMatch.index === undefined) {
    return { yamlText: null, body: normalized };
  }
  const yamlText = normalized.slice(4, 4 + endMatch.index);
  const bodyStart = 4 + endMatch.index + endMatch[0].length;
  const body = normalized.slice(bodyStart).replace(/^\n/, '');
  return { yamlText, body };
}

export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_/-]/gu, '')
    .replace(/^[-/]+|[-/]+$/g, '');
}

export function normalizeLinkKey(titleOrPath: string): string {
  return titleOrPath
    .trim()
    .replace(/\.md$/i, '')
    .replace(/\\/g, '/')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function generateNoteId(): string {
  const ts = Date.now().toString(36);
  const rand = crypto.randomBytes(4).toString('hex');
  return `${ts}-${rand}`;
}

export function slugifyFilename(title: string, fallback = 'zametka'): string {
  const cleaned = title
    .trim()
    .toLowerCase()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/[.,!?;:«»"'`()[\]{}…—–+=@#$%^&~]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 72);
  return cleaned || fallback;
}

export function toPosixPath(p: string): string {
  return p.split(path.sep).join('/');
}

export function sanitizeFolderPath(folder: string): string {
  if (!folder) return '';
  const parts = folder
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) =>
      seg
        .trim()
        .replace(/[<>:"|?*\x00-\x1f]/g, '')
        .replace(/^\.+$/, '')
    )
    .filter((seg) => seg.length > 0 && seg !== '.kontur' && seg !== 'attachments');
  return parts.join('/');
}

export function assertInsideVault(vaultRoot: string, targetPath: string): string {
  const resolvedRoot = path.resolve(vaultRoot);
  const resolvedTarget = path.resolve(targetPath);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error('Запрещён выход за пределы папки хранилища');
  }
  return resolvedTarget;
}

function getLineContext(body: string, offset: number): string {
  const lineStart = body.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  const lineEndIdx = body.indexOf('\n', offset);
  const lineEnd = lineEndIdx === -1 ? body.length : lineEndIdx;
  const line = body
    .slice(lineStart, lineEnd)
    .replace(/^#+\s+/, '')
    .replace(/^[-*+]\s+/, '')
    .replace(/^>\s+/, '')
    .trim();
  return line.length > 180 ? `${line.slice(0, 177)}…` : line;
}

function toIsoDate(value: unknown): string | undefined {
  if (!value) return undefined;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return undefined;
}

/**
 * Parses a Markdown file with optional YAML frontmatter using unified + remark-parse + remark-gfm.
 * Extracts [[wiki-links]], #tags, plain text for FTS5, excerpt, heading, and first URL
 * while cleanly ignoring fenced/inline code blocks.
 */
export function parseMarkdownDocument(raw: string): ParsedMarkdown {
  const { yamlText, body } = splitFrontmatter(raw);
  const frontmatter: Partial<NoteFrontmatter> = {};
  const extraFrontmatter: Record<string, unknown> = {};
  let hasFrontmatter = false;

  if (yamlText !== null) {
    hasFrontmatter = true;
    try {
      const loaded = yaml.load(yamlText);
      if (loaded && typeof loaded === 'object' && !Array.isArray(loaded)) {
        const obj = loaded as Record<string, unknown>;
        if (typeof obj.id === 'string' && obj.id.trim()) frontmatter.id = obj.id.trim();
        if (typeof obj.title === 'string' && obj.title.trim()) {
          frontmatter.title = obj.title.trim();
        }
        if (typeof obj.type === 'string' && VALID_TYPES.has(obj.type as NoteType)) {
          frontmatter.type = obj.type as NoteType;
        }
        const created = toIsoDate(obj.created);
        if (created) frontmatter.created = created;
        const updated = toIsoDate(obj.updated);
        if (updated) frontmatter.updated = updated;

        if (Array.isArray(obj.tags)) {
          frontmatter.tags = Array.from(
            new Set(
              obj.tags
                .map((t) => normalizeTag(String(t ?? '')))
                .filter(Boolean)
            )
          );
        } else if (typeof obj.tags === 'string') {
          frontmatter.tags = Array.from(
            new Set(
              obj.tags
                .split(/[\s,]+/)
                .map(normalizeTag)
                .filter(Boolean)
            )
          );
        }

        if (typeof obj.pinned === 'boolean') frontmatter.pinned = obj.pinned;
        if (typeof obj.url === 'string' && obj.url.trim()) frontmatter.url = obj.url.trim();

        if (obj.link_preview && typeof obj.link_preview === 'object') {
          const lp = obj.link_preview as Record<string, unknown>;
          if (typeof lp.url === 'string' && typeof lp.title === 'string') {
            frontmatter.link_preview = {
              url: lp.url,
              title: lp.title,
              description: typeof lp.description === 'string' ? lp.description : undefined,
              domain: typeof lp.domain === 'string' ? lp.domain : safeDomain(lp.url),
              siteName: typeof lp.siteName === 'string' ? lp.siteName : undefined,
              image: typeof lp.image === 'string' ? lp.image : undefined,
              fetchedAt: typeof lp.fetchedAt === 'string' ? lp.fetchedAt : undefined,
              offlineFallback: typeof lp.offlineFallback === 'boolean' ? lp.offlineFallback : undefined,
            } satisfies LinkPreview;
          }
        }

        if (Array.isArray(obj.manual_links)) {
          const parsedManual: ManualLink[] = [];
          for (const item of obj.manual_links) {
            if (typeof item === 'string' && item.trim()) {
              parsedManual.push({ target: item.trim() });
            } else if (item && typeof item === 'object') {
              const ml = item as Record<string, unknown>;
              if (typeof ml.target === 'string' && ml.target.trim()) {
                parsedManual.push({
                  target: ml.target.trim(),
                  label: typeof ml.label === 'string' && ml.label.trim() ? ml.label.trim() : undefined,
                });
              }
            }
          }
          frontmatter.manual_links = parsedManual;
        }

        if (Array.isArray(obj.attachments)) {
          const parsedAtt: AttachmentRef[] = [];
          for (const item of obj.attachments) {
            if (item && typeof item === 'object') {
              const a = item as Record<string, unknown>;
              if (typeof a.path === 'string' && a.path.trim()) {
                parsedAtt.push({
                  path: a.path.replace(/\\/g, '/').replace(/^\/+/, ''),
                  name: typeof a.name === 'string' ? a.name : path.basename(a.path),
                  mime: typeof a.mime === 'string' ? a.mime : 'application/octet-stream',
                  size: typeof a.size === 'number' ? a.size : 0,
                });
              }
            }
          }
          frontmatter.attachments = parsedAtt;
        }

        if (obj.source && typeof obj.source === 'object') {
          const s = obj.source as Record<string, unknown>;
          if (s.platform === 'telegram' || s.platform === 'manual' || s.platform === 'import') {
            frontmatter.source = {
              platform: s.platform,
              chat: typeof s.chat === 'string' ? s.chat : undefined,
              chatId:
                typeof s.chatId === 'string' || typeof s.chatId === 'number'
                  ? s.chatId
                  : undefined,
              messageId: typeof s.messageId === 'number' ? s.messageId : undefined,
              replyToMessageId:
                typeof s.replyToMessageId === 'number' ? s.replyToMessageId : undefined,
              forwardedFrom: typeof s.forwardedFrom === 'string' ? s.forwardedFrom : undefined,
              author: typeof s.author === 'string' ? s.author : undefined,
              originalDate: toIsoDate(s.originalDate),
            } satisfies NoteSource;
          }
        }

        for (const [k, v] of Object.entries(obj)) {
          if (!KNOWN_FM_KEYS.has(k) && v !== undefined) {
            extraFrontmatter[k] = v;
          }
        }
      }
    } catch {
      // Malformed YAML frontmatter is tolerated gracefully so raw notes never vanish
    }
  }

  const tree = markdownProcessor.parse(body);

  const wikiLinks: ExtractedLink[] = [];
  const seenWikiKeys = new Set<string>();
  const inlineTagSet = new Set<string>();
  const plainChunks: string[] = [];
  let firstHeading: string | undefined;
  let firstUrl: string | undefined;

  const extractNodeText = (node: unknown): string => {
    const n = node as { value?: string; children?: unknown[] };
    if (typeof n.value === 'string') return n.value;
    if (Array.isArray(n.children)) return n.children.map(extractNodeText).join('');
    return '';
  };

  visit(tree, (node, _index, parent) => {
    const n = node as {
      type: string;
      depth?: number;
      value?: string;
      url?: string;
      position?: { start?: { offset?: number } };
    };
    const parentType = (parent as { type?: string } | undefined)?.type;

    if (n.type === 'heading' && !firstHeading && n.depth === 1) {
      const text = extractNodeText(n).trim();
      if (text) firstHeading = text;
    }

    if (n.type === 'link' && typeof n.url === 'string') {
      if (!firstUrl && /^https?:\/\//i.test(n.url)) {
        firstUrl = n.url;
      }
    }

    if (n.type === 'code' && typeof n.value === 'string') {
      plainChunks.push(n.value);
      return;
    }
    if (n.type === 'inlineCode' && typeof n.value === 'string') {
      plainChunks.push(n.value);
      return;
    }

    if (n.type === 'text' && typeof n.value === 'string') {
      const text = n.value;
      const baseOffset = n.position?.start?.offset ?? 0;

      // Skip inline link extraction inside link destination labels if raw URL
      if (parentType !== 'link') {
        const urlMatch = text.match(/https?:\/\/[^\s<>()]+/i);
        if (urlMatch && !firstUrl) {
          firstUrl = urlMatch[0].replace(/[.,;:!?)]+$/, '');
        }
      }

      // Extract [[Wiki Link]] or [[Wiki Link|Alias]]
      const wikiRegex = /\[\[([^\[\]\r\n|]+?)(?:\|([^\[\]\r\n]+?))?\]\]/g;
      let match: RegExpExecArray | null;
      while ((match = wikiRegex.exec(text)) !== null) {
        const rawTarget = match[1].trim();
        const alias = match[2]?.trim();
        if (!rawTarget) continue;
        // Strip heading anchor e.g. [[Note#Section]] -> Note
        const targetTitle = rawTarget.split('#')[0].trim();
        if (!targetTitle) continue;
        const key = normalizeLinkKey(targetTitle);
        if (!seenWikiKeys.has(key)) {
          seenWikiKeys.add(key);
          wikiLinks.push({
            targetTitle,
            alias,
            kind: 'wiki',
            context: getLineContext(body, baseOffset + match.index),
          });
        }
      }

      // Extract inline #tags (must be preceded by start/whitespace/punctuation, not inside URL)
      if (parentType !== 'link') {
        const textWithoutWiki = text.replace(/\[\[[^\[\]\r\n]+\]\]/g, ' ');
        const tagRegex = /(?:^|[\s(,;:[{])#([\p{L}][\p{L}\p{N}_/-]{0,48})/gu;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tagRegex.exec(textWithoutWiki)) !== null) {
          const tag = normalizeTag(tMatch[1]);
          if (tag && !/^\d+$/.test(tag)) {
            inlineTagSet.add(tag);
          }
        }
      }

      // Add cleaned plain text
      plainChunks.push(
        text.replace(/\[\[([^\[\]\r\n|]+?)(?:\|([^\[\]\r\n]+?))?\]\]/g, (_m, t, a) =>
          (a || t).trim()
        )
      );
    }
  });

  const bodyText = plainChunks.join(' ').replace(/\s+/g, ' ').trim();
  const excerptSource = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\[\[([^\[\]|]+?)(?:\|([^\[\]]+?))?\]\]/g, (_m, t, a) => (a || t).trim())
    .replace(/^#+\s+/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/^[-*+]\s+(\[[ xX]\]\s+)?/gm, '')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const excerpt =
    excerptSource.length > 190
      ? `${excerptSource.slice(0, 187).trimEnd()}…`
      : excerptSource;

  const words = bodyText.match(/[\p{L}\p{N}]+/gu);
  const wordCount = words ? words.length : 0;

  return {
    frontmatter,
    extraFrontmatter,
    hasFrontmatter,
    body,
    bodyText,
    firstHeading,
    excerpt,
    wordCount,
    wikiLinks,
    inlineTags: Array.from(inlineTagSet),
    firstUrl,
  };
}

/**
 * Serializes YAML frontmatter + Markdown body in a clean, human-readable, deterministic format.
 */
export function serializeMarkdownDocument(
  fm: NoteFrontmatter,
  body: string
): string {
  const ordered: Record<string, unknown> = {
    id: fm.id,
    title: fm.title,
    type: fm.type || 'note',
    created: fm.created,
    updated: fm.updated,
  };

  const cleanTags = Array.from(new Set((fm.tags || []).map(normalizeTag).filter(Boolean)));
  ordered.tags = cleanTags;

  if (fm.pinned) ordered.pinned = true;
  if (fm.url && fm.url.trim()) ordered.url = fm.url.trim();
  if (fm.link_preview) {
    const lp: Record<string, unknown> = {
      url: fm.link_preview.url,
      title: fm.link_preview.title,
      domain: fm.link_preview.domain,
    };
    if (fm.link_preview.description) lp.description = fm.link_preview.description;
    if (fm.link_preview.siteName) lp.siteName = fm.link_preview.siteName;
    if (fm.link_preview.image) lp.image = fm.link_preview.image;
    if (fm.link_preview.fetchedAt) lp.fetchedAt = fm.link_preview.fetchedAt;
    if (fm.link_preview.offlineFallback) lp.offlineFallback = true;
    ordered.link_preview = lp;
  }

  if (fm.manual_links && fm.manual_links.length > 0) {
    ordered.manual_links = fm.manual_links.map((ml) =>
      ml.label ? { target: ml.target, label: ml.label } : { target: ml.target }
    );
  }

  if (fm.attachments && fm.attachments.length > 0) {
    ordered.attachments = fm.attachments.map((a) => ({
      path: a.path,
      name: a.name,
      mime: a.mime,
      size: a.size,
    }));
  }

  if (fm.source) {
    const src: Record<string, unknown> = { platform: fm.source.platform };
    if (fm.source.chat) src.chat = fm.source.chat;
    if (fm.source.chatId !== undefined) src.chatId = fm.source.chatId;
    if (fm.source.messageId !== undefined) src.messageId = fm.source.messageId;
    if (fm.source.replyToMessageId !== undefined) {
      src.replyToMessageId = fm.source.replyToMessageId;
    }
    if (fm.source.forwardedFrom) src.forwardedFrom = fm.source.forwardedFrom;
    if (fm.source.author) src.author = fm.source.author;
    if (fm.source.originalDate) src.originalDate = fm.source.originalDate;
    ordered.source = src;
  }

  if (fm.extra) {
    for (const [k, v] of Object.entries(fm.extra)) {
      if (!KNOWN_FM_KEYS.has(k) && v !== undefined) {
        ordered[k] = v;
      }
    }
  }

  const yamlStr = yaml.dump(ordered, {
    lineWidth: 100,
    noRefs: true,
    sortKeys: false,
    quotingType: '"',
    forceQuotes: false,
  });

  const cleanBody = body.replace(/\r\n/g, '\n').replace(/\s+$/, '');
  return `---\n${yamlStr}---\n\n${cleanBody ? `${cleanBody}\n` : ''}`;
}

/**
 * Replaces [[Old Title]] or [[Old Title|Alias]] with [[New Title]] preserving aliases & anchors,
 * skipping fenced/inline code spans.
 */
export function rewriteWikiLinksInBody(
  body: string,
  oldTitle: string,
  newTitle: string
): { body: string; changed: boolean } {
  const oldKey = normalizeLinkKey(oldTitle);
  if (!oldKey || oldKey === normalizeLinkKey(newTitle)) {
    return { body, changed: false };
  }
  let changed = false;
  // Split around fenced code blocks so we don't mutate code examples
  const segments = body.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  const updated = segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg; // code block or inline code
      return seg.replace(
        /\[\[([^\[\]\r\n|]+?)(\|[^\[\]\r\n]+?)?\]\]/g,
        (full, rawTarget: string, aliasPart?: string) => {
          const [targetName, ...anchorParts] = rawTarget.split('#');
          if (normalizeLinkKey(targetName) !== oldKey) return full;
          changed = true;
          const anchor = anchorParts.length > 0 ? `#${anchorParts.join('#')}` : '';
          return `[[${newTitle}${anchor}${aliasPart ?? ''}]]`;
        }
      );
    })
    .join('');

  return { body: updated, changed };
}

export function safeDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function sha1(content: string): string {
  return crypto.createHash('sha1').update(content).digest('hex');
}
