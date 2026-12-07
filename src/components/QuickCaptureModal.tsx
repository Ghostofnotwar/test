import { useEffect, useRef, useState } from 'react';
import {
  Folder,
  Globe,
  Loader2,
  Paperclip,
  Send,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { NOTE_TYPE_META, extractFirstUrl, formatBytes } from '../lib/format.ts';
import type {
  AttachmentRef,
  LinkPreview,
  NoteDetail,
  NoteType,
  TagStat,
} from '../lib/types.ts';
import { NoteTypeIcon } from './NoteTypeIcon.tsx';

interface Props {
  foldersFlat: string[];
  allTags: TagStat[];
  defaultFolder?: string;
  standalone?: boolean;
  onCreated: (note: NoteDetail) => void;
  onClose: () => void;
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const CAPTURE_TYPES: NoteType[] = ['note', 'link', 'book', 'video', 'quote'];

export function QuickCaptureModal({
  foldersFlat,
  allTags,
  defaultFolder = 'Входящие',
  standalone = false,
  onCreated,
  onClose,
  onToast,
}: Props) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [type, setType] = useState<NoteType>('note');
  const [folder, setFolder] = useState(
    foldersFlat.includes(defaultFolder) ? defaultFolder : foldersFlat[0] ?? ''
  );
  const [tagsText, setTagsText] = useState('');
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [fetchingPreview, setFetchingPreview] = useState(false);
  const [attachments, setAttachments] = useState<AttachmentRef[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    bodyRef.current?.focus();
    const unsub = window.konturDesktop?.onFocusQuickCapture?.(() => {
      bodyRef.current?.focus();
    });
    return () => unsub?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleFetchPreview = async (targetUrl: string) => {
    const clean = targetUrl.trim();
    if (!clean) return;
    const norm = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
    setFetchingPreview(true);
    try {
      const lp = await api.fetchLinkPreview(norm);
      setUrl(norm);
      setPreview(lp);
      if (!title.trim() && lp.title) {
        setTitle(lp.title.slice(0, 80));
      }
      if (/youtube\.com|youtu\.be|vimeo\.com/i.test(norm)) {
        setType('video');
      } else if (type === 'note') {
        setType('link');
      }
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setFetchingPreview(false);
    }
  };

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    try {
      const uploaded: AttachmentRef[] = [];
      for (const f of files) {
        uploaded.push(await api.uploadAttachment(f));
      }
      setAttachments((prev) => [...prev, ...uploaded]);
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async () => {
    if (saving) return;
    if (!title.trim() && !body.trim() && !url.trim() && attachments.length === 0) {
      onToast('Введите текст, ссылку или прикрепите файл', 'info');
      return;
    }

    setSaving(true);
    try {
      const parsedTags = tagsText
        .split(/[\s,]+/)
        .map((t) => t.trim().replace(/^#+/, '').toLowerCase())
        .filter(Boolean);

      const attLines = attachments.map((a) =>
        a.mime.startsWith('image/')
          ? `![${a.name}](/${a.path})`
          : `[📎 ${a.name}](/${a.path})`
      );
      const finalBody = [body.trim(), attLines.join('\n')].filter(Boolean).join('\n\n');

      const created = await api.createNote({
        title: title.trim() || undefined,
        body: finalBody,
        folder,
        type,
        tags: parsedTags,
        url: url.trim() || undefined,
        linkPreview: preview ?? undefined,
        attachments: attachments.length > 0 ? attachments : undefined,
      });

      onCreated(created);
      if (standalone && window.konturDesktop) {
        setTitle('');
        setBody('');
        setTagsText('');
        setUrl('');
        setPreview(null);
        setAttachments([]);
        await window.konturDesktop.closeQuickCapture(true);
      } else {
        onClose();
      }
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const detectedBodyUrl = !url ? extractFirstUrl(body) : null;

  const card = (
    <div
      className={`w-full flex flex-col overflow-hidden ${
        standalone
          ? 'h-full'
          : 'max-w-[610px] rounded-2xl border'
      }`}
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border-strong)',
        boxShadow: standalone ? 'none' : 'var(--shadow-lg)',
      }}
      onClick={(e) => e.stopPropagation()}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer?.files ?? []);
        if (files.length > 0) {
          e.preventDefault();
          handleFiles(files);
        }
      }}
    >
      <input
        ref={fileRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) handleFiles(files);
          e.target.value = '';
        }}
      />

      {/* Header */}
      <div
        className="px-4 py-2.5 border-b flex items-center justify-between gap-2"
        style={{ backgroundColor: 'var(--bg-sidebar)' }}
      >
        <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--ink)]">
          <Zap className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span>Быстрый захват</span>
          <span className="text-[11px] font-normal text-[var(--ink-muted)] hidden sm:inline">
            · сохранится как .md файл
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5">
            {CAPTURE_TYPES.map((ct) => {
              const active = type === ct;
              return (
                <button
                  key={ct}
                  type="button"
                  onClick={() => setType(ct)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--ink-muted)',
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  <NoteTypeIcon type={ct} className="w-3 h-3" />
                  <span className="hidden sm:inline">{NOTE_TYPE_META[ct].shortLabel}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)] cursor-pointer"
            title="Закрыть (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Inputs */}
      <div className="p-4 space-y-2.5 flex-1 overflow-y-auto">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') handleSubmit();
          }}
          placeholder="Заголовок (необязательно — возьмём из первой строки или URL)"
          className="w-full bg-transparent outline-none font-serif-editorial text-[19px] font-semibold text-[var(--ink)] placeholder:text-[var(--ink-muted)]/75"
        />

        <textarea
          ref={bodyRef}
          rows={standalone ? 7 : 5}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              handleSubmit();
            }
          }}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData?.files ?? []);
            if (files.length > 0) {
              e.preventDefault();
              handleFiles(files);
            }
          }}
          placeholder="Мысль, цитата, ссылка, список книг… Поддерживается Markdown, [[wiki-ссылки]] и #теги. Можно вставить скриншот по Ctrl+V."
          className="w-full bg-transparent outline-none resize-none text-[14px] leading-relaxed text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
        />

        {/* Auto-detected URL suggestion */}
        {detectedBodyUrl && (
          <div
            className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border text-[12px]"
            style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent-border)' }}
          >
            <span className="truncate font-mono-code text-[11px]">{detectedBodyUrl}</span>
            <button
              type="button"
              disabled={fetchingPreview}
              onClick={() => handleFetchPreview(detectedBodyUrl)}
              className="px-2.5 py-0.5 rounded-lg text-[11px] font-medium text-white shrink-0 cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              {fetchingPreview ? 'Загрузка…' : 'Извлечь превью'}
            </button>
          </div>
        )}

        {/* Optional direct URL row */}
        {(type === 'link' || type === 'video' || url) && (
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border bg-[var(--bg-editor)]">
            <Globe className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
            <input
              type="url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (!e.target.value.trim()) setPreview(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleFetchPreview(url);
                }
              }}
              placeholder="https://…"
              className="flex-1 min-w-0 bg-transparent text-[12.5px] outline-none"
            />
            <button
              type="button"
              disabled={fetchingPreview || !url.trim()}
              onClick={() => handleFetchPreview(url)}
              className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
            >
              {fetchingPreview ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Превью'}
            </button>
          </div>
        )}

        {/* Fetched preview summary */}
        {preview && (
          <div className="px-3 py-2 rounded-xl border bg-[var(--bg-list)] flex items-start justify-between gap-2 text-[12px]">
            <div className="min-w-0">
              <div className="text-[10.5px] font-mono-code text-[var(--ink-muted)]">
                {preview.domain}
              </div>
              <div className="font-medium text-[var(--ink)] truncate">{preview.title}</div>
              {preview.description && (
                <div className="text-[11.5px] text-[var(--ink-secondary)] line-clamp-1">
                  {preview.description}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Attachments chips */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {attachments.map((a) => (
              <span
                key={a.path}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11.5px] bg-[var(--bg-list)]"
              >
                <Paperclip className="w-3 h-3 text-[var(--accent)]" />
                <span className="truncate max-w-[160px]">{a.name}</span>
                <span className="font-mono-code text-[10px] text-[var(--ink-muted)]">
                  {formatBytes(a.size)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((x) => x.path !== a.path))
                  }
                  className="text-[var(--ink-muted)] hover:text-[var(--danger)]"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Tags input + quick existing chips */}
        <div className="space-y-1.5 pt-1">
          <input
            type="text"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') handleSubmit();
            }}
            placeholder="Теги через пробел или запятую: pkm, идеи, книги…"
            className="w-full px-2.5 py-1.5 rounded-lg border bg-[var(--bg-editor)] text-[12px] outline-none focus:border-[var(--accent)]"
          />
          {allTags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {allTags.slice(0, 7).map((tg) => (
                <button
                  key={tg.tag}
                  type="button"
                  onClick={() => {
                    const list = tagsText
                      .split(/[\s,]+/)
                      .map((x) => x.replace(/^#/, '').trim())
                      .filter(Boolean);
                    if (!list.includes(tg.tag)) {
                      setTagsText([...list, tg.tag].join(', '));
                    }
                  }}
                  className="px-1.5 py-0.5 rounded-full text-[10.5px] bg-[var(--bg-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                >
                  +#{tg.tag}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div
        className="px-4 py-2.5 border-t flex items-center justify-between gap-2"
        style={{ backgroundColor: 'var(--bg-sidebar)' }}
      >
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 px-2 py-1 rounded-lg border bg-[var(--bg-elevated)] text-[12px] cursor-pointer">
            <Folder className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
            <select
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              className="bg-transparent outline-none max-w-[140px] cursor-pointer"
            >
              <option value="">Корень</option>
              {foldersFlat.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[12px] text-[var(--ink-secondary)] cursor-pointer"
          >
            {uploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Paperclip className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Файл</span>
          </button>

          {type !== 'link' && type !== 'video' && !url && (
            <button
              type="button"
              onClick={() => setUrl('https://')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[12px] text-[var(--ink-secondary)] cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">URL</span>
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={handleSubmit}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-[12.5px] font-medium text-[#FCFBF8] disabled:opacity-50 cursor-pointer"
          style={{ backgroundColor: 'var(--accent)' }}
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          <span>Сохранить</span>
          <span className="text-[10px] font-mono-code opacity-80 hidden sm:inline">
            Ctrl+↵
          </span>
        </button>
      </div>
    </div>
  );

  if (standalone) return card;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-black/40 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      {card}
    </div>
  );
}
