import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { EditorState, RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  keymap,
  placeholder,
  drawSelection,
  highlightActiveLine,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { HighlightStyle, syntaxHighlighting, bracketMatching } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import type { NoteTitleItem, TagStat } from '../lib/types.ts';

export interface CodeMirrorHandle {
  wrapSelection: (before: string, after?: string, placeholderText?: string) => void;
  insertAtLineStart: (prefix: string) => void;
  insertText: (text: string) => string | null;
  focus: () => void;
}

interface Props {
  noteId: string;
  value: string;
  onChange: (next: string) => void;
  noteTitles: NoteTitleItem[];
  allTags: TagStat[];
  onFollowWikiLink: (title: string) => void;
  onDropOrPasteFiles: (files: File[]) => void;
  onPasteUrl?: (url: string) => void;
  readOnly?: boolean;
}

const markdownHighlightStyle = HighlightStyle.define([
  {
    tag: t.heading1,
    fontFamily: "'Lora', Georgia, serif",
    fontSize: '1.42em',
    fontWeight: '600',
    color: 'var(--ink)',
  },
  {
    tag: t.heading2,
    fontFamily: "'Lora', Georgia, serif",
    fontSize: '1.22em',
    fontWeight: '600',
    color: 'var(--ink)',
  },
  {
    tag: t.heading3,
    fontFamily: "'Lora', Georgia, serif",
    fontSize: '1.08em',
    fontWeight: '600',
    color: 'var(--ink)',
  },
  { tag: t.heading, fontWeight: '600', color: 'var(--ink)' },
  { tag: t.strong, fontWeight: '650', color: 'var(--ink)' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', opacity: '0.68' },
  {
    tag: t.quote,
    fontFamily: "'Lora', Georgia, serif",
    color: 'var(--ink-secondary)',
    fontStyle: 'italic',
  },
  {
    tag: t.monospace,
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '0.88em',
    backgroundColor: 'var(--code-bg)',
    borderRadius: '4px',
    padding: '1px 3px',
  },
  { tag: t.link, color: 'var(--accent)', textDecoration: 'underline' },
  { tag: t.url, color: 'var(--ink-muted)', fontSize: '0.92em' },
  { tag: t.processingInstruction, color: 'var(--ink-muted)' },
  { tag: t.meta, color: 'var(--ink-muted)' },
  { tag: t.comment, color: 'var(--ink-muted)', fontStyle: 'italic' },
  { tag: t.keyword, color: '#8A4F7D', fontWeight: '500' },
  { tag: t.string, color: 'var(--accent)' },
  { tag: t.number, color: '#B85D43' },
  { tag: t.list, color: 'var(--accent)', fontWeight: '600' },
]);

const wikiBracketMark = Decoration.mark({ class: 'cm-wiki-bracket' });
const tagMark = Decoration.mark({ class: 'cm-inline-tag' });

function buildWikiAndTagDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;

  // Quick fenced code line state scan up to max visible line
  let maxLine = 1;
  for (const r of view.visibleRanges) {
    maxLine = Math.max(maxLine, doc.lineAt(r.to).number);
  }
  const inFence = new Uint8Array(maxLine + 1);
  let fenced = false;
  for (let ln = 1; ln <= maxLine; ln++) {
    const text = doc.line(ln).text;
    if (/^\s*```/.test(text)) {
      inFence[ln] = 1;
      fenced = !fenced;
    } else if (fenced) {
      inFence[ln] = 1;
    }
  }

  for (const { from, to } of view.visibleRanges) {
    const startLine = doc.lineAt(from).number;
    const endLine = doc.lineAt(to).number;

    for (let ln = startLine; ln <= endLine; ln++) {
      if (inFence[ln]) continue;
      const line = doc.line(ln);
      const text = line.text;
      const entries: Array<{ from: number; to: number; deco: Decoration }> = [];

      // Collect inline code spans so we don't highlight [[...]] inside `code`
      const codeSpans: Array<[number, number]> = [];
      const codeRe = /`[^`]+`/g;
      let cm: RegExpExecArray | null;
      while ((cm = codeRe.exec(text)) !== null) {
        codeSpans.push([cm.index, cm.index + cm[0].length]);
      }
      const insideCode = (pos: number) =>
        codeSpans.some(([s, e]) => pos >= s && pos < e);

      // [[Wiki-links]]
      const wikiRe = /\[\[([^\[\]|]+?)(?:\|([^\[\]]+?))?\]\]/g;
      let wm: RegExpExecArray | null;
      while ((wm = wikiRe.exec(text)) !== null) {
        if (insideCode(wm.index)) continue;
        const absStart = line.from + wm.index;
        const absEnd = absStart + wm[0].length;
        const target = wm[1].split('#')[0].trim();
        entries.push({ from: absStart, to: absStart + 2, deco: wikiBracketMark });
        entries.push({
          from: absStart + 2,
          to: absEnd - 2,
          deco: Decoration.mark({
            class: 'cm-wiki-link',
            attributes: {
              'data-wiki-target': target,
              title: `Ctrl/Cmd + клик: открыть «${target}»`,
            },
          }),
        });
        entries.push({ from: absEnd - 2, to: absEnd, deco: wikiBracketMark });
      }

      // Inline #tags (skip markdown headings `# ...`)
      const tagRe = /(?:^|[\s(,;:])(#[\p{L}][\p{L}\p{N}_/-]{0,48})/gu;
      let tm: RegExpExecArray | null;
      while ((tm = tagRe.exec(text)) !== null) {
        const hashOffset = tm.index + tm[0].length - tm[1].length;
        if (insideCode(hashOffset)) continue;
        const absStart = line.from + hashOffset;
        const absEnd = absStart + tm[1].length;
        // Skip if overlaps any wiki-link
        if (entries.some((e) => absStart >= e.from && absStart < e.to)) continue;
        entries.push({ from: absStart, to: absEnd, deco: tagMark });
      }

      entries.sort((a, b) => a.from - b.from || a.to - b.to);
      for (const e of entries) {
        if (e.from < e.to) builder.add(e.from, e.to, e.deco);
      }
    }
  }

  return builder.finish();
}

const wikiTagPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildWikiAndTagDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildWikiAndTagDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

export const CodeMirrorEditor = forwardRef<CodeMirrorHandle, Props>(
  function CodeMirrorEditor(
    {
      noteId,
      value,
      onChange,
      noteTitles,
      allTags,
      onFollowWikiLink,
      onDropOrPasteFiles,
      onPasteUrl,
      readOnly = false,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const suppressChangeRef = useRef(false);

    // Keep latest callbacks/lists in refs so we never tear down the CM editor on every keystroke
    const titlesRef = useRef(noteTitles);
    const tagsRef = useRef(allTags);
    const onChangeRef = useRef(onChange);
    const onFollowRef = useRef(onFollowWikiLink);
    const onFilesRef = useRef(onDropOrPasteFiles);
    const onPasteUrlRef = useRef(onPasteUrl);

    titlesRef.current = noteTitles;
    tagsRef.current = allTags;
    onChangeRef.current = onChange;
    onFollowRef.current = onFollowWikiLink;
    onFilesRef.current = onDropOrPasteFiles;
    onPasteUrlRef.current = onPasteUrl;

    useImperativeHandle(ref, () => ({
      wrapSelection(before: string, after = before, placeholderText = 'текст') {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        const selected = view.state.sliceDoc(from, to) || placeholderText;
        const inserted = `${before}${selected}${after}`;
        view.dispatch({
          changes: { from, to, insert: inserted },
          selection: {
            anchor: from + before.length,
            head: from + before.length + selected.length,
          },
        });
        view.focus();
      },
      insertAtLineStart(prefix: string) {
        const view = viewRef.current;
        if (!view) return;
        const { from } = view.state.selection.main;
        const line = view.state.doc.lineAt(from);
        view.dispatch({
          changes: { from: line.from, to: line.from, insert: prefix },
          selection: { anchor: from + prefix.length },
        });
        view.focus();
      },
      insertText(text: string) {
        const view = viewRef.current;
        if (!view) return null;
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
        });
        view.focus();
        return view.state.doc.toString();
      },
      focus() {
        viewRef.current?.focus();
      },
    }));

    useEffect(() => {
      const host = containerRef.current;
      if (!host) return;

      const completionSource = (context: CompletionContext): CompletionResult | null => {
        // Wiki-link autocomplete after `[[`
        const wikiMatch = context.matchBefore(/\[\[[^\[\]\n]*$/);
        if (wikiMatch) {
          const query = wikiMatch.text.slice(2).trim().toLowerCase();
          const hasClosing =
            context.state.sliceDoc(context.pos, context.pos + 2) === ']]';
          const items = titlesRef.current
            .filter((n) => !query || n.title.toLowerCase().includes(query))
            .slice(0, 14)
            .map((n) => ({
              label: n.title,
              detail: n.folder || 'Корень',
              apply: (v: EditorView, _c: unknown, from: number, to: number) => {
                const insert = hasClosing ? n.title : `${n.title}]]`;
                v.dispatch({
                  changes: { from, to, insert },
                  selection: { anchor: from + insert.length + (hasClosing ? 2 : 0) },
                });
              },
            }));

          if (
            query.length >= 2 &&
            !titlesRef.current.some((n) => n.title.toLowerCase() === query)
          ) {
            const rawTyped = wikiMatch.text.slice(2).trim();
            items.push({
              label: rawTyped,
              detail: 'новая заметка',
              apply: (v: EditorView, _c: unknown, from: number, to: number) => {
                const insert = hasClosing ? rawTyped : `${rawTyped}]]`;
                v.dispatch({
                  changes: { from, to, insert },
                  selection: { anchor: from + insert.length + (hasClosing ? 2 : 0) },
                });
              },
            });
          }

          return {
            from: wikiMatch.from + 2,
            options: items,
            filter: false,
          };
        }

        // Tag autocomplete after `#`
        const tagMatch = context.matchBefore(/(?:^|[\s(,;:])#[\p{L}\p{N}_/-]*$/u);
        if (tagMatch) {
          const hashIdx = tagMatch.text.lastIndexOf('#');
          const query = tagMatch.text.slice(hashIdx + 1).toLowerCase();
          if (tagMatch.from === 0 && hashIdx === 0 && query === '' && !context.explicit) {
            return null; // Don't steal `# ` markdown heading at start of line
          }
          const options = tagsRef.current
            .filter((tg) => !query || tg.tag.includes(query))
            .slice(0, 12)
            .map((tg) => ({
              label: `#${tg.tag}`,
              detail: `${tg.count}`,
              apply: `#${tg.tag} `,
            }));
          if (options.length === 0) return null;
          return {
            from: tagMatch.from + hashIdx,
            options,
            filter: false,
          };
        }

        return null;
      };

      const domHandlers = EditorView.domEventHandlers({
        mousedown(event) {
          const target = event.target as HTMLElement | null;
          const wikiEl = target?.closest?.('.cm-wiki-link') as HTMLElement | null;
          if (wikiEl && (event.ctrlKey || event.metaKey)) {
            const linkTarget = wikiEl.getAttribute('data-wiki-target');
            if (linkTarget) {
              event.preventDefault();
              onFollowRef.current(linkTarget);
              return true;
            }
          }
          return false;
        },
        paste(event) {
          const dt = event.clipboardData;
          if (!dt) return false;
          const files = Array.from(dt.files ?? []);
          if (files.length > 0) {
            event.preventDefault();
            onFilesRef.current(files);
            return true;
          }
          const text = dt.getData('text/plain')?.trim();
          if (text && /^https?:\/\/[^\s]+$/i.test(text)) {
            onPasteUrlRef.current?.(text);
          }
          return false;
        },
        drop(event) {
          const files = Array.from(event.dataTransfer?.files ?? []);
          if (files.length > 0) {
            event.preventDefault();
            onFilesRef.current(files);
            return true;
          }
          return false;
        },
      });

      const state = EditorState.create({
        doc: value,
        extensions: [
          history(),
          drawSelection(),
          highlightActiveLine(),
          bracketMatching(),
          highlightSelectionMatches(),
          EditorView.lineWrapping,
          EditorState.readOnly.of(readOnly),
          markdown({ base: markdownLanguage, codeLanguages: languages }),
          syntaxHighlighting(markdownHighlightStyle),
          wikiTagPlugin,
          autocompletion({
            override: [completionSource],
            activateOnTyping: true,
            icons: false,
            maxRenderedOptions: 14,
          }),
          placeholder(
            'Пишите в Markdown… Используйте [[Название]] для связи с другой заметкой, #тег для тегов или перетащите изображение сюда.'
          ),
          keymap.of([
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
            indentWithTab,
            {
              key: 'Mod-b',
              run(view) {
                const { from, to } = view.state.selection.main;
                const sel = view.state.sliceDoc(from, to) || 'жирный';
                view.dispatch({
                  changes: { from, to, insert: `**${sel}**` },
                  selection: { anchor: from + 2, head: from + 2 + sel.length },
                });
                return true;
              },
            },
            {
              key: 'Mod-i',
              run(view) {
                const { from, to } = view.state.selection.main;
                const sel = view.state.sliceDoc(from, to) || 'курсив';
                view.dispatch({
                  changes: { from, to, insert: `*${sel}*` },
                  selection: { anchor: from + 1, head: from + 1 + sel.length },
                });
                return true;
              },
            },
          ]),
          domHandlers,
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !suppressChangeRef.current) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
        ],
      });

      const view = new EditorView({ state, parent: host });
      viewRef.current = view;

      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // Recreate editor state cleanly when switching noteId
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [noteId, readOnly]);

    // Sync external value changes (e.g. checkbox toggle, attachment insert, revision restore)
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      if (current === value) return;
      suppressChangeRef.current = true;
      const sel = view.state.selection.main;
      const nextAnchor = Math.min(sel.anchor, value.length);
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        selection: { anchor: nextAnchor },
      });
      suppressChangeRef.current = false;
    }, [value]);

    return <div ref={containerRef} className="kontur-cm-host" />;
  }
);
