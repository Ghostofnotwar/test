import { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Hash,
  Link2,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import type { NoteDetail, NoteTitleItem, ThemeMode } from '../lib/types.ts';
import { LocalGraph } from './LocalGraph.tsx';
import { NoteTypeIcon } from './NoteTypeIcon.tsx';

const LABEL_SUGGESTIONS = ['связано', 'развивает', 'источник', 'опирается на', 'контраргумент'];

interface Props {
  note: NoteDetail;
  allTitles: NoteTitleItem[];
  theme: ThemeMode;
  graphRefreshKey: number;
  onSelectNote: (id: string) => void;
  onFollowWikiLink: (title: string) => void;
  onAddManualLink: (target: string, label?: string) => Promise<void>;
  onRemoveManualLink: (target: string) => Promise<void>;
  onExpandFullGraph: (centerId: string) => void;
  onClose: () => void;
}

export function ConnectionsPanel({
  note,
  allTitles,
  theme,
  graphRefreshKey,
  onSelectNote,
  onFollowWikiLink,
  onAddManualLink,
  onRemoveManualLink,
  onExpandFullGraph,
  onClose,
}: Props) {
  const [addingLink, setAddingLink] = useState(false);
  const [linkQuery, setLinkQuery] = useState('');
  const [linkLabel, setLinkLabel] = useState('связано');
  const [busy, setBusy] = useState(false);

  const candidates = useMemo(() => {
    const existing = new Set([
      note.id,
      ...note.manualLinks.map((m) => m.target.toLowerCase()),
    ]);
    const q = linkQuery.trim().toLowerCase();
    return allTitles
      .filter(
        (t) =>
          t.id !== note.id &&
          !existing.has(t.title.toLowerCase()) &&
          (!q || t.title.toLowerCase().includes(q) || t.folder.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [allTitles, note.id, note.manualLinks, linkQuery]);

  const wikiOutgoing = note.outgoingLinks.filter((l) => l.kind === 'wiki');
  const replyOutgoing = note.outgoingLinks.filter((l) => l.kind === 'reply');

  const handlePickManual = async (targetTitle: string) => {
    setBusy(true);
    try {
      await onAddManualLink(targetTitle, linkLabel.trim() || undefined);
      setLinkQuery('');
      setAddingLink(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside
      className="w-[286px] shrink-0 h-full flex flex-col border-l overflow-hidden"
      style={{ backgroundColor: 'var(--bg-list)', borderColor: 'var(--border)' }}
    >
      <div className="px-3.5 h-12 border-b flex items-center justify-between shrink-0">
        <span className="text-[12.5px] font-semibold text-[var(--ink)] flex items-center gap-1.5">
          <Link2 className="w-3.5 h-3.5 text-[var(--accent)]" />
          Связи заметки
        </span>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
          title="Скрыть панель связей"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* Compact local neighborhood graph */}
        <LocalGraph
          noteId={note.id}
          theme={theme}
          refreshKey={graphRefreshKey}
          onSelectNote={onSelectNote}
          onExpandFullGraph={onExpandFullGraph}
        />

        {/* Backlinks */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)] px-0.5">
            <span className="flex items-center gap-1">
              <ArrowDownLeft className="w-3 h-3" />
              Обратные ссылки
            </span>
            <span className="font-mono-code">{note.backlinks.length}</span>
          </div>
          {note.backlinks.length === 0 ? (
            <p className="text-[12px] text-[var(--ink-muted)] px-1 py-1">
              Пока ни одна заметка не ссылается сюда.
            </p>
          ) : (
            <div className="space-y-1.5">
              {note.backlinks.map((bl, idx) => (
                <button
                  key={`${bl.noteId}-${bl.kind}-${idx}`}
                  type="button"
                  onClick={() => bl.noteId && onSelectNote(bl.noteId)}
                  className="w-full text-left p-2.5 rounded-xl border hover:border-[var(--accent-border)] transition-colors cursor-pointer"
                  style={{ backgroundColor: 'var(--bg-elevated)' }}
                >
                  <div className="flex items-center gap-1.5">
                    {bl.type && <NoteTypeIcon type={bl.type} className="w-3 h-3 shrink-0" colored />}
                    <span className="text-[12.5px] font-medium text-[var(--ink)] truncate flex-1">
                      {bl.title}
                    </span>
                    <span className="text-[10px] font-mono-code text-[var(--ink-muted)] shrink-0">
                      {bl.kind === 'manual'
                        ? bl.label || 'ручная'
                        : bl.kind === 'reply'
                          ? 'ответ'
                          : 'wiki'}
                    </span>
                  </div>
                  {bl.context && (
                    <p className="mt-1 text-[11.5px] leading-snug text-[var(--ink-secondary)] line-clamp-2">
                      {bl.context}
                    </p>
                  )}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Manual semantic links */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)] px-0.5">
            <span className="flex items-center gap-1">
              <Sparkles className="w-3 h-3" />
              Ручные связи
            </span>
            <button
              type="button"
              onClick={() => setAddingLink((v) => !v)}
              className="flex items-center gap-0.5 text-[11px] font-medium normal-case tracking-normal text-[var(--accent)] hover:underline cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Добавить
            </button>
          </div>

          {addingLink && (
            <div
              className="p-2.5 rounded-xl border space-y-2"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--accent-border)' }}
            >
              <input
                type="text"
                value={linkQuery}
                onChange={(e) => setLinkQuery(e.target.value)}
                placeholder="Найти заметку…"
                autoFocus
                className="w-full px-2 py-1 rounded-lg border text-[12px] bg-[var(--bg-editor)] outline-none focus:border-[var(--accent)]"
              />
              <div className="flex flex-wrap gap-1">
                {LABEL_SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setLinkLabel(s)}
                    className="px-1.5 py-0.5 rounded text-[10px] cursor-pointer"
                    style={{
                      backgroundColor: linkLabel === s ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      color: linkLabel === s ? 'var(--accent)' : 'var(--ink-muted)',
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <div className="max-h-36 overflow-y-auto space-y-0.5 pt-0.5">
                {candidates.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    disabled={busy}
                    onClick={() => handlePickManual(c.title)}
                    className="w-full text-left flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[12px] cursor-pointer"
                  >
                    <NoteTypeIcon type={c.type} className="w-3 h-3 shrink-0" colored />
                    <span className="truncate flex-1 text-[var(--ink)]">{c.title}</span>
                  </button>
                ))}
                {candidates.length === 0 && (
                  <div className="text-[11px] text-[var(--ink-muted)] px-1 py-1">
                    Нет подходящих заметок
                  </div>
                )}
              </div>
            </div>
          )}

          {note.manualLinks.length === 0 && !addingLink ? (
            <p className="text-[12px] text-[var(--ink-muted)] px-1">
              Явных связей в YAML нет.
            </p>
          ) : (
            <div className="space-y-1">
              {note.manualLinks.map((ml) => {
                const resolved = note.outgoingLinks.find(
                  (o) => o.kind === 'manual' && o.title.toLowerCase() === ml.target.toLowerCase()
                );
                return (
                  <div
                    key={ml.target}
                    className="group flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px]"
                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        resolved?.noteId
                          ? onSelectNote(resolved.noteId)
                          : onFollowWikiLink(ml.target)
                      }
                      className="flex-1 min-w-0 text-left truncate text-[var(--ink)] hover:text-[var(--accent)] cursor-pointer"
                    >
                      {ml.target}
                    </button>
                    {ml.label && (
                      <span
                        className="px-1.5 py-0.2 rounded text-[10px] shrink-0"
                        style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--ink-secondary)' }}
                      >
                        {ml.label}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveManualLink(ml.target)}
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--danger-soft)] text-[var(--ink-muted)] hover:text-[var(--danger)] transition-opacity cursor-pointer"
                      title="Удалить связь"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Outgoing [[wiki-links]] and Telegram replies */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)] px-0.5">
            <span className="flex items-center gap-1">
              <ArrowUpRight className="w-3 h-3" />
              Исходящие [[ссылки]]
            </span>
            <span className="font-mono-code">{wikiOutgoing.length + replyOutgoing.length}</span>
          </div>
          {wikiOutgoing.length + replyOutgoing.length === 0 ? (
            <p className="text-[12px] text-[var(--ink-muted)] px-1">
              Введите <code className="font-mono-code text-[11px]">[[</code> в тексте, чтобы связать заметку.
            </p>
          ) : (
            <div className="space-y-1">
              {[...replyOutgoing, ...wikiOutgoing].map((ol, i) => (
                <button
                  key={`${ol.title}-${ol.kind}-${i}`}
                  type="button"
                  onClick={() =>
                    ol.noteId ? onSelectNote(ol.noteId) : onFollowWikiLink(ol.title)
                  }
                  className="w-full text-left flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[12px] transition-colors cursor-pointer"
                >
                  {ol.type ? (
                    <NoteTypeIcon type={ol.type} className="w-3 h-3 shrink-0" colored />
                  ) : (
                    <Plus className="w-3 h-3 shrink-0 text-[var(--ink-muted)]" />
                  )}
                  <span
                    className="truncate flex-1"
                    style={{
                      color: ol.noteId ? 'var(--ink)' : 'var(--ink-muted)',
                      fontStyle: ol.noteId ? 'normal' : 'italic',
                    }}
                  >
                    {ol.title}
                  </span>
                  {ol.kind === 'reply' ? (
                    <span className="text-[10px] font-mono-code text-[#2D779B]">ответ</span>
                  ) : !ol.noteId ? (
                    <span className="text-[10px] text-[var(--accent)]">создать</span>
                  ) : null}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Shared tags neighbors */}
        {note.sharedTagNeighbors.length > 0 && (
          <section className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)] px-0.5">
              <span className="flex items-center gap-1">
                <Hash className="w-3 h-3" />
                Похожие по тегам
              </span>
              <span className="font-mono-code">{note.sharedTagNeighbors.length}</span>
            </div>
            <div className="space-y-1">
              {note.sharedTagNeighbors.slice(0, 8).map((sn) => (
                <button
                  key={sn.noteId}
                  type="button"
                  onClick={() => onSelectNote(sn.noteId)}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-[12px]">
                    <NoteTypeIcon type={sn.type} className="w-3 h-3 shrink-0" colored />
                    <span className="truncate flex-1 text-[var(--ink)]">{sn.title}</span>
                  </div>
                  <div className="flex flex-wrap gap-1 mt-1 pl-4">
                    {sn.sharedTags.slice(0, 4).map((t) => (
                      <span
                        key={t}
                        className="text-[10px] px-1.5 rounded"
                        style={{ backgroundColor: 'var(--tag-bg)', color: 'var(--tag-ink)' }}
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </aside>
  );
}
