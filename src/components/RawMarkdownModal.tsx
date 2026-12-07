import { useState } from 'react';
import { Check, Copy, Download, FileCode2, X } from 'lucide-react';
import type { NoteDetail } from '../lib/types.ts';

export function RawMarkdownModal({
  note,
  onClose,
}: {
  note: NoteDetail;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(note.rawMarkdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[84vh] rounded-2xl border flex flex-col overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-lg)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <FileCode2 className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <span className="text-[13px] font-semibold">Исходный файл Markdown + YAML</span>
            <span className="text-[11.5px] font-mono-code text-[var(--ink-muted)] truncate">
              vault/{note.path}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[12px] hover:bg-[var(--bg-subtle)]"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[var(--accent)]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Скопировано' : 'Копировать'}
            </button>
            <a
              href={`/api/notes/${encodeURIComponent(note.id)}/export`}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[12px] hover:bg-[var(--bg-subtle)]"
            >
              <Download className="w-3.5 h-3.5" />
              Скачать .md
            </a>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <pre
          className="flex-1 overflow-auto p-4 text-[12.5px] leading-relaxed font-mono-code m-0 whitespace-pre-wrap break-words"
          style={{ backgroundColor: 'var(--code-bg)', color: 'var(--ink)' }}
        >
          {note.rawMarkdown}
        </pre>
      </div>
    </div>
  );
}
