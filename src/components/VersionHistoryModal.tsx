import { useEffect, useState } from 'react';
import { History, RotateCcw, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatBytes, formatFullDateTime } from '../lib/format.ts';
import type { NoteRevision } from '../lib/types.ts';

export function VersionHistoryModal({
  noteId,
  noteTitle,
  onRestore,
  onClose,
}: {
  noteId: string;
  noteTitle: string;
  onRestore: (revId: string) => Promise<void>;
  onClose: () => void;
}) {
  const [revisions, setRevisions] = useState<NoteRevision[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [content, setContent] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    setLoading(true);
    api
      .listRevisions(noteId)
      .then((res) => {
        setRevisions(res.items);
        if (res.items.length > 0) setSelectedId(res.items[0].id);
      })
      .finally(() => setLoading(false));
  }, [noteId]);

  useEffect(() => {
    if (!selectedId) {
      setContent('');
      return;
    }
    api.getRevision(noteId, selectedId).then((res) => setContent(res.content));
  }, [noteId, selectedId]);

  const handleRestore = async () => {
    if (!selectedId) return;
    setRestoring(true);
    try {
      await onRestore(selectedId);
      onClose();
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl h-[78vh] rounded-2xl border flex flex-col overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-lg)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-[var(--accent)]" />
            <span className="text-[13.5px] font-semibold">История версий</span>
            <span className="text-[12.5px] text-[var(--ink-muted)] truncate">
              · {noteTitle}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading ? (
          <div className="flex-1 flex items-center justify-center text-[13px] text-[var(--ink-muted)]">
            Загрузка снимков…
          </div>
        ) : revisions.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-1.5 text-center p-6">
            <div className="text-[14px] font-medium">Сохранённых снимков пока нет</div>
            <p className="text-[12.5px] text-[var(--ink-muted)] max-w-sm">
              Снимки автоматически создаются в <code>vault/.kontur/history/</code> при
              редактировании заметки.
            </p>
          </div>
        ) : (
          <div className="flex-1 flex min-h-0">
            <div className="w-64 border-r overflow-y-auto p-2 space-y-1 bg-[var(--bg-list)]">
              {revisions.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className="w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer"
                  style={{
                    backgroundColor:
                      selectedId === r.id ? 'var(--bg-elevated)' : 'transparent',
                    borderColor:
                      selectedId === r.id ? 'var(--accent-border)' : 'transparent',
                  }}
                >
                  <div className="text-[12px] font-medium text-[var(--ink)]">
                    {formatFullDateTime(r.createdAt)}
                  </div>
                  <div className="text-[10.5px] font-mono-code text-[var(--ink-muted)] mt-0.5">
                    {formatBytes(r.sizeBytes)}
                  </div>
                  <div className="text-[11px] text-[var(--ink-secondary)] line-clamp-2 mt-1">
                    {r.excerpt}
                  </div>
                </button>
              ))}
            </div>
            <div className="flex-1 flex flex-col min-w-0">
              <pre
                className="flex-1 overflow-auto p-4 text-[12px] leading-relaxed font-mono-code m-0 whitespace-pre-wrap break-words"
                style={{ backgroundColor: 'var(--code-bg)', color: 'var(--ink)' }}
              >
                {content}
              </pre>
              <div className="px-4 py-2.5 border-t flex items-center justify-between text-[12px]">
                <span className="text-[var(--ink-muted)]">
                  Текущая версия сохранится перед откатом.
                </span>
                <button
                  type="button"
                  disabled={!selectedId || restoring}
                  onClick={handleRestore}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-white font-medium disabled:opacity-50 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {restoring ? 'Восстановление…' : 'Восстановить эту версию'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
