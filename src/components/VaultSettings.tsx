import { useEffect, useState } from 'react';
import {
  Archive,
  Database,
  Download,
  Eye,
  FolderOpen,
  HardDrive,
  Keyboard,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  formatBytes,
  formatFullDateTime,
  formatRelativeTime,
} from '../lib/format.ts';
import type { BackupInfo, VaultSettings, VaultStatus } from '../lib/types.ts';

interface Props {
  status: VaultStatus | null;
  onRefreshAll: () => Promise<void>;
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const REASON_LABELS: Record<BackupInfo['reason'], string> = {
  startup: 'при запуске',
  scheduled: 'по расписанию',
  manual: 'вручную',
  'pre-restore': 'перед откатом',
};

export function VaultSettingsView({ status, onRefreshAll, onToast }: Props) {
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(true);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [restoringFile, setRestoringFile] = useState<string | null>(null);
  const [inspectModal, setInspectModal] = useState<{
    filename: string;
    files: Array<{ path: string; sizeBytes: number }>;
  } | null>(null);
  const [settings, setSettings] = useState<VaultSettings | null>(status?.settings ?? null);
  const [isElectron] = useState(() => Boolean(window.konturDesktop?.isElectron));

  useEffect(() => {
    if (status?.settings) setSettings(status.settings);
  }, [status]);

  const loadBackups = async () => {
    setLoadingBackups(true);
    try {
      const res = await api.listBackups();
      setBackups(res.items);
    } finally {
      setLoadingBackups(false);
    }
  };

  useEffect(() => {
    loadBackups();
  }, []);

  const handleScan = async () => {
    setScanning(true);
    try {
      const res = await api.scanVault();
      await onRefreshAll();
      onToast(
        `Сканирование за ${res.report.durationMs} мс: обновлено ${res.report.indexed}, без изменений ${res.report.skipped}`,
        'success'
      );
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setScanning(false);
    }
  };

  const handleRebuild = async () => {
    setRebuilding(true);
    try {
      const res = await api.reindexVault();
      await onRefreshAll();
      onToast(
        `Индекс SQLite FTS5 полностью перестроен из ${res.report.totalFiles} .md файлов за ${res.report.durationMs} мс`,
        'success'
      );
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setRebuilding(false);
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      const created = await api.createBackup();
      await loadBackups();
      await onRefreshAll();
      onToast(`Создан архив ${created.filename} (${formatBytes(created.sizeBytes)})`, 'success');
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleInspect = async (filename: string) => {
    try {
      const res = await api.inspectBackup(filename);
      setInspectModal(res);
    } catch (err) {
      onToast((err as Error).message, 'error');
    }
  };

  const handleRestore = async (filename: string) => {
    if (
      !window.confirm(
        `Восстановить хранилище из архива «${filename}»?\n\nПеред восстановлением текущие .md файлы будут автоматически сохранены в отдельный страховочный ZIP-архив.`
      )
    ) {
      return;
    }
    setRestoringFile(filename);
    try {
      const res = await api.restoreBackup(filename);
      await loadBackups();
      await onRefreshAll();
      onToast(
        `Восстановлено файлов: ${res.restoredFiles}. Страховочная копия создана.`,
        'success'
      );
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setRestoringFile(null);
    }
  };

  const handleDeleteBackup = async (filename: string) => {
    if (!window.confirm(`Удалить архив «${filename}»?`)) return;
    try {
      await api.deleteBackup(filename);
      await loadBackups();
      await onRefreshAll();
      onToast('Резервная копия удалена', 'info');
    } catch (err) {
      onToast((err as Error).message, 'error');
    }
  };

  const patchSetting = async (patch: Partial<VaultSettings>) => {
    if (!settings) return;
    const optimistic = { ...settings, ...patch };
    setSettings(optimistic);
    try {
      const res = await api.updateSettings(patch);
      setSettings(res.settings);
      await onRefreshAll();
      onToast('Настройки сохранены в vault/.kontur/settings.json', 'success');
    } catch (err) {
      onToast((err as Error).message, 'error');
    }
  };

  return (
    <div
      className="flex-1 h-full overflow-y-auto px-6 md:px-10 py-8"
      style={{ backgroundColor: 'var(--bg-editor)' }}
    >
      <div className="max-w-4xl mx-auto space-y-6 pb-16">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--accent)]">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Local-First · File Over App</span>
          </div>
          <h1 className="font-serif-editorial text-[28px] font-semibold tracking-tight text-[var(--ink)]">
            Хранилище, индекс и бэкапы
          </h1>
          <p className="text-[14px] text-[var(--ink-secondary)] max-w-2xl">
            Единственный источник правды — ваши <code className="font-mono-code text-[12.5px]">.md</code> файлы с YAML frontmatter. База SQLite FTS5 является производным кэшем и может быть удалена и пересобрана в любой момент.
          </p>
        </div>

        {/* Overview metrics */}
        {status && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ['Markdown-файлов', String(status.notesCount), `${status.foldersCount} папок`],
              ['Связей в графе', String(status.linksCount), `${status.tagsCount} тегов`],
              [
                'Размер архива',
                formatBytes(status.vaultSizeBytes),
                `${status.attachmentsCount} вложений`,
              ],
              [
                'Индекс SQLite',
                formatBytes(status.indexSizeBytes),
                `v${status.sqliteVersion} · FTS5`,
              ],
            ].map(([label, val, sub]) => (
              <div
                key={label}
                className="p-4 rounded-2xl border"
                style={{ backgroundColor: 'var(--bg-elevated)' }}
              >
                <div className="text-[21px] font-semibold font-mono-code text-[var(--ink)]">
                  {val}
                </div>
                <div className="text-[12px] font-medium text-[var(--ink-secondary)] mt-0.5">
                  {label}
                </div>
                <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">{sub}</div>
              </div>
            ))}
          </div>
        )}

        {/* Vault paths & SQLite index actions */}
        {status && (
          <section
            className="rounded-2xl border p-5 space-y-4"
            style={{ backgroundColor: 'var(--bg-elevated)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14.5px] font-semibold flex items-center gap-2">
                <Database className="w-4 h-4 text-[var(--accent)]" />
                Папка хранилища и индекс SQLite FTS5
              </h2>
              <span className="inline-flex items-center gap-1.5 text-[11.5px] px-2.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
                {status.watcherActive ? 'Наблюдатель файлов активен' : 'Ручное сканирование'}
              </span>
            </div>

            <div className="space-y-2 text-[12px]">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 px-3 py-2 rounded-xl bg-[var(--bg-list)] border">
                <span className="text-[var(--ink-muted)] shrink-0">Заметки (.md):</span>
                <code className="font-mono-code text-[var(--ink)] truncate">
                  {status.vaultPath}
                </code>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 px-3 py-2 rounded-xl bg-[var(--bg-list)] border">
                <span className="text-[var(--ink-muted)] shrink-0">Производный индекс:</span>
                <code className="font-mono-code text-[var(--ink)] truncate">
                  {status.indexPath}
                </code>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 px-3 py-2 rounded-xl bg-[var(--bg-list)] border">
                <span className="text-[var(--ink-muted)] shrink-0">ZIP-бэкапы:</span>
                <code className="font-mono-code text-[var(--ink)] truncate">
                  {status.backupsDir}
                </code>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={scanning}
                onClick={handleScan}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-[12.5px] font-medium hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-50"
              >
                {scanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Инкрементальное сканирование
              </button>

              <button
                type="button"
                disabled={rebuilding}
                onClick={handleRebuild}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-[12.5px] font-medium hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-50"
              >
                {rebuilding ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Database className="w-3.5 h-3.5 text-[var(--accent)]" />
                )}
                Перестроить индекс с нуля
              </button>

              {isElectron && (
                <>
                  <button
                    type="button"
                    onClick={() => window.konturDesktop?.openPath(status.vaultPath)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-[12.5px] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Открыть в проводнике
                  </button>
                  <button
                    type="button"
                    onClick={() => window.konturDesktop?.selectVaultFolder()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-[12.5px] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <HardDrive className="w-3.5 h-3.5" />
                    Сменить папку
                  </button>
                </>
              )}

              {status.lastScanAt && (
                <span className="ml-auto text-[11px] text-[var(--ink-muted)] font-mono-code">
                  Последнее: {formatRelativeTime(status.lastScanAt)} ({status.lastScanDurationMs} мс)
                </span>
              )}
            </div>
          </section>
        )}

        {/* Automatic ZIP Backups */}
        <section
          className="rounded-2xl border p-5 space-y-4"
          style={{ backgroundColor: 'var(--bg-elevated)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14.5px] font-semibold flex items-center gap-2">
                <Archive className="w-4 h-4 text-[var(--accent)]" />
                Резервные копии (ZIP)
              </h2>
              <p className="text-[12px] text-[var(--ink-muted)] mt-0.5">
                Стандартные переносимые ZIP-архивы со всеми <code className="font-mono-code">.md</code> файлами, папками и вложениями.
              </p>
            </div>
            <button
              type="button"
              disabled={creatingBackup}
              onClick={handleCreateBackup}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[12.5px] font-medium text-white disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              {creatingBackup ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Archive className="w-3.5 h-3.5" />
              )}
              Создать бэкап сейчас
            </button>
          </div>

          {settings && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-[var(--bg-list)] border text-[12.5px]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.backupOnStartup}
                  onChange={(e) => patchSetting({ backupOnStartup: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>Бэкап при каждом запуске</span>
              </label>

              <label className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-secondary)]">Расписание:</span>
                <select
                  value={settings.backupIntervalMinutes}
                  onChange={(e) =>
                    patchSetting({ backupIntervalMinutes: Number(e.target.value) })
                  }
                  className="px-2 py-1 rounded-lg border bg-[var(--bg-elevated)] text-[12px]"
                >
                  <option value={0}>Выкл</option>
                  <option value={30}>Каждые 30 мин</option>
                  <option value={60}>Каждый час</option>
                  <option value={360}>Каждые 6 часов</option>
                  <option value={1440}>Раз в день</option>
                </select>
              </label>

              <label className="flex items-center justify-between gap-2">
                <span className="text-[var(--ink-secondary)]">Хранить копий:</span>
                <select
                  value={settings.maxBackups}
                  onChange={(e) => patchSetting({ maxBackups: Number(e.target.value) })}
                  className="px-2 py-1 rounded-lg border bg-[var(--bg-elevated)] text-[12px]"
                >
                  {[5, 10, 15, 30, 50].map((n) => (
                    <option key={n} value={n}>
                      {n} шт.
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          {loadingBackups ? (
            <div className="py-6 text-center text-[12.5px] text-[var(--ink-muted)]">
              Загрузка списка архивов…
            </div>
          ) : backups.length === 0 ? (
            <div className="py-6 text-center text-[12.5px] text-[var(--ink-muted)]">
              Архивов пока нет. Нажмите «Создать бэкап сейчас».
            </div>
          ) : (
            <div className="divide-y border rounded-xl overflow-hidden">
              {backups.map((b) => (
                <div
                  key={b.filename}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px] hover:bg-[var(--bg-list)]/60"
                >
                  <div className="min-w-0">
                    <div className="font-mono-code text-[12px] text-[var(--ink)] truncate">
                      {b.filename}
                    </div>
                    <div className="text-[11px] text-[var(--ink-muted)] flex items-center gap-2 mt-0.5">
                      <span>{formatFullDateTime(b.createdAt)}</span>
                      <span>·</span>
                      <span>{formatBytes(b.sizeBytes)}</span>
                      {b.fileCount !== undefined && (
                        <>
                          <span>·</span>
                          <span>{b.fileCount} файлов</span>
                        </>
                      )}
                      <span className="px-1.5 py-0.2 rounded bg-[var(--bg-subtle)] text-[10px]">
                        {REASON_LABELS[b.reason]}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleInspect(b.filename)}
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] cursor-pointer"
                      title="Просмотреть содержимое ZIP"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                    <a
                      href={`/api/backups/${encodeURIComponent(b.filename)}/download`}
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
                      title="Скачать ZIP"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      disabled={restoringFile === b.filename}
                      onClick={() => handleRestore(b.filename)}
                      className="p-1.5 rounded-lg hover:bg-[var(--accent-soft)] text-[var(--ink-secondary)] hover:text-[var(--accent)] cursor-pointer disabled:opacity-50"
                      title="Восстановить хранилище из этого архива"
                    >
                      {restoringFile === b.filename ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteBackup(b.filename)}
                      className="p-1.5 rounded-lg hover:bg-[var(--danger-soft)] text-[var(--ink-muted)] hover:text-[var(--danger)] cursor-pointer"
                      title="Удалить архив"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Privacy, Editing & Global Hotkeys */}
        {settings && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section
              className="rounded-2xl border p-5 space-y-3"
              style={{ backgroundColor: 'var(--bg-elevated)' }}
            >
              <h2 className="text-[14.5px] font-semibold flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--accent)]" />
                Приватность и редактор
              </h2>

              <label className="flex items-start gap-2.5 text-[12.5px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.allowLinkPreviewFetch}
                  onChange={(e) => patchSetting({ allowLinkPreviewFetch: e.target.checked })}
                  className="accent-[var(--accent)] mt-0.5"
                />
                <span>
                  <b className="block font-medium text-[var(--ink)]">
                    Разрешать извлечение превью ссылок
                  </b>
                  <span className="text-[11.5px] text-[var(--ink-muted)]">
                    Только по вашему запросу. Никакой телеметрии, аккаунтов и внешних шрифтов — все шрифты встроены локально.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-[12.5px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autoFetchLinkOnPaste}
                  onChange={(e) => patchSetting({ autoFetchLinkOnPaste: e.target.checked })}
                  disabled={!settings.allowLinkPreviewFetch}
                  className="accent-[var(--accent)] mt-0.5"
                />
                <span>
                  <b className="block font-medium text-[var(--ink)]">
                    Автоматически загружать превью при вставке URL
                  </b>
                  <span className="text-[11.5px] text-[var(--ink-muted)]">
                    Если выключено, появится ненавязчивая кнопка «Извлечь превью».
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-[12.5px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.updateWikiLinksOnRename}
                  onChange={(e) => patchSetting({ updateWikiLinksOnRename: e.target.checked })}
                  className="accent-[var(--accent)] mt-0.5"
                />
                <span>
                  <b className="block font-medium text-[var(--ink)]">
                    Обновлять [[wiki-ссылки]] при переименовании
                  </b>
                  <span className="text-[11.5px] text-[var(--ink-muted)]">
                    Автоматически переписывает ссылки и ручные связи во всех ссылающихся .md файлах.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-[12.5px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.keepNoteHistory}
                  onChange={(e) => patchSetting({ keepNoteHistory: e.target.checked })}
                  className="accent-[var(--accent)] mt-0.5"
                />
                <span>
                  <b className="block font-medium text-[var(--ink)]">
                    Хранить историю версий каждой заметки
                  </b>
                  <span className="text-[11.5px] text-[var(--ink-muted)]">
                    До {settings.maxRevisionsPerNote} снимков в <code>.kontur/history/</code>.
                  </span>
                </span>
              </label>
            </section>

            <section
              className="rounded-2xl border p-5 space-y-3"
              style={{ backgroundColor: 'var(--bg-elevated)' }}
            >
              <h2 className="text-[14.5px] font-semibold flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-[var(--accent)]" />
                Горячие клавиши и десктоп
              </h2>

              <div className="space-y-2 text-[12.5px]">
                {[
                  ['Быстрый захват (в окне)', 'Alt + N'],
                  ['Глобально в ОС (Electron)', 'Ctrl / ⌘ + Shift + N'],
                  ['Поиск FTS5 и команды', 'Ctrl / ⌘ + K'],
                  ['Сохранить заметку сейчас', 'Ctrl / ⌘ + S'],
                  ['Перейти по [[wiki-ссылке]]', 'Ctrl / ⌘ + Клик'],
                  ['Жирный / Курсив', 'Ctrl+B / Ctrl+I'],
                  ['Открыть граф связей', 'Alt + G'],
                ].map(([label, keys]) => (
                  <div key={label} className="flex items-center justify-between gap-2">
                    <span className="text-[var(--ink-secondary)]">{label}</span>
                    <kbd className="kontur-kbd">{keys}</kbd>
                  </div>
                ))}
              </div>

              <div className="pt-2 border-t text-[11.5px] text-[var(--ink-muted)] leading-relaxed">
                Сборка десктоп-приложения (Windows / macOS / Linux) с системным треем и плавающим окном захвата из любого приложения настроена в{' '}
                <code className="font-mono-code">electron/main.js</code>:
                <code className="block mt-1 px-2.5 py-1 rounded bg-[var(--code-bg)] border font-mono-code text-[11px]">
                  npm run electron:build
                </code>
              </div>
            </section>
          </div>
        )}
      </div>

      {/* Inspect ZIP contents modal */}
      {inspectModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
          onClick={() => setInspectModal(null)}
        >
          <div
            className="w-full max-w-xl max-h-[75vh] rounded-2xl border flex flex-col overflow-hidden"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-lg)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b flex items-center justify-between">
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold">Содержимое архива</div>
                <div className="text-[11px] font-mono-code text-[var(--ink-muted)] truncate">
                  {inspectModal.filename} · {inspectModal.files.length} файлов
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectModal(null)}
                className="p-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y text-[12px] font-mono-code">
              {inspectModal.files.map((f) => (
                <div key={f.path} className="px-4 py-1.5 flex items-center justify-between gap-3">
                  <span className="truncate text-[var(--ink)]">{f.path}</span>
                  <span className="text-[11px] text-[var(--ink-muted)] shrink-0">
                    {formatBytes(f.sizeBytes)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
