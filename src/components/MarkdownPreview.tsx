import { useMemo } from 'react';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import type { NoteTitleItem } from '../lib/types.ts';

const sanitizeSchema = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    href: ['http', 'https', 'mailto', 'kontur-wiki', 'kontur-tag'],
    src: ['http', 'https', 'data'],
  },
  attributes: {
    ...defaultSchema.attributes,
    a: [
      ...(defaultSchema.attributes?.a ?? []),
      'className',
      'dataWiki',
      'dataTag',
      'dataUnresolved',
      'target',
      'rel',
    ],
    input: [
      ...(defaultSchema.attributes?.input ?? []),
      ['type', 'checkbox'] as [string, string],
      'checked',
      'disabled',
    ],
    li: [...(defaultSchema.attributes?.li ?? []), 'className'],
    ul: [...(defaultSchema.attributes?.ul ?? []), 'className'],
    code: [...(defaultSchema.attributes?.code ?? []), 'className'],
    img: ['src', 'alt', 'title', 'width', 'height'],
  },
};

const renderer = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(rehypeSanitize, sanitizeSchema)
  .use(rehypeStringify);

function preprocessMarkdown(raw: string): string {
  // Split around fenced/inline code so we only transform real text
  const segments = raw.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;

      // Convert [[Target|Alias]] into special markdown link with kontur-wiki: protocol
      let out = seg.replace(
        /\[\[([^\[\]\r\n|]+?)(?:\|([^\[\]\r\n]+?))?\]\]/g,
        (_m, rawTarget: string, rawAlias?: string) => {
          const target = rawTarget.split('#')[0].trim();
          const label = (rawAlias || rawTarget).trim().replace(/[[\]]/g, '');
          return `[${label}](kontur-wiki:${encodeURIComponent(target)})`;
        }
      );

      // Convert inline #tags into kontur-tag: links
      out = out.replace(
        /(^|[\s(,;:])#([\p{L}][\p{L}\p{N}_/-]{0,48})/gu,
        (full, prefix: string, tag: string) => {
          const clean = tag.toLowerCase();
          if (/^\d+$/.test(clean)) return full;
          return `${prefix}[#${tag}](kontur-tag:${encodeURIComponent(clean)})`;
        }
      );

      return out;
    })
    .join('');
}

function decorateHtml(html: string, existingSet: Set<string>): string {
  // Upgrade kontur-wiki: and kontur-tag: links with semantic classes & enable task checkboxes
  let checkboxIdx = 0;
  return html
    .replace(
      /<a href="kontur-wiki:([^"]+)">/g,
      (_m, encoded: string) => {
        const target = decodeURIComponent(encoded);
        const resolved = existingSet.has(target.trim().toLowerCase());
        const safe = target.replace(/"/g, '&quot;');
        return `<a href="#wiki" class="kontur-wikilink" data-wiki="${safe}" data-unresolved="${!resolved}">`;
      }
    )
    .replace(
      /<a href="kontur-tag:([^"]+)">/g,
      (_m, encoded: string) => {
        const tag = decodeURIComponent(encoded).replace(/"/g, '&quot;');
        return `<a href="#tag" class="kontur-taglink" data-tag="${tag}">`;
      }
    )
    .replace(
      /<a href="(https?:\/\/[^"]+)">/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer">'
    )
    .replace(/<input type="checkbox"([^>]*)disabled([^>]*)>/g, (_m, a: string, b: string) => {
      const idx = checkboxIdx++;
      return `<input type="checkbox"${a}${b} data-task-index="${idx}">`;
    });
}

export function MarkdownPreview({
  markdown,
  noteTitles,
  onFollowWikiLink,
  onClickTag,
  onToggleCheckbox,
  onClickImage,
}: {
  markdown: string;
  noteTitles: NoteTitleItem[];
  onFollowWikiLink: (title: string) => void;
  onClickTag: (tag: string) => void;
  onToggleCheckbox?: (taskIndex: number) => void;
  onClickImage?: (src: string, alt: string) => void;
}) {
  const existingSet = useMemo(() => {
    const s = new Set<string>();
    for (const n of noteTitles) {
      s.add(n.title.trim().toLowerCase());
    }
    return s;
  }, [noteTitles]);

  const html = useMemo(() => {
    if (!markdown.trim()) {
      return '<p style="color: var(--ink-muted); font-style: italic;">Пустая заметка. Переключитесь в режим редактора, чтобы добавить текст.</p>';
    }
    try {
      const pre = preprocessMarkdown(markdown);
      const rawHtml = String(renderer.processSync(pre));
      return decorateHtml(rawHtml, existingSet);
    } catch {
      return `<pre>${markdown.replace(/</g, '&lt;')}</pre>`;
    }
  }, [markdown, existingSet]);

  return (
    <div
      className="kontur-prose pb-20"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;

        const wiki = target.closest('a.kontur-wikilink') as HTMLElement | null;
        if (wiki) {
          e.preventDefault();
          const title = wiki.getAttribute('data-wiki');
          if (title) onFollowWikiLink(title);
          return;
        }

        const tagEl = target.closest('a.kontur-taglink') as HTMLElement | null;
        if (tagEl) {
          e.preventDefault();
          const tag = tagEl.getAttribute('data-tag');
          if (tag) onClickTag(tag);
          return;
        }

        if (target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'checkbox') {
          const idxAttr = target.getAttribute('data-task-index');
          if (idxAttr !== null && onToggleCheckbox) {
            onToggleCheckbox(Number(idxAttr));
          }
          return;
        }

        if (target.tagName === 'IMG' && onClickImage) {
          const img = target as HTMLImageElement;
          onClickImage(img.src, img.alt || 'Изображение');
        }
      }}
    />
  );
}
