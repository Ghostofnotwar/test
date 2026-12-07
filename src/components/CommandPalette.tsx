import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  HardDrive,
  Moon,
  Network,
  Plus,
  Search,
  Send,
  Sun,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatRelativeTime } from '../lib/format.ts';
import type { NoteSummary, ThemeMode } from '../lib/types.ts';
import { NoteTypeIcon } from './NoteTypeIcon.tsx';

interface Props {
  theme: ThemeMode;
  onSelectNote: (id: string) => void;
  onCreateNoteWithTitle: (title: string) => void;
  onOpenQuickCapture: () => void;
  onOpenGraph: () => void;
  onOpenTelegram: () => void;
  onOpenSettings: () => void;
  onCreateBackup: () => void;
  onToggleTheme: () => void;
  onClose: () => void;
}

export function CommandPalette({
  theme,
  onSelectNote,
  onCreateNoteWithTitle,
  onOpenQuickCapture,
  onOpenGraph,
  onOpenTelegram,
  onOpenSettings,
  onCreateBackup,
  onToggleTheme,
  onClose,
}: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<NoteSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      api
        .listNotes({ q: query.trim() || undefined, limit: 12 })
        .then((res) => {
          if (cancelled) return;
          setResults(res.items);
          setActiveIdx(0);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 90);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const actions = [
    {
      id: 'act-capture',
      label: 'Быстрая заметка',
      hint: 'Alt+N',
      icon: Plus,
      run: () => {
        onClose();
        onOpenQuickCapture();
      },
    },
    {
      id: 'act-graph',
      label: 'Открыть граф связей',
      hint: 'Граф',
      icon: Network,
      run: () => {
        onClose();
        onOpenGraph();
      },
    },
    {
      id: 'act-telegram',
      label: 'Импорт экспорта Telegram (JSON)',
      hint: 'Мастер',
      icon: Send,
      run: () => {
        onClose();
        onOpenTelegram();
      },
    },
    {
      id: 'act-backup',
      label: 'Создать резервную копию (ZIP) сейчас',
      hint: 'Бэкап',
      icon: Archive,
      run: () => {
        onClose();
        onCreateBackup();
      },
    },
    {
      id: 'act-settings',
      label: 'Хранилище, индекс SQLite FTS5 и настройки',
      hint: 'Диск',
      icon: HardDrive,
      run: () => {
        onClose();
        onOpenSettings();
      },
    },
    {
      id: 'act-theme',
      label: theme === 'light' ? 'Переключить на тёмную тему «Ноктюрн»' : 'Переключить на светлую тему «Бумага»',
      hint: 'Тема',
      icon: theme === 'light' ? Moon : Sun,
      run: () => {
        onToggleTheme();
        onClose();
      },
    },
  ];

  const qTrim = query.trim();
  const visibleActions = qTrim
    ? actions.filter((a) => a.label.toLowerCase().includes(qTrim.toLowerCase()))
    : actions;

  const canCreate = qTrim.length >= 2 && !results.some((r) => r.title.toLowerCase() === qTrim.toLowerCase());
  const totalRows = results.length + (canCreate ? 1 : 0) + visibleActions.length;

  const triggerIndex = (idx: number) => {
    if (idx < results.length) {
      onSelectNote(results[idx].id);
      onClose();
      return;
    }
    let cursor = results.length;
    if (canCreate) {
      if (idx === cursor) {
        onCreateNoteWithTitle(qTrim);
        onClose();
        return;
      }
      cursor++;
    }
    const act = visibleActions[idx - cursor];
    if (act) act.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[11vh] bg-black/40 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border overflow-hidden flex flex-col max-h-[72vh]"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-lg)',
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIdx((i) => (totalRows > 0 ? (i + 1) % totalRows : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIdx((i) => (totalRows > 0 ? (i - 1 + totalRows) % totalRows : 0));
          } else if (e.key === 'Enter' && totalRows > 0) {
            e.preventDefault();
            triggerIndex(activeIdx);
          }
        }}
      >
        <div className="px-4 h-12 border-b flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Полнотекстовый поиск SQLite FTS5 или команда…"
            className="flex-1 bg-transparent outline-none text-[14px] text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="kontur-kbd">Esc</kbd>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-2">
          {/* Notes results */}
          {results.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                {qTrim ? `Заметки (${results.length})` : 'Недавние заметки'}
              </div>
              {results.map((r, i) => {
                const selected = activeIdx === i;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onMouseEnter={() => setActiveIdx(i)}
                    onClick={() => triggerIndex(i)}
                    className="w-full text-left px-3 py-2 rounded-xl flex flex-col gap-0.5 transition-colors cursor-pointer"
                    style={{
                      backgroundColor: selected ? 'var(--accent-soft)' : 'transparent',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <NoteTypeIcon type={r.type} className="w-3.5 h-3.5 shrink-0" colored />
                      <span
                        className="text-[13px] font-medium truncate flex-1"
                        style={{ color: selected ? 'var(--accent)' : 'var(--ink)' }}
                      >
                        {r.title}
                      </span>
                      <span className="text-[11px] text-[var(--ink-muted)] shrink-0">
                        {r.folder || 'Корень'} · {formatRelativeTime(r.updatedAt)}
                      </span>
                    </div>
                    {r.searchSnippet && (
                      <div
                        className="kontur-snippet pl-5.5 text-[11.5px] text-[var(--ink-secondary)] line-clamp-1"
                        dangerouslySetInnerHTML={{ __html: r.searchSnippet }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Create note shortcut */}
          {canCreate && (
            <button
              type="button"
              onMouseEnter={() => setActiveIdx(results.length)}
              onClick={() => triggerIndex(results.length)}
              className="w-full text-left px-3 py-2 rounded-xl flex items-center gap-2 text-[13px] cursor-pointer"
              style={{
                backgroundColor:
                  activeIdx === results.length ? 'var(--accent-soft)' : 'transparent',
                color: 'var(--accent)',
              }}
            >
              <Plus className="w-4 h-4" />
              <span>
                Создать заметку <b>«{qTrim}»</b>
              </span>
            </button>
          )}

          {/* Quick commands */}
          {visibleActions.length > 0 && (
            <div>
              <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                Команды
              </div>
              {visibleActions.map((act, idx) => {
                const absIdx = results.length + (canCreate ? 1 : 0) + idx;
                const selected = activeIdx === absIdx;
                return (
                  <button
                    key={act.id}
                    type="button"
                    onMouseEnter={() => setActiveIdx(absIdx)}
                    onClick={() => triggerIndex(absIdx)}
                    className="w-full text-left px-3 py-2 rounded-xl flex items-center gap-2.5 text-[13px] cursor-pointer"
                    style={{
                      backgroundColor: selected ? 'var(--accent-soft)' : 'transparent',
                      color: selected ? 'var(--accent)' : 'var(--ink)',
                    }}
                  >
                    <act.icon className="w-4 h-4 opacity-75 shrink-0" />
                    <span className="flex-1 truncate">{act.label}</span>
                    <span className="text-[11px] font-mono-code text-[var(--ink-muted)]">
                      {act.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {!loading && totalRows === 0 && (
            <div className="py-8 text-center text-[13px] text-[var(--ink-muted)]">
              Совпадений не найдено
            </div>
          )}
        </div>

        <div
          className="px-4 py-2 border-t flex items-center justify-between text-[11px] text-[var(--ink-muted)]"
          style={{ backgroundColor: 'var(--bg-list)' }}
        >
          <span>Индекс SQLite FTS5 · ранжирование BM25</span>
          <span className="flex items-center gap-2 font-mono-code">
            <span>↑↓ выбор</span>
            <span>↵ открыть</span>
          </span>
        </div>
      </div>
    </div>
  );
}
