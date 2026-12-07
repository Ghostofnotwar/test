import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastItem {
  id: number;
  message: string;
  kind?: 'success' | 'error' | 'info';
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[90] flex flex-col gap-2 max-w-sm pointer-events-none">
      {toasts.map((t) => {
        const Icon =
          t.kind === 'error' ? AlertCircle : t.kind === 'info' ? Info : CheckCircle2;
        const iconColor =
          t.kind === 'error'
            ? 'var(--danger)'
            : t.kind === 'info'
              ? 'var(--ink-secondary)'
              : 'var(--accent)';
        return (
          <div
            key={t.id}
            className="pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border text-[13px] leading-snug"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: t.kind === 'error' ? 'var(--danger)' : 'var(--border-strong)',
              boxShadow: 'var(--shadow-md)',
              color: 'var(--ink)',
            }}
          >
            <Icon className="w-4 h-4 shrink-0" style={{ color: iconColor }} />
            <span className="flex-1">{t.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              className="p-0.5 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
              aria-label="Закрыть"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
