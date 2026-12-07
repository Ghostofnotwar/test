import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bold,
  Check,
  CheckSquare,
  Code,
  Columns2,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileCode2,
  FileText,
  Folder,
  Globe,
  Heading2,
  History,
  ImagePlus,
  Italic,
  Link,
  Link2,
  List,
  Loader2,
  Network,
  PanelLeft,
  PanelRight,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  Quote,
  RefreshCw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  NOTE_TYPE_META,
  formatBytes,
  formatFullDateTime,
  formatShortDate,
  pluralRu,
} from '../lib/format.ts';
import type {
  AttachmentRef,
  EditorMode,
  LinkPreview,
  NoteDetail,
  NoteTitleItem,
  NoteType,
  TagStat,
} from '../lib/types.ts';
import { CodeMirrorEditor, type CodeMirrorHandle } from './CodeMirrorEditor.tsx';
import { MarkdownPreview } from './MarkdownPreview.tsx';
import { NoteTypeIcon } from './NoteTypeIcon.tsx';
import { RawMarkdownModal } from './RawMarkdownModal.tsx';
import { VersionHistoryModal } from './VersionHistoryModal.tsx';

interface Props {
  note: NoteDetail;
  foldersFlat: string[];
  allTitles: NoteTitleItem[];
  allTags: TagStat[];
  editorMode: EditorMode;
  onChangeEditorMode: (m: EditorMode) => void;
  showList: boolean;
  onToggleList: () => void;
  showConnections: boolean;
  onToggleConnections: () => void;
  autoFetchLinkOnPaste: boolean;
  onSaveNote: (
    id: string,
    patch: {
      title?: string;
      body?: string;
      folder?: string;
      type?: NoteType;
      tags?: string[];
      pinned?: boolean;
      url?: string | null;
      linkPreview?: LinkPreview | null;
      attachments?: AttachmentRef[];
    }
  ) => Promise<NoteDetail>;
  onDeleteNote: (id: string) => Promise<void>;
  onFollowWikiLink: (title: string) => void;
  onClickTag: (tag: string) => void;
  onOpenInGraph: (noteId: string) => void;
  onRestoreRevision: (noteId: string, revId: string) => Promise<void>;
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function NoteEditor({
  note,
  foldersFlat,
  allTitles,
  allTags,
  editorMode,
  onChangeEditorMode,
  showList,
  onToggleList,
  showConnections,
  onToggleConnections,
  autoFetchLinkOnPaste,
  onSaveNote,
  onDeleteNote,
  onFollowWikiLink,
  onClickTag,
  onOpenInGraph,
  onRestoreRevision,
  onToast,
}: Props) {
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [tags, setTags] = useState<string[]>(note.tags);
  const [saveState, setSaveState] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved');

  // Tag adding
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');

  // Link attaching & editing
  const [addingUrl, setAddingUrl] = useState(false);
  const [urlDraft, setUrlDraft] = useState(note.url ?? '');
  const [fetchingPreview, setFetchingPreview] = useState(false);
  const [editingPreview, setEditingPreview] = useState(false);
  const [previewTitleDraft, setPreviewTitleDraft] = useState('');
  const [previewDescDraft, setPreviewDescDraft] = useState('');
  const [suggestedUrl, setSuggestedUrl] = useState<string | null>(null);

  // Modals & attachments
  const [uploading, setUploading] = useState(false);
  const [showRawModal, setShowRawModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);

  const cmRef = useRef<CodeMirrorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeIdRef = useRef(note.id);
  const draftRef = useRef({ title: note.title, body: note.body });

  // Sync state when switching to a different note or after revision restore
  useEffect(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    activeIdRef.current = note.id;
    setTitle(note.title);
    setBody(note.body);
    setTags(note.tags);
    setUrlDraft(note.url ?? '');
    setAddingUrl(false);
    setEditingPreview(false);
    setSuggestedUrl(null);
    setSaveState('saved');
    draftRef.current = { title: note.title, body: note.body };
  }, [note.id]);

  // Keep tags synced if inline #tags were updated after save
  useEffect(() => {
    setTags(note.tags);
  }, [note.tags]);

  // Sync body if externally restored (e.g. revision restore while staying on same note.id)
  const syncBodyFromExternal = useCallback(
    (nextBody: string, nextTitle: string) => {
      setBody(nextBody);
      setTitle(nextTitle);
      draftRef.current = { title: nextTitle, body: nextBody };
      setSaveState('saved');
    },
    []
  );

  const flushTextSave = useCallback(
    async (targetId: string, nextTitle: string, nextBody: string) => {
      setSaveState('saving');
      try {
        await onSaveNote(targetId, {
          title: nextTitle.trim() || 'Без названия',
          body: nextBody,
        });
        if (activeIdRef.current === targetId) {
          setSaveState('saved');
        }
      } catch (err) {
        if (activeIdRef.current === targetId) {
          setSaveState('error');
        }
        onToast((err as Error).message, 'error');
      }
    },
    [onSaveNote, onToast]
  );

  const scheduleSave = useCallback(
    (nextTitle: string, nextBody: string) => {
      draftRef.current = { title: nextTitle, body: nextBody };
      setSaveState('dirty');
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      const idSnapshot = note.id;
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        flushTextSave(idSnapshot, nextTitle, nextBody);
      }, 480);
    },
    [note.id, flushTextSave]
  );

  // Ctrl/Cmd+S force save immediately
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        flushTextSave(note.id, draftRef.current.title, draftRef.current.body);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [note.id, flushTextSave]);

  const handleTitleChange = (val: string) => {
    setTitle(val);
    scheduleSave(val, body);
  };

  const handleBodyChange = (val: string) => {
    setBody(val);
    scheduleSave(title, val);
  };

  const handleAddTag = async (raw: string) => {
    const clean = raw
      .trim()
      .replace(/^#+/, '')
      .toLowerCase()
      .replace(/\s+/g, '-');
    if (!clean) {
      setAddingTag(false);
      setTagDraft('');
      return;
    }
    if (tags.includes(clean)) {
      setTagDraft('');
      setAddingTag(false);
      return;
    }
    const next = [...tags, clean];
    setTags(next);
    setTagDraft('');
    setAddingTag(false);
    try {
      await onSaveNote(note.id, { tags: next });
    } catch (err) {
      onToast((err as Error).message, 'error');
    }
  };

  const handleRemoveTag = async (tagToRemove: string) => {
    const next = tags.filter((t) => t !== tagToRemove);
    setTags(next);
    try {
      await onSaveNote(note.id, { tags: next });
    } catch (err) {
      onToast((err as Error).message, 'error');
    }
  };

  const handleAttachUrl = async (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    setFetchingPreview(true);
    try {
      const preview = await api.fetchLinkPreview(normalized);
      await onSaveNote(note.id, {
        url: normalized,
        linkPreview: preview,
      });
      setUrlDraft(normalized);
      setAddingUrl(false);
      setSuggestedUrl(null);
      onToast(
        preview.offlineFallback
          ? 'Ссылка прикреплена (офлайн-превью — можно отредактировать)'
          : 'Превью ссылки извлечено и сохранено в YAML',
        preview.offlineFallback ? 'info' : 'success'
      );
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setFetchingPreview(false);
    }
  };

  const handleRemoveUrl = async () => {
    await onSaveNote(note.id, { url: null, linkPreview: null });
    setUrlDraft('');
    setEditingPreview(false);
    onToast('Ссылка откреплена', 'info');
  };

  const handleSaveEditedPreview = async () => {
    if (!note.url) return;
    const next: LinkPreview = {
      url: note.url,
      domain: note.linkPreview?.domain || new URL(note.url).hostname.replace(/^www\./, ''),
      siteName: note.linkPreview?.siteName,
      image: note.linkPreview?.image,
      title: previewTitleDraft.trim() || note.url,
      description: previewDescDraft.trim() || undefined,
      fetchedAt: new Date().toISOString(),
      offlineFallback: false,
    };
    await onSaveNote(note.id, { linkPreview: next });
    setEditingPreview(false);
    onToast('Карточка ссылки обновлена', 'success');
  };

  const handleUploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    try {
      const uploaded: AttachmentRef[] = [];
      for (const f of files) {
        const ref = await api.uploadAttachment(f);
        uploaded.push(ref);
      }
      const nextAtts = [...note.attachments, ...uploaded];
      const snippets = uploaded.map((a) =>
        a.mime.startsWith('image/')
          ? `![${a.name}](/${a.path})`
          : `[📎 ${a.name}](/${a.path})`
      );
      const inserted = snippets.join('\n');
      let nextBody = body;
      if (editorMode !== 'preview' && cmRef.current) {
        const docText = cmRef.current.insertText(`\n${inserted}\n`);
        nextBody = docText ?? `${body}\n${inserted}\n`;
        setBody(nextBody);
        draftRef.current = { title, body: nextBody };
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
      } else {
        nextBody = body.trimEnd() ? `${body.trimEnd()}\n\n${inserted}\n` : `${inserted}\n`;
        setBody(nextBody);
        draftRef.current = { title, body: nextBody };
      }
      await onSaveNote(note.id, {
        body: nextBody,
        attachments: nextAtts,
      });
      onToast(
        uploaded.length === 1
          ? `Файл «${uploaded[0].name}» сохранён в vault/attachments/`
          : `Загружено файлов: ${uploaded.length}`,
        'success'
      );
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveAttachment = async (attPath: string) => {
    const nextAtts = note.attachments.filter((a) => a.path !== attPath);
    await onSaveNote(note.id, { attachments: nextAtts });
    onToast('Вложение убрано из метаданных заметки', 'info');
  };

  const handleToggleCheckbox = (taskIndex: number) => {
    let seen = 0;
    const next = body.replace(/^(\s*[-*+]\s+\[)([ xX])(\])/gm, (full, pre: string, mark: string, post: string) => {
      if (seen++ === taskIndex) {
        return `${pre}${mark === ' ' ? 'x' : ' '}${post}`;
      }
      return full;
    });
    if (next !== body) {
      setBody(next);
      scheduleSave(title, next);
    }
  };

  const handlePasteUrlInEditor = (url: string) => {
    if (note.url) return;
    if (autoFetchLinkOnPaste) {
      handleAttachUrl(url);
    } else {
      setSuggestedUrl(url);
    }
  };

  const tagSuggestions = allTags
    .filter(
      (tg) =>
        !tags.includes(tg.tag) &&
        (!tagDraft.trim() || tg.tag.includes(tagDraft.trim().toLowerCase().replace(/^#/, '')))
    )
    .slice(0, 6);

  const totalLinks = note.outgoingLinks.length + note.backlinks.length;

  return (
    <main
      className="flex-1 min-w-0 h-full flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-editor)' }}
    >
      {/* Hidden file picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) handleUploadFiles(files);
          e.target.value = '';
        }}
      />

      {/* Slim top workspace toolbar */}
      <header
        className="h-12 px-3 border-b flex items-center justify-between gap-2 shrink-0"
        style={{ backgroundColor: 'var(--bg-editor)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={onToggleList}
            className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors cursor-pointer"
            title={showList ? 'Скрыть список (режим фокуса)' : 'Показать список заметок'}
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          {/* Folder selector pill */}
          <label
            className="flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[12px] text-[var(--ink-secondary)] cursor-pointer max-w-[175px]"
            title="Переместить .md файл в другую папку"
          >
            <Folder className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
            <select
              value={note.folder}
              onChange={(e) =>
                onSaveNote(note.id, { folder: e.target.value }).then(() =>
                  onToast(
                    e.target.value
                      ? `Перемещено в папку «${e.target.value}»`
                      : 'Перемещено в корень хранилища',
                    'info'
                  )
                )
              }
              className="bg-transparent outline-none truncate cursor-pointer text-[var(--ink-secondary)]"
            >
              <option value="">Корень</option>
              {foldersFlat.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>

          <span className="text-[var(--border-strong)] text-xs">/</span>

          {/* Content type selector */}
          <label className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[12px] text-[var(--ink-secondary)] cursor-pointer">
            <NoteTypeIcon type={note.type} className="w-3.5 h-3.5 shrink-0" colored />
            <select
              value={note.type}
              onChange={(e) => onSaveNote(note.id, { type: e.target.value as NoteType })}
              className="bg-transparent outline-none cursor-pointer text-[var(--ink-secondary)]"
            >
              {(Object.keys(NOTE_TYPE_META) as NoteType[]).map((k) => (
                <option key={k} value={k}>
                  {NOTE_TYPE_META[k].label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Center view mode segmented control */}
        <div
          className="hidden sm:flex items-center p-0.5 rounded-lg border text-[11.5px]"
          style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border)' }}
        >
          {(
            [
              ['edit', 'Редактор', Edit3],
              ['split', 'Сплит', Columns2],
              ['preview', 'Просмотр', Eye],
            ] as const
          ).map(([mode, label, Icon]) => {
            const active = editorMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeEditorMode(mode)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-all cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                  color: active ? 'var(--ink)' : 'var(--ink-muted)',
                  boxShadow: active ? 'var(--shadow-sm)' : 'none',
                }}
              >
                <Icon className="w-3 h-3" />
                <span className="hidden md:inline">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Right utility icons */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onChangeEditorMode(editorMode === 'preview' ? 'edit' : 'preview')}
            className="sm:hidden p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--accent)] cursor-pointer"
            title={editorMode === 'preview' ? 'Редактировать' : 'Просмотр'}
          >
            {editorMode === 'preview' ? (
              <Edit3 className="w-4 h-4" />
            ) : (
              <Eye className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSaveNote(note.id, { pinned: !note.pinned })}
            className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
            style={{ color: note.pinned ? 'var(--accent)' : 'var(--ink-muted)' }}
            title={note.pinned ? 'Открепить заметку' : 'Закрепить заметку'}
          >
            <Pin className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onOpenInGraph(note.id)}
            className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors cursor-pointer"
            title="Показать заметку на графе"
          >
            <Network className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowHistoryModal(true)}
            className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors cursor-pointer"
            title="История версий заметки"
          >
            <History className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowRawModal(true)}
            className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors cursor-pointer"
            title="Показать исходный .md с YAML frontmatter"
          >
            <FileCode2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (window.confirm(`Удалить заметку «${note.title}» (.md файл)?`)) {
                onDeleteNote(note.id);
              }
            }}
            className="p-1.5 rounded-lg hover:bg-[var(--danger-soft)] text-[var(--ink-muted)] hover:text-[var(--danger)] transition-colors cursor-pointer"
            title="Удалить заметку"
          >
            <Trash2 className="w-4 h-4" />
          </button>

          <span className="h-4 w-px bg-[var(--border)] mx-1" />

          <button
            type="button"
            onClick={onToggleConnections}
            className="flex items-center gap-1 px-2 py-1 rounded-lg border text-[11.5px] font-medium transition-colors cursor-pointer"
            style={{
              backgroundColor: showConnections ? 'var(--accent-soft)' : 'transparent',
              borderColor: showConnections ? 'var(--accent-border)' : 'var(--border)',
              color: showConnections ? 'var(--accent)' : 'var(--ink-secondary)',
            }}
            title="Панель связей и обратных ссылок"
          >
            <PanelRight className="w-3.5 h-3.5" />
            <span className="font-mono-code">{totalLinks}</span>
          </button>
        </div>
      </header>

      {/* Main writing/reading surface */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Document header + metadata */}
        <div
          className={`shrink-0 px-6 md:px-10 pt-6 pb-3 ${
            editorMode === 'split' ? 'max-w-full' : 'max-w-[820px] w-full mx-auto'
          }`}
        >
          {/* Telegram origin badge if migrated */}
          {note.source?.platform === 'telegram' && (
            <div className="mb-2 inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] bg-[var(--tag-bg)] text-[var(--tag-ink)]">
              <Send className="w-3 h-3" />
              <span>Telegram · {note.source.chat || 'Избранное'}</span>
              {note.source.originalDate && (
                <span className="opacity-75">· {formatShortDate(note.source.originalDate)}</span>
              )}
              {note.source.messageId && (
                <span className="font-mono-code opacity-65">#{note.source.messageId}</span>
              )}
              {note.source.forwardedFrom && (
                <span className="opacity-85">· от «{note.source.forwardedFrom}»</span>
              )}
            </div>
          )}

          {/* Editorial Serif Title */}
          <input
            type="text"
            value={title}
            onChange={(e) => handleTitleChange(e.target.value)}
            placeholder="Заголовок заметки…"
            className="w-full bg-transparent outline-none font-serif-editorial text-[26px] md:text-[30px] font-semibold tracking-tight leading-tight text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
          />

          {/* Compact inline tags & quick link attach */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {tags.map((tg) => (
              <span
                key={tg}
                className="group inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[12px] font-medium"
                style={{ backgroundColor: 'var(--tag-bg)', color: 'var(--tag-ink)' }}
              >
                <button
                  type="button"
                  onClick={() => onClickTag(tg)}
                  className="hover:underline cursor-pointer"
                >
                  #{tg}
                </button>
                <button
                  type="button"
                  onClick={() => handleRemoveTag(tg)}
                  className="opacity-55 hover:opacity-100 cursor-pointer"
                  aria-label={`Удалить тег ${tg}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}

            {addingTag ? (
              <div className="relative">
                <input
                  type="text"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      handleAddTag(tagDraft);
                    } else if (e.key === 'Escape') {
                      setAddingTag(false);
                      setTagDraft('');
                    }
                  }}
                  onBlur={() => setTimeout(() => handleAddTag(tagDraft), 140)}
                  autoFocus
                  placeholder="тег…"
                  className="w-28 px-2.5 py-0.5 rounded-full border text-[12px] bg-[var(--bg-elevated)] outline-none focus:border-[var(--accent)]"
                />
                {tagSuggestions.length > 0 && (
                  <div
                    className="absolute left-0 top-7 w-44 rounded-xl border p-1 z-30"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-strong)',
                      boxShadow: 'var(--shadow-md)',
                    }}
                  >
                    {tagSuggestions.map((s) => (
                      <button
                        key={s.tag}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleAddTag(s.tag);
                        }}
                        className="w-full text-left flex items-center justify-between px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[12px]"
                      >
                        <span>#{s.tag}</span>
                        <span className="text-[10.5px] font-mono-code text-[var(--ink-muted)]">
                          {s.count}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAddingTag(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] border border-dashed transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                тег
              </button>
            )}

            {!note.url && !addingUrl && (
              <button
                type="button"
                onClick={() => {
                  setUrlDraft('');
                  setAddingUrl(true);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] border border-dashed transition-colors cursor-pointer"
              >
                <Globe className="w-3 h-3" />
                ссылка
              </button>
            )}

            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] border border-dashed transition-colors cursor-pointer disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Paperclip className="w-3 h-3" />
              )}
              файл
            </button>
          </div>

          {/* Inline add URL input */}
          {addingUrl && (
            <div
              className="mt-3 flex items-center gap-2 p-2 rounded-xl border"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--accent-border)' }}
            >
              <Globe className="w-4 h-4 text-[var(--accent)] shrink-0 ml-1" />
              <input
                type="url"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAttachUrl(urlDraft);
                  if (e.key === 'Escape') setAddingUrl(false);
                }}
                autoFocus
                placeholder="https://example.com/article — извлечём заголовок и превью"
                className="flex-1 min-w-0 bg-transparent text-[13px] outline-none text-[var(--ink)]"
              />
              <button
                type="button"
                disabled={fetchingPreview || !urlDraft.trim()}
                onClick={() => handleAttachUrl(urlDraft)}
                className="px-3 py-1 rounded-lg text-[12px] font-medium text-white disabled:opacity-50 flex items-center gap-1 cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                {fetchingPreview && <Loader2 className="w-3 h-3 animate-spin" />}
                Прикрепить
              </button>
              <button
                type="button"
                onClick={() => setAddingUrl(false)}
                className="p-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Subtle URL paste suggestion banner */}
          {suggestedUrl && !note.url && !addingUrl && (
            <div
              className="mt-2.5 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border text-[12px]"
              style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent-border)' }}
            >
              <span className="truncate text-[var(--ink)]">
                Найдена ссылка <span className="font-mono-code text-[11px]">{suggestedUrl}</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleAttachUrl(suggestedUrl)}
                  disabled={fetchingPreview}
                  className="px-2.5 py-0.5 rounded-lg text-[11.5px] font-medium text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  {fetchingPreview ? 'Загрузка…' : 'Извлечь превью'}
                </button>
                <button
                  type="button"
                  onClick={() => setSuggestedUrl(null)}
                  className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Rich Link Preview Card */}
          {note.url && (
            <div
              className="mt-3 rounded-xl border overflow-hidden group"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
            >
              {editingPreview ? (
                <div className="p-3 space-y-2">
                  <input
                    type="text"
                    value={previewTitleDraft}
                    onChange={(e) => setPreviewTitleDraft(e.target.value)}
                    placeholder="Заголовок карточки ссылки"
                    className="w-full px-2.5 py-1.5 rounded-lg border text-[13px] bg-[var(--bg-editor)] outline-none focus:border-[var(--accent)]"
                  />
                  <textarea
                    rows={2}
                    value={previewDescDraft}
                    onChange={(e) => setPreviewDescDraft(e.target.value)}
                    placeholder="Краткое описание…"
                    className="w-full px-2.5 py-1.5 rounded-lg border text-[12px] bg-[var(--bg-editor)] outline-none focus:border-[var(--accent)] resize-none"
                  />
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingPreview(false)}
                      className="px-2.5 py-1 rounded-lg border text-[11.5px]"
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveEditedPreview}
                      className="px-3 py-1 rounded-lg text-[11.5px] font-medium text-white"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      Сохранить
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-stretch">
                  <a
                    href={note.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-w-0 p-3 flex items-start gap-3 hover:bg-[var(--bg-subtle)]/50 transition-colors"
                  >
                    <div
                      className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
                      style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      <Globe className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-mono-code text-[var(--ink-muted)]">
                        <span className="truncate">
                          {note.linkPreview?.siteName || note.linkPreview?.domain || note.url}
                        </span>
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                      </div>
                      <div className="text-[13.5px] font-medium text-[var(--ink)] truncate mt-0.5">
                        {note.linkPreview?.title || note.url}
                      </div>
                      {note.linkPreview?.description && (
                        <p className="text-[12px] text-[var(--ink-secondary)] line-clamp-2 mt-0.5 leading-snug">
                          {note.linkPreview.description}
                        </p>
                      )}
                    </div>
                  </a>
                  {note.linkPreview?.image && (
                    <img
                      src={note.linkPreview.image}
                      alt=""
                      className="w-28 object-cover border-l hidden sm:block shrink-0"
                      onError={(e) => {
                        (e.target as HTMLImageElement).style.display = 'none';
                      }}
                    />
                  )}
                  <div className="flex flex-col justify-center gap-0.5 px-1.5 border-l bg-[var(--bg-subtle)]/40">
                    <button
                      type="button"
                      disabled={fetchingPreview}
                      onClick={() => handleAttachUrl(note.url!)}
                      className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                      title="Обновить превью по URL"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${fetchingPreview ? 'animate-spin' : ''}`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewTitleDraft(note.linkPreview?.title || note.url || '');
                        setPreviewDescDraft(note.linkPreview?.description || '');
                        setEditingPreview(true);
                      }}
                      className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                      title="Редактировать карточку ссылки"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleRemoveUrl}
                      className="p-1 rounded hover:bg-[var(--danger-soft)] text-[var(--ink-muted)] hover:text-[var(--danger)] cursor-pointer"
                      title="Открепить ссылку"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Attached files gallery strip */}
          {note.attachments.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {note.attachments.map((att) => {
                const isImg = att.mime.startsWith('image/');
                return (
                  <div
                    key={att.path}
                    className="group inline-flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-lg border text-[11.5px]"
                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                  >
                    {isImg ? (
                      <button
                        type="button"
                        onClick={() => setLightbox({ src: `/${att.path}`, alt: att.name })}
                        className="w-6 h-6 rounded overflow-hidden border shrink-0 cursor-pointer"
                      >
                        <img
                          src={`/${att.path}`}
                          alt={att.name}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-[var(--ink-muted)] ml-0.5 shrink-0" />
                    )}
                    <a
                      href={`/${att.path}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="max-w-[140px] truncate text-[var(--ink)] hover:text-[var(--accent)]"
                    >
                      {att.name}
                    </a>
                    <span className="text-[10px] font-mono-code text-[var(--ink-muted)]">
                      {formatBytes(att.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveAttachment(att.path)}
                      className="opacity-45 hover:opacity-100 hover:text-[var(--danger)] cursor-pointer"
                      title="Убрать из списка вложений"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Subtle Markdown Formatting Toolbar (in edit & split modes) */}
          {editorMode !== 'preview' && (
            <div className="mt-4 pt-2 pb-1.5 border-t border-b flex items-center gap-0.5 overflow-x-auto text-[var(--ink-secondary)]">
              {[
                {
                  icon: Bold,
                  title: 'Жирный (Ctrl+B)',
                  action: () => cmRef.current?.wrapSelection('**', '**', 'жирный текст'),
                },
                {
                  icon: Italic,
                  title: 'Курсив (Ctrl+I)',
                  action: () => cmRef.current?.wrapSelection('*', '*', 'курсив'),
                },
                {
                  icon: Heading2,
                  title: 'Подзаголовок (H2)',
                  action: () => cmRef.current?.insertAtLineStart('## '),
                },
                {
                  icon: List,
                  title: 'Маркированный список',
                  action: () => cmRef.current?.insertAtLineStart('- '),
                },
                {
                  icon: CheckSquare,
                  title: 'Чеклист / задача',
                  action: () => cmRef.current?.insertAtLineStart('- [ ] '),
                },
                {
                  icon: Quote,
                  title: 'Цитата',
                  action: () => cmRef.current?.insertAtLineStart('> '),
                },
                {
                  icon: Code,
                  title: 'Встроенный код',
                  action: () => cmRef.current?.wrapSelection('`', '`', 'код'),
                },
                {
                  icon: FileCode2,
                  title: 'Блок кода',
                  action: () => cmRef.current?.wrapSelection('\n```\n', '\n```\n', '// код'),
                },
              ].map((btn) => (
                <button
                  key={btn.title}
                  type="button"
                  onClick={btn.action}
                  className="p-1.5 rounded-md hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)] transition-colors cursor-pointer shrink-0"
                  title={btn.title}
                >
                  <btn.icon className="w-3.5 h-3.5" />
                </button>
              ))}

              <span className="h-3.5 w-px bg-[var(--border)] mx-1 shrink-0" />

              <button
                type="button"
                onClick={() => cmRef.current?.insertText('[[')}
                className="flex items-center gap-1 px-2 py-1 rounded-md hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] text-[11.5px] font-medium transition-colors cursor-pointer shrink-0"
                title="Вставить двустороннюю [[wiki-ссылку]] (откроет автодополнение)"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>[[Ссылка]]</span>
              </button>

              <button
                type="button"
                onClick={() => cmRef.current?.wrapSelection('[', '](https://)', 'текст ссылки')}
                className="p-1.5 rounded-md hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)] transition-colors cursor-pointer shrink-0"
                title="Веб-ссылка Markdown"
              >
                <Link className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="p-1.5 rounded-md hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)] transition-colors cursor-pointer shrink-0"
                title="Прикрепить изображение или файл (или перетащите в редактор)"
              >
                <ImagePlus className="w-3.5 h-3.5" />
              </button>

              <span className="ml-auto text-[10.5px] text-[var(--ink-muted)] hidden lg:inline shrink-0 pl-2">
                Ctrl+клик по [[ссылке]] открывает заметку
              </span>
            </div>
          )}
        </div>

        {/* Editor / Split / Preview panes */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {editorMode === 'edit' && (
            <div className="flex-1 min-h-0 overflow-hidden px-6 md:px-10 pt-2">
              <div className="max-w-[740px] mx-auto h-full">
                <CodeMirrorEditor
                  ref={cmRef}
                  noteId={note.id}
                  value={body}
                  onChange={handleBodyChange}
                  noteTitles={allTitles}
                  allTags={allTags}
                  onFollowWikiLink={onFollowWikiLink}
                  onDropOrPasteFiles={handleUploadFiles}
                  onPasteUrl={handlePasteUrlInEditor}
                />
              </div>
            </div>
          )}

          {editorMode === 'preview' && (
            <div className="flex-1 min-h-0 overflow-y-auto px-6 md:px-10 pt-3">
              <div className="max-w-[740px] mx-auto">
                <MarkdownPreview
                  markdown={body}
                  noteTitles={allTitles}
                  onFollowWikiLink={onFollowWikiLink}
                  onClickTag={onClickTag}
                  onToggleCheckbox={handleToggleCheckbox}
                  onClickImage={(src, alt) => setLightbox({ src, alt })}
                />
              </div>
            </div>
          )}

          {editorMode === 'split' && (
            <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x overflow-hidden">
              <div className="min-h-0 overflow-hidden px-6 pt-2">
                <CodeMirrorEditor
                  ref={cmRef}
                  noteId={note.id}
                  value={body}
                  onChange={handleBodyChange}
                  noteTitles={allTitles}
                  allTags={allTags}
                  onFollowWikiLink={onFollowWikiLink}
                  onDropOrPasteFiles={handleUploadFiles}
                  onPasteUrl={handlePasteUrlInEditor}
                />
              </div>
              <div className="min-h-0 overflow-y-auto px-6 pt-2 bg-[var(--bg-list)]/45">
                <MarkdownPreview
                  markdown={body}
                  noteTitles={allTitles}
                  onFollowWikiLink={onFollowWikiLink}
                  onClickTag={onClickTag}
                  onToggleCheckbox={handleToggleCheckbox}
                  onClickImage={(src, alt) => setLightbox({ src, alt })}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Quiet bottom status line proving real .md file persistence */}
      <footer
        className="h-8 px-4 border-t flex items-center justify-between gap-4 text-[11px] text-[var(--ink-muted)] shrink-0"
        style={{ backgroundColor: 'var(--bg-list)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-2 min-w-0 font-mono-code">
          <span className="truncate" title={`vault/${note.path}`}>
            vault/{note.path}
          </span>
          <a
            href={`/api/notes/${encodeURIComponent(note.id)}/export`}
            className="hover:text-[var(--ink)] shrink-0"
            title="Скачать .md файл"
          >
            <Download className="w-3 h-3" />
          </a>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden sm:inline">
            {pluralRu(
              (body.match(/[\p{L}\p{N}]+/gu) ?? []).length,
              'слово',
              'слова',
              'слов'
            )}
          </span>
          <span className="hidden md:inline" title={`Создана: ${formatFullDateTime(note.createdAt)}`}>
            {formatShortDate(note.createdAt)}
          </span>
          <span className="inline-flex items-center gap-1 font-medium">
            {saveState === 'saving' && (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-[var(--accent)]" />
                <span>Сохранение…</span>
              </>
            )}
            {saveState === 'dirty' && (
              <span className="text-[var(--warn)]">Не сохранено</span>
            )}
            {saveState === 'saved' && (
              <>
                <Check className="w-3 h-3 text-[var(--accent)]" />
                <span className="text-[var(--accent)]">Сохранено в .md</span>
              </>
            )}
            {saveState === 'error' && (
              <span className="text-[var(--danger)]">Ошибка сохранения</span>
            )}
          </span>
        </div>
      </footer>

      {/* Modals */}
      {showRawModal && (
        <RawMarkdownModal note={note} onClose={() => setShowRawModal(false)} />
      )}
      {showHistoryModal && (
        <VersionHistoryModal
          noteId={note.id}
          noteTitle={note.title}
          onRestore={async (revId) => {
            await onRestoreRevision(note.id, revId);
            const refreshed = await api.getNote(note.id);
            syncBodyFromExternal(refreshed.body, refreshed.title);
          }}
          onClose={() => setShowHistoryModal(false)}
        />
      )}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-6"
          onClick={() => setLightbox(null)}
        >
          <div className="relative max-w-5xl max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightbox(null)}
              className="absolute -top-3 -right-3 w-8 h-8 rounded-full bg-white text-black flex items-center justify-center shadow-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={lightbox.src}
              alt={lightbox.alt}
              className="max-w-full max-h-[86vh] rounded-xl shadow-2xl bg-[var(--bg-editor)]"
            />
          </div>
        </div>
      )}
    </main>
  );
}
