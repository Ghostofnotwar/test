import { useState } from 'react';
import {
  ArrowDownUp,
  CornerDownLeft,
  Link2,
  Paperclip,
  Pin,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  NOTE_TYPE_META,
  formatRelativeTime,
  pluralRu,
} from '../lib/format.ts';
import type { NoteSummary, NoteType } from '../lib/types.ts';
import { NoteTypeIcon } from './NoteTypeIcon.tsx';

type SortOption = 'updated_desc' | 'updated_asc' | 'created_desc' | 'created_asc' | 'title_asc';

interface Props {
  heading: string;
  notes: NoteSummary[];
  loading: boolean;
  activeNoteId: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  typeFilter: NoteType | 'all';
  onTypeFilterChange: (t: NoteType | 'all') => void;
  sort: SortOption;
  onSortChange: (s: SortOption) => void;
  hasActiveFilter: boolean;
  onClearFilter: () => void;
  onSelectNote: (id: string) => void;
  onCreateBlankNote: () => void;
  onQuickStreamSend: (text: string) => Promise<void>;
  targetFolderLabel: string;
}

export function NoteList({
  heading,
  notes,
  loading,
  activeNoteId,
  searchQuery,
  onSearchChange,
  typeFilter,
  onTypeFilterChange,
  sort,
  onSortChange,
  hasActiveFilter,
  onClearFilter,
  onSelectNote,
  onCreateBlankNote,
  onQuickStreamSend,
  targetFolderLabel,
}: Props) {
  const [streamText, setStreamText] = useState('');
  const [sending, setSending] = useState(false);

  const handleSend = async () => {
    const trimmed = streamText.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      await onQuickStreamSend(trimmed);
      setStreamText('');
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      className="w-[300px] lg:w-[316px] shrink-0 h-full flex flex-col border-r"
      style={{ backgroundColor: 'var(--bg-list)', borderColor: 'var(--border)' }}
    >
      {/* Header */}
      <div className="px-3.5 pt-3.5 pb-2.5 border-b space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-[14.5px] font-semibold tracking-tight text-[var(--ink)] truncate">
              {heading}
            </h1>
            <div className="text-[11px] text-[var(--ink-muted)] flex items-center gap-1.5">
              <span>{pluralRu(notes.length, 'заметка', 'заметки', 'заметок')}</span>
              {hasActiveFilter && (
                <>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={onClearFilter}
                    className="text-[var(--accent)] hover:underline"
                  >
                    Сбросить
                  </button>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onCreateBlankNote}
            className="p-1.5 rounded-lg border hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink)] transition-colors cursor-pointer"
            style={{ backgroundColor: 'var(--bg-elevated)' }}
            title="Создать пустую заметку"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        {/* Search input */}
        <div
          className="flex items-center gap-1.5 px-2.5 h-8 rounded-lg border focus-within:border-[var(--accent)] transition-colors"
          style={{ backgroundColor: 'var(--bg-elevated)' }}
        >
          <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Фильтр и поиск по тексту…"
            className="flex-1 min-w-0 bg-transparent text-[12.5px] outline-none text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Type & Sort compact bar */}
        <div className="flex items-center justify-between gap-2 text-[11.5px]">
          <div className="flex items-center gap-0.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => onTypeFilterChange('all')}
              className="px-2 py-0.5 rounded-md transition-colors cursor-pointer"
              style={{
                backgroundColor: typeFilter === 'all' ? 'var(--accent-soft)' : 'transparent',
                color: typeFilter === 'all' ? 'var(--accent)' : 'var(--ink-muted)',
                fontWeight: typeFilter === 'all' ? 500 : 400,
              }}
            >
              Все
            </button>
            {(['note', 'link', 'book', 'video', 'quote', 'telegram'] as NoteType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onTypeFilterChange(typeFilter === t ? 'all' : t)}
                className="p-1 rounded-md transition-colors cursor-pointer"
                style={{
                  backgroundColor: typeFilter === t ? 'var(--accent-soft)' : 'transparent',
                  color: typeFilter === t ? 'var(--accent)' : 'var(--ink-muted)',
                }}
                title={NOTE_TYPE_META[t].label}
              >
                <NoteTypeIcon type={t} className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1 text-[var(--ink-muted)] shrink-0 cursor-pointer">
            <ArrowDownUp className="w-3 h-3" />
            <select
              value={sort}
              onChange={(e) => onSortChange(e.target.value as SortOption)}
              className="bg-transparent outline-none text-[11px] text-[var(--ink-secondary)] cursor-pointer max-w-[82px]"
              aria-label="Сортировка заметок"
            >
              <option value="updated_desc">Изменённые</option>
              <option value="created_desc">Новые</option>
              <option value="created_asc">Старые</option>
              <option value="title_asc">По алфавиту</option>
            </select>
          </label>
        </div>
      </div>

      {/* Note cards list */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
        {loading && notes.length === 0 ? (
          <div className="p-6 text-center text-[12.5px] text-[var(--ink-muted)]">
            Загрузка заметок…
          </div>
        ) : notes.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <div className="text-[13px] font-medium text-[var(--ink-secondary)]">
              Ничего не найдено
            </div>
            <p className="text-[12px] text-[var(--ink-muted)]">
              {searchQuery
                ? 'Попробуйте другой поисковый запрос или очистите фильтры.'
                : 'Напишите первую мысль в поле ниже или нажмите «+».'}
            </p>
          </div>
        ) : (
          notes.map((n) => {
            const active = n.id === activeNoteId;
            const linkTotal = n.outgoingCount + n.incomingCount;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => onSelectNote(n.id)}
                className="w-full text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer group relative"
                style={{
                  backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                  borderColor: active ? 'var(--accent-border)' : 'transparent',
                  boxShadow: active ? 'var(--shadow-sm)' : 'none',
                }}
              >
                {active && (
                  <span
                    className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                )}
                <div className="flex items-start gap-1.5">
                  <span className="mt-0.5 shrink-0 opacity-85">
                    <NoteTypeIcon type={n.type} className="w-3.5 h-3.5" colored />
                  </span>
                  <span className="text-[13.25px] font-medium leading-snug text-[var(--ink)] line-clamp-2 flex-1">
                    {n.title}
                  </span>
                  {n.pinned && (
                    <Pin className="w-3 h-3 shrink-0 mt-0.5 text-[var(--accent)]" />
                  )}
                </div>

                {n.searchSnippet ? (
                  <div
                    className="kontur-snippet mt-1 text-[12px] leading-relaxed text-[var(--ink-secondary)] line-clamp-2"
                    dangerouslySetInnerHTML={{ __html: n.searchSnippet }}
                  />
                ) : n.excerpt ? (
                  <p className="mt-1 text-[12px] leading-relaxed text-[var(--ink-secondary)] line-clamp-2">
                    {n.excerpt}
                  </p>
                ) : null}

                <div className="mt-2 flex items-center justify-between gap-2 text-[10.5px] text-[var(--ink-muted)]">
                  <div className="flex items-center gap-1.5 min-w-0 truncate">
                    <span className="shrink-0">{formatRelativeTime(n.updatedAt)}</span>
                    {n.folder && (
                      <>
                        <span className="opacity-45">·</span>
                        <span className="truncate">{n.folder.split('/').pop()}</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 font-mono-code">
                    {n.attachmentsCount > 0 && (
                      <span className="inline-flex items-center gap-0.5" title="Вложения">
                        <Paperclip className="w-2.5 h-2.5" />
                        {n.attachmentsCount}
                      </span>
                    )}
                    {linkTotal > 0 && (
                      <span
                        className="inline-flex items-center gap-0.5 text-[var(--accent)]"
                        title={`Связей: ${n.outgoingCount} исх. / ${n.incomingCount} вх.`}
                      >
                        <Link2 className="w-2.5 h-2.5" />
                        {linkTotal}
                      </span>
                    )}
                  </div>
                </div>

                {n.tags.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {n.tags.slice(0, 3).map((tg) => (
                      <span
                        key={tg}
                        className="px-1.5 py-0.2 rounded text-[10px]"
                        style={{
                          backgroundColor: active ? 'var(--tag-bg)' : 'var(--bg-subtle)',
                          color: active ? 'var(--tag-ink)' : 'var(--ink-muted)',
                        }}
                      >
                        #{tg}
                      </span>
                    ))}
                    {n.tags.length > 3 && (
                      <span className="text-[10px] text-[var(--ink-muted)]">
                        +{n.tags.length - 3}
                      </span>
                    )}
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>

      {/* Telegram Saved-Messages style instant capture footer */}
      <div
        className="p-2.5 border-t"
        style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border)' }}
      >
        <div
          className="flex items-end gap-1.5 px-2.5 py-1.5 rounded-xl border focus-within:border-[var(--accent)] transition-colors"
          style={{ backgroundColor: 'var(--bg-elevated)' }}
        >
          <textarea
            rows={1}
            value={streamText}
            onChange={(e) => setStreamText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={`Быстро в «${targetFolderLabel}»…`}
            className="flex-1 min-w-0 max-h-24 resize-none bg-transparent text-[12.5px] leading-snug py-0.5 outline-none text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
          />
          <button
            type="button"
            disabled={!streamText.trim() || sending}
            onClick={handleSend}
            className="p-1.5 rounded-lg text-white disabled:opacity-35 transition-opacity shrink-0 cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
            title="Отправить как .md заметку (Enter)"
          >
            <CornerDownLeft className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
}
