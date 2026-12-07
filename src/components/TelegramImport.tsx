import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileJson,
  FolderOpen,
  FolderUp,
  Loader2,
  Network,
  RotateCcw,
  Send,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatShortDate, pluralRu } from '../lib/format.ts';
import type {
  TelegramImportOptions,
  TelegramImportReport,
  TelegramPreviewResult,
} from '../lib/types.ts';

interface Props {
  onImportComplete: () => Promise<void>;
  onOpenFolderInNotes: (folder: string) => void;
  onOpenFolderInGraph: (folder: string) => void;
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const DEFAULT_OPTS: TelegramImportOptions = {
  targetFolder: 'Telegram/Миграция',
  groupByMonth: false,
  skipServiceMessages: true,
  skipDuplicates: true,
  mergeWithinMinutes: 0,
  createReplyLinks: true,
  autoTagType: true,
  extraTags: [],
  copyMedia: true,
  chatIndex: 0,
};

export function TelegramImport({
  onImportComplete,
  onOpenFolderInNotes,
  onOpenFolderInGraph,
  onToast,
}: Props) {
  const [sourceMode, setSourceMode] = useState<'none' | 'files' | 'sample' | 'local'>('none');
  const [files, setFiles] = useState<File[]>([]);
  const [localPath, setLocalPath] = useState('');
  const [options, setOptions] = useState<TelegramImportOptions>(DEFAULT_OPTS);
  const [extraTagsStr, setExtraTagsStr] = useState('');
  const [preview, setPreview] = useState<TelegramPreviewResult | null>(null);
  const [sampleIdx, setSampleIdx] = useState(0);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState<TelegramImportReport | null>(null);

  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const runPreview = async (
    nextMode: 'files' | 'sample' | 'local',
    nextFiles: File[],
    nextLocalPath: string,
    nextOpts: TelegramImportOptions
  ) => {
    setLoadingPreview(true);
    setReport(null);
    try {
      const res = await api.previewTelegram({
        files: nextMode === 'files' ? nextFiles : undefined,
        useSample: nextMode === 'sample',
        localPath: nextMode === 'local' ? nextLocalPath : undefined,
        options: nextOpts,
      });
      setPreview(res);
      setSampleIdx(0);
    } catch (err) {
      onToast((err as Error).message, 'error');
      setPreview(null);
    } finally {
      setLoadingPreview(false);
    }
  };

  // Re-run dry-run preview automatically when options change
  useEffect(() => {
    if (sourceMode === 'none') return;
    const t = setTimeout(() => {
      runPreview(sourceMode, files, localPath, {
        ...options,
        extraTags: extraTagsStr
          .split(/[\s,]+/)
          .map((x) => x.replace(/^#/, '').trim())
          .filter(Boolean),
      });
    }, 240);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options, extraTagsStr]);

  const handleSelectFiles = (picked: FileList | null) => {
    if (!picked || picked.length === 0) return;
    const arr = Array.from(picked);
    setFiles(arr);
    setSourceMode('files');
    runPreview('files', arr, '', options);
  };

  const handleUseDemo = () => {
    setFiles([]);
    setSourceMode('sample');
    const demoOpts = { ...options, targetFolder: 'Telegram/Демо-экспорт' };
    setOptions(demoOpts);
    runPreview('sample', [], '', demoOpts);
  };

  const handleAnalyzeLocalPath = () => {
    if (!localPath.trim()) return;
    setSourceMode('local');
    runPreview('local', [], localPath.trim(), options);
  };

  const handleExecuteImport = async () => {
    if (sourceMode === 'none') return;
    setImporting(true);
    try {
      const mergedOpts: TelegramImportOptions = {
        ...options,
        extraTags: extraTagsStr
          .split(/[\s,]+/)
          .map((x) => x.replace(/^#/, '').trim())
          .filter(Boolean),
      };
      const rep = await api.executeTelegram({
        files: sourceMode === 'files' ? files : undefined,
        useSample: sourceMode === 'sample',
        localPath: sourceMode === 'local' ? localPath.trim() : undefined,
        options: mergedOpts,
      });
      setReport(rep);
      await onImportComplete();
      onToast(
        `Импортировано ${pluralRu(rep.createdCount, 'заметка', 'заметки', 'заметок')} в vault/${rep.targetFolder}`,
        'success'
      );
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const resetWizard = () => {
    setSourceMode('none');
    setFiles([]);
    setPreview(null);
    setReport(null);
  };

  return (
    <div
      className="flex-1 h-full overflow-y-auto px-6 md:px-10 py-8"
      style={{ backgroundColor: 'var(--bg-editor)' }}
    >
      <div className="max-w-4xl mx-auto space-y-6 pb-16">
        {/* Hidden inputs */}
        <input
          ref={jsonInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            handleSelectFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          {...({ webkitdirectory: '' } as Record<string, string>)}
          className="hidden"
          onChange={(e) => {
            handleSelectFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Header */}
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--accent)]">
            <Send className="w-3.5 h-3.5" />
            <span>Миграция без облаков и потерь</span>
          </div>
          <h1 className="font-serif-editorial text-[28px] font-semibold tracking-tight text-[var(--ink)]">
            Импорт заметок из Telegram
          </h1>
          <p className="text-[14px] text-[var(--ink-secondary)] max-w-2xl leading-relaxed">
            Конвертирует официальный JSON-экспорт Telegram Desktop (<code className="font-mono-code text-[12.5px]">result.json</code> и папку с медиа) в отдельные открытые <code className="font-mono-code text-[12.5px]">.md</code> файлы с сохранением дат, форматирования, хэштегов, пересланных источников, вложений и цепочек ответов (<code className="font-mono-code text-[12.5px]">[[wiki-ссылки]]</code>).
          </p>
        </div>

        {/* Completion report */}
        {report && (
          <div
            className="rounded-2xl border p-6 space-y-5"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--accent)',
              boxShadow: 'var(--shadow-md)',
            }}
          >
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-6 h-6 text-[var(--accent)] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-[17px] font-semibold text-[var(--ink)]">
                  Импорт чата «{report.chatName}» завершён за {report.durationMs} мс
                </h2>
                <p className="text-[13px] text-[var(--ink-secondary)] mt-0.5">
                  Все файлы записаны в{' '}
                  <code className="font-mono-code text-[12px]">vault/{report.targetFolder}/</code>{' '}
                  и проиндексированы в SQLite FTS5.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                ['Создано .md', report.createdCount],
                ['Связей-ответов', report.replyLinksCreated],
                ['Медиафайлов', report.mediaCopied],
                ['Проп. дубликатов', report.skippedDuplicates],
              ].map(([label, value]) => (
                <div
                  key={label as string}
                  className="p-3 rounded-xl border bg-[var(--bg-list)]"
                >
                  <div className="text-[22px] font-semibold font-mono-code text-[var(--ink)]">
                    {value as number}
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-muted)]">{label as string}</div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onOpenFolderInNotes(report.targetFolder)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px] font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <FolderOpen className="w-4 h-4" />
                Открыть заметки
              </button>
              <button
                type="button"
                onClick={() => onOpenFolderInGraph(report.targetFolder)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border text-[13px] font-medium hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <Network className="w-4 h-4 text-[var(--accent)]" />
                Посмотреть на графе
              </button>
              <button
                type="button"
                onClick={resetWizard}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-[12.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer ml-auto"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Импортировать ещё
              </button>
            </div>
          </div>
        )}

        {/* Step 1: Choose source */}
        {!report && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => jsonInputRef.current?.click()}
                className="p-5 rounded-2xl border text-left hover:border-[var(--accent)] transition-all space-y-2 cursor-pointer group"
                style={{ backgroundColor: 'var(--bg-elevated)' }}
              >
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  <FileJson className="w-4.5 h-4.5" />
                </div>
                <div className="text-[14px] font-semibold text-[var(--ink)] group-hover:text-[var(--accent)]">
                  Выбрать result.json
                </div>
                <p className="text-[12px] text-[var(--ink-secondary)] leading-snug">
                  Один JSON-файл экспорта чата «Избранное» или всего аккаунта Telegram Desktop.
                </p>
              </button>

              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="p-5 rounded-2xl border text-left hover:border-[var(--accent)] transition-all space-y-2 cursor-pointer group"
                style={{ backgroundColor: 'var(--bg-elevated)' }}
              >
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center"
                  style={{ backgroundColor: 'var(--tag-bg)', color: 'var(--tag-ink)' }}
                >
                  <FolderUp className="w-4.5 h-4.5" />
                </div>
                <div className="text-[14px] font-semibold text-[var(--ink)] group-hover:text-[var(--accent)]">
                  Выбрать папку с медиа
                </div>
                <p className="text-[12px] text-[var(--ink-secondary)] leading-snug">
                  Загрузит <code className="font-mono-code text-[11px]">result.json</code> вместе с фото, видео и документами из подпапок.
                </p>
              </button>

              <button
                type="button"
                onClick={handleUseDemo}
                className="p-5 rounded-2xl border border-dashed text-left hover:border-[var(--accent)] transition-all space-y-2 cursor-pointer group"
                style={{ backgroundColor: 'var(--bg-list)' }}
              >
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center"
                  style={{ backgroundColor: 'var(--warn-soft)', color: 'var(--warn)' }}
                >
                  <Sparkles className="w-4.5 h-4.5" />
                </div>
                <div className="text-[14px] font-semibold text-[var(--ink)] group-hover:text-[var(--accent)]">
                  Демо-экспорт Telegram
                </div>
                <p className="text-[12px] text-[var(--ink-secondary)] leading-snug">
                  Проверьте мастер на готовом файле с ответами, форматированием, кодом и схемой.
                </p>
              </button>
            </div>

            {/* Optional direct local path input (super convenient for local desktop exports) */}
            <div
              className="p-3.5 rounded-xl border flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
              style={{ backgroundColor: 'var(--bg-list)' }}
            >
              <span className="text-[12px] text-[var(--ink-secondary)] shrink-0">
                Или путь на диске:
              </span>
              <input
                type="text"
                value={localPath}
                onChange={(e) => setLocalPath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAnalyzeLocalPath();
                }}
                placeholder="/home/user/Downloads/ChatExport_2026"
                className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border bg-[var(--bg-elevated)] font-mono-code text-[12px] outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                disabled={!localPath.trim() || loadingPreview}
                onClick={handleAnalyzeLocalPath}
                className="px-3.5 py-1.5 rounded-lg border bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[12px] font-medium disabled:opacity-45 cursor-pointer shrink-0"
              >
                Проанализировать
              </button>
            </div>
          </div>
        )}

        {/* Loading indicator */}
        {loadingPreview && !preview && (
          <div className="py-12 flex items-center justify-center gap-2 text-[13.5px] text-[var(--ink-secondary)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
            <span>Анализ JSON-файла Telegram…</span>
          </div>
        )}

        {/* Step 2 & 3: Preview stats + Options + Sample Markdown */}
        {preview && !report && (
          <div className="space-y-5">
            {/* Analysis summary */}
            <div
              className="rounded-2xl border p-5 space-y-4"
              style={{ backgroundColor: 'var(--bg-elevated)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                    Предпросмотр импорта
                  </div>
                  <h2 className="text-[16.5px] font-semibold text-[var(--ink)] mt-0.5">
                    {preview.selectedChatName}
                    {preview.dateRange.from && preview.dateRange.to && (
                      <span className="text-[12.5px] font-normal text-[var(--ink-muted)] ml-2">
                        {formatShortDate(preview.dateRange.from)} —{' '}
                        {formatShortDate(preview.dateRange.to)}
                      </span>
                    )}
                  </h2>
                </div>
                {preview.chats.length > 1 && (
                  <select
                    value={options.chatIndex ?? 0}
                    onChange={(e) =>
                      setOptions((o) => ({ ...o, chatIndex: Number(e.target.value) }))
                    }
                    className="px-3 py-1.5 rounded-lg border bg-[var(--bg-editor)] text-[12.5px]"
                  >
                    {preview.chats.map((c) => (
                      <option key={c.index} value={c.index}>
                        {c.name} ({c.messageCount})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {[
                  ['Будет создано', preview.importableCount, true],
                  ['Связей-ответов', preview.replyLinksCount, false],
                  [
                    'Медиа найдено',
                    `${preview.mediaMatchedCount}/${preview.mediaReferencedCount}`,
                    false,
                  ],
                  ['Служебных проп.', preview.serviceSkippedCount, false],
                  ['Дубликатов', preview.duplicateCount, false],
                ].map(([lbl, val, hi]) => (
                  <div
                    key={lbl as string}
                    className="px-3 py-2.5 rounded-xl border"
                    style={{
                      backgroundColor: hi ? 'var(--accent-soft)' : 'var(--bg-list)',
                      borderColor: hi ? 'var(--accent-border)' : 'var(--border)',
                    }}
                  >
                    <div
                      className="text-[19px] font-semibold font-mono-code"
                      style={{ color: hi ? 'var(--accent)' : 'var(--ink)' }}
                    >
                      {val}
                    </div>
                    <div className="text-[11px] text-[var(--ink-muted)]">{lbl as string}</div>
                  </div>
                ))}
              </div>

              {preview.topTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-[var(--ink-muted)] mr-1">Теги:</span>
                  {preview.topTags.map((t) => (
                    <span
                      key={t.tag}
                      className="px-2 py-0.5 rounded-full text-[11px]"
                      style={{ backgroundColor: 'var(--tag-bg)', color: 'var(--tag-ink)' }}
                    >
                      #{t.tag} · {t.count}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Configuration */}
            <div
              className="rounded-2xl border p-5 space-y-4"
              style={{ backgroundColor: 'var(--bg-elevated)' }}
            >
              <h3 className="text-[14px] font-semibold">Параметры конвертации</h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[12.5px]">
                <label className="space-y-1">
                  <span className="text-[var(--ink-secondary)]">Целевая папка</span>
                  <input
                    type="text"
                    value={options.targetFolder}
                    onChange={(e) =>
                      setOptions((o) => ({ ...o, targetFolder: e.target.value }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg border bg-[var(--bg-editor)] outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[var(--ink-secondary)]">
                    Объединять серию (мин)
                  </span>
                  <select
                    value={options.mergeWithinMinutes}
                    onChange={(e) =>
                      setOptions((o) => ({
                        ...o,
                        mergeWithinMinutes: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-1.5 rounded-lg border bg-[var(--bg-editor)] outline-none"
                  >
                    <option value={0}>Не объединять (1 пост = 1 файл)</option>
                    <option value={3}>В пределах 3 минут</option>
                    <option value={10}>В пределах 10 минут</option>
                    <option value={30}>В пределах 30 минут</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[var(--ink-secondary)]">Доп. теги</span>
                  <input
                    type="text"
                    value={extraTagsStr}
                    onChange={(e) => setExtraTagsStr(e.target.value)}
                    placeholder="архив, 2026"
                    className="w-full px-3 py-1.5 rounded-lg border bg-[var(--bg-editor)] outline-none focus:border-[var(--accent)]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[12.5px]">
                {[
                  ['groupByMonth', 'Раскладывать по месяцам (YYYY-MM)'],
                  ['createReplyLinks', 'Ответы → [[wiki-ссылки]] и рёбра графа'],
                  ['copyMedia', 'Копировать фото и файлы в vault/attachments'],
                  ['skipDuplicates', 'Пропускать дубликаты (по message_id)'],
                  ['skipServiceMessages', 'Пропускать служебные сообщения'],
                  ['autoTagType', 'Авто-теги по типу (#книги, #видео, #ссылки)'],
                ].map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center gap-2 p-2 rounded-lg hover:bg-[var(--bg-subtle)] cursor-pointer text-[var(--ink-secondary)]"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(options[key as keyof TelegramImportOptions])}
                      onChange={(e) =>
                        setOptions((o) => ({ ...o, [key]: e.target.checked }))
                      }
                      className="accent-[var(--accent)]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Live Markdown output samples */}
            {preview.samples.length > 0 && (
              <div
                className="rounded-2xl border overflow-hidden"
                style={{ backgroundColor: 'var(--bg-elevated)' }}
              >
                <div className="px-4 py-2.5 border-b flex items-center justify-between gap-2 bg-[var(--bg-list)]">
                  <span className="text-[12.5px] font-semibold">
                    Пример итогового .md файла
                  </span>
                  <div className="flex items-center gap-1 overflow-x-auto">
                    {preview.samples.map((s, i) => (
                      <button
                        key={s.messageId}
                        type="button"
                        onClick={() => setSampleIdx(i)}
                        className="px-2 py-0.5 rounded-md text-[11px] font-mono-code cursor-pointer shrink-0"
                        style={{
                          backgroundColor:
                            sampleIdx === i ? 'var(--accent-soft)' : 'transparent',
                          color: sampleIdx === i ? 'var(--accent)' : 'var(--ink-muted)',
                        }}
                      >
                        #{s.messageId}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="px-4 py-1.5 border-b text-[11px] font-mono-code text-[var(--ink-muted)]">
                  vault/{preview.samples[sampleIdx]?.folder}/
                  {preview.samples[sampleIdx]?.filename}
                </div>
                <pre
                  className="p-4 text-[12px] leading-relaxed font-mono-code overflow-x-auto max-h-72 m-0 whitespace-pre-wrap"
                  style={{ backgroundColor: 'var(--code-bg)' }}
                >
                  {preview.samples[sampleIdx]?.previewMarkdown}
                </pre>
              </div>
            )}

            {/* Execute button row */}
            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={resetWizard}
                className="px-3.5 py-2 rounded-xl border text-[13px] hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                Выбрать другой файл
              </button>
              <button
                type="button"
                disabled={importing || preview.importableCount === 0}
                onClick={handleExecuteImport}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-[13.5px] font-medium text-white disabled:opacity-45 cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                {importing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowRight className="w-4 h-4" />
                )}
                {importing
                  ? 'Конвертация и запись .md…'
                  : `Импортировать ${pluralRu(preview.importableCount, 'заметку', 'заметки', 'заметок')}`}
              </button>
            </div>
          </div>
        )}

        {/* How-to export instructions + CLI hint */}
        <div
          className="rounded-2xl border p-5 space-y-3 text-[13px]"
          style={{ backgroundColor: 'var(--bg-list)' }}
        >
          <h3 className="font-semibold text-[var(--ink)]">
            Как экспортировать «Избранное» из Telegram Desktop
          </h3>
          <ol className="list-decimal list-inside space-y-1 text-[var(--ink-secondary)]">
            <li>Откройте чат «Избранное» (или любой личный канал) в <b>Telegram Desktop</b>.</li>
            <li>Нажмите меню <code className="font-mono-code text-[12px]">⋮</code> → <b>Экспорт истории чата</b>.</li>
            <li>В разделе «Формат» выберите <b>Машиночитаемый JSON</b>.</li>
            <li>При необходимости отметьте фотографии, видео и документы (можно увеличить лимит размера).</li>
            <li>Выберите полученный <code className="font-mono-code text-[12px]">result.json</code> или всю папку выше.</li>
          </ol>
          <div className="pt-2 border-t flex items-start gap-2 text-[12px] text-[var(--ink-secondary)]">
            <Terminal className="w-4 h-4 text-[var(--ink-muted)] shrink-0 mt-0.5" />
            <div>
              Для очень больших архивов (несколько гигабайт медиа) используйте встроенную CLI-утилиту:
              <code className="block mt-1 px-3 py-1.5 rounded-lg bg-[var(--code-bg)] border font-mono-code text-[11.5px] overflow-x-auto">
                npm run import:telegram -- ./ChatExport_2026 --folder &quot;Telegram/Избранное&quot; --group-by-month
              </code>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
