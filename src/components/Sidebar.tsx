import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Hash,
  Inbox,
  Layers,
  Moon,
  Network,
  Pencil,
  Pin,
  Plus,
  Search,
  Send,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { formatRelativeTime, getFolderColor } from '../lib/format.ts';
import type {
  ActiveView,
  FolderNode,
  TagStat,
  ThemeMode,
  VaultStatus,
} from '../lib/types.ts';
import { KonturLogo } from './NoteTypeIcon.tsx';

interface Props {
  activeView: ActiveView;
  onChangeView: (view: ActiveView) => void;
  selectedFolder: string; // '__all__' | '' | 'Книги' | ...
  pinnedOnly: boolean;
  selectedTag: string;
  onSelectAllNotes: () => void;
  onSelectInbox: () => void;
  onSelectPinned: () => void;
  onSelectFolder: (folder: string) => void;
  onSelectTag: (tag: string) => void;
  folderTree: FolderNode[];
  totalNotes: number;
  inboxCount: number;
  tags: TagStat[];
  status: VaultStatus | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenQuickCapture: () => void;
  onOpenCommandPalette: () => void;
  onCreateFolder: (folderPath: string) => Promise<void>;
  onRenameFolder: (oldPath: string, newPath: string) => Promise<void>;
  onDeleteFolder: (folderPath: string) => Promise<void>;
  collapsed?: boolean;
  onCloseMobile?: () => void;
}

export function Sidebar({
  activeView,
  onChangeView,
  selectedFolder,
  pinnedOnly,
  selectedTag,
  onSelectAllNotes,
  onSelectInbox,
  onSelectPinned,
  onSelectFolder,
  onSelectTag,
  folderTree,
  totalNotes,
  inboxCount,
  tags,
  status,
  theme,
  onToggleTheme,
  onOpenQuickCapture,
  onOpenCommandPalette,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onCloseMobile,
}: Props) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    Мысли: true,
    Telegram: true,
  });
  const [creatingFolderParent, setCreatingFolderParent] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [showAllTags, setShowAllTags] = useState(false);

  const toggleExpand = (path: string) => {
    setExpanded((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const submitCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean) {
      setCreatingFolderParent(null);
      return;
    }
    const full = creatingFolderParent ? `${creatingFolderParent}/${clean}` : clean;
    await onCreateFolder(full);
    if (creatingFolderParent) {
      setExpanded((prev) => ({ ...prev, [creatingFolderParent]: true }));
    }
    setNewFolderName('');
    setCreatingFolderParent(null);
  };

  const submitRename = async () => {
    if (!renamingPath) return;
    const next = renameValue.trim();
    if (next && next !== renamingPath) {
      await onRenameFolder(renamingPath, next);
    }
    setRenamingPath(null);
    setRenameValue('');
  };

  const renderFolderNode = (node: FolderNode, depth: number) => {
    const isExpanded = Boolean(expanded[node.path]);
    const hasChildren = node.children.length > 0;
    const isActive =
      activeView === 'notes' && !pinnedOnly && !selectedTag && selectedFolder === node.path;
    const topFolder = node.path.split('/')[0];
    const dotColor = getFolderColor(topFolder, theme);

    return (
      <div key={node.path}>
        {renamingPath === node.path ? (
          <div
            className="flex items-center gap-1 py-1 pr-1"
            style={{ paddingLeft: `${10 + depth * 14}px` }}
          >
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitRename();
                if (e.key === 'Escape') setRenamingPath(null);
              }}
              onBlur={submitRename}
              autoFocus
              className="flex-1 min-w-0 px-2 py-0.5 text-[12.5px] rounded-md border bg-[var(--bg-elevated)] outline-none focus:border-[var(--accent)]"
            />
          </div>
        ) : (
          <div
            className="group flex items-center gap-1 rounded-lg pr-1.5 py-1 text-[13px] cursor-pointer transition-colors"
            style={{
              paddingLeft: `${6 + depth * 14}px`,
              backgroundColor: isActive ? 'var(--accent-soft)' : undefined,
              color: isActive ? 'var(--accent)' : 'var(--ink-secondary)',
              fontWeight: isActive ? 500 : 400,
            }}
            onClick={() => {
              onSelectFolder(node.path);
              onCloseMobile?.();
            }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (hasChildren) toggleExpand(node.path);
              }}
              className="w-4 h-4 flex items-center justify-center shrink-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
              style={{ visibility: hasChildren ? 'visible' : 'hidden' }}
              aria-label="Раскрыть папку"
            >
              {isExpanded ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
            </button>

            {isActive || isExpanded ? (
              <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: dotColor }} />
            ) : (
              <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: dotColor }} />
            )}

            <span className="truncate flex-1 ml-1">{node.name}</span>

            <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCreatingFolderParent(node.path);
                  setNewFolderName('');
                  setExpanded((p) => ({ ...p, [node.path]: true }));
                }}
                className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                title="Создать подпапку"
              >
                <Plus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setRenamingPath(node.path);
                  setRenameValue(node.path);
                }}
                className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                title="Переименовать папку"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (
                    window.confirm(
                      `Удалить папку «${node.path}»? Заметки внутри будут безопасно перенесены в корень хранилища.`
                    )
                  ) {
                    onDeleteFolder(node.path);
                  }
                }}
                className="p-0.5 rounded hover:bg-[var(--danger-soft)] text-[var(--ink-muted)] hover:text-[var(--danger)]"
                title="Удалить папку"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>

            <span className="group-hover:hidden text-[11px] font-mono-code text-[var(--ink-muted)] tabular-nums shrink-0 pl-1">
              {node.count}
            </span>
          </div>
        )}

        {creatingFolderParent === node.path && (
          <div
            className="flex items-center gap-1 py-1 pr-2"
            style={{ paddingLeft: `${24 + depth * 14}px` }}
          >
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitCreateFolder();
                if (e.key === 'Escape') setCreatingFolderParent(null);
              }}
              placeholder="Имя подпапки…"
              autoFocus
              className="flex-1 min-w-0 px-2 py-0.5 text-[12px] rounded-md border bg-[var(--bg-elevated)] outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              onClick={() => setCreatingFolderParent(null)}
              className="p-0.5 text-[var(--ink-muted)]"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {hasChildren && isExpanded && (
          <div>{node.children.map((ch) => renderFolderNode(ch, depth + 1))}</div>
        )}
      </div>
    );
  };

  const visibleTags = showAllTags ? tags : tags.slice(0, 12);

  const navBtnClass =
    'w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors cursor-pointer';

  const isAllActive =
    activeView === 'notes' && !pinnedOnly && !selectedTag && selectedFolder === '__all__';
  const isInboxActive =
    activeView === 'notes' && !pinnedOnly && !selectedTag && selectedFolder === 'Входящие';
  const isPinnedActive = activeView === 'notes' && pinnedOnly;

  return (
    <aside
      className="w-[248px] shrink-0 h-full flex flex-col border-r select-none"
      style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border)' }}
    >
      {/* Brand header */}
      <div className="px-3.5 pt-3.5 pb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <KonturLogo size={27} />
          <div className="min-w-0">
            <div className="text-[14.5px] font-semibold tracking-tight leading-tight text-[var(--ink)] truncate">
              Контур
            </div>
            <div className="text-[10.5px] text-[var(--ink-muted)] truncate">
              {status?.settings.vaultName || 'Локальное хранилище'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--ink-secondary)] transition-colors"
          title={theme === 'light' ? 'Тёмная тема «Ноктюрн»' : 'Светлая тема «Бумага»'}
          aria-label="Переключить тему"
        >
          {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
        </button>
      </div>

      {/* Primary Capture & Search triggers */}
      <div className="px-3 pb-3 space-y-1.5">
        <button
          type="button"
          onClick={onOpenQuickCapture}
          className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] font-medium text-[#FCFBF8] transition-all hover:opacity-93 active:scale-[0.99] cursor-pointer"
          style={{
            backgroundColor: 'var(--accent)',
            boxShadow: '0 2px 6px rgba(47, 111, 94, 0.22)',
          }}
        >
          <span className="flex items-center gap-2">
            <Plus className="w-4 h-4" />
            Быстрая заметка
          </span>
          <span className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-white/18 text-white/95">
            Alt+N
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-[12.5px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
        >
          <span className="flex items-center gap-2">
            <Search className="w-3.5 h-3.5" />
            Поиск FTS5…
          </span>
          <kbd className="kontur-kbd">Ctrl+K</kbd>
        </button>
      </div>

      {/* Scrollable nav body */}
      <div className="flex-1 overflow-y-auto px-2.5 space-y-4 pb-3">
        {/* Core navigation */}
        <nav className="space-y-0.5">
          <button
            type="button"
            onClick={() => {
              onSelectAllNotes();
              onCloseMobile?.();
            }}
            className={navBtnClass}
            style={{
              backgroundColor: isAllActive ? 'var(--accent-soft)' : undefined,
              color: isAllActive ? 'var(--accent)' : 'var(--ink-secondary)',
              fontWeight: isAllActive ? 500 : 400,
            }}
          >
            <Layers className="w-4 h-4 shrink-0" />
            <span className="flex-1 text-left">Все заметки</span>
            <span className="text-[11px] font-mono-code text-[var(--ink-muted)] tabular-nums">
              {totalNotes}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectInbox();
              onCloseMobile?.();
            }}
            className={navBtnClass}
            style={{
              backgroundColor: isInboxActive ? 'var(--accent-soft)' : undefined,
              color: isInboxActive ? 'var(--accent)' : 'var(--ink-secondary)',
              fontWeight: isInboxActive ? 500 : 400,
            }}
          >
            <Inbox className="w-4 h-4 shrink-0" />
            <span className="flex-1 text-left">Входящие</span>
            {inboxCount > 0 && (
              <span className="text-[11px] font-mono-code text-[var(--ink-muted)] tabular-nums">
                {inboxCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectPinned();
              onCloseMobile?.();
            }}
            className={navBtnClass}
            style={{
              backgroundColor: isPinnedActive ? 'var(--accent-soft)' : undefined,
              color: isPinnedActive ? 'var(--accent)' : 'var(--ink-secondary)',
              fontWeight: isPinnedActive ? 500 : 400,
            }}
          >
            <Pin className="w-4 h-4 shrink-0" />
            <span className="flex-1 text-left">Закреплённые</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onChangeView('graph');
              onCloseMobile?.();
            }}
            className={navBtnClass}
            style={{
              backgroundColor: activeView === 'graph' ? 'var(--accent-soft)' : undefined,
              color: activeView === 'graph' ? 'var(--accent)' : 'var(--ink-secondary)',
              fontWeight: activeView === 'graph' ? 600 : 450,
            }}
          >
            <Network className="w-4 h-4 shrink-0" />
            <span className="flex-1 text-left">Граф связей</span>
            {status && (
              <span className="text-[10.5px] font-mono-code px-1.5 py-0.2 rounded-full bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                {status.linksCount}
              </span>
            )}
          </button>
        </nav>

        {/* Hierarchical Folders */}
        <section className="space-y-1">
          <div className="flex items-center justify-between px-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              Папки (.md)
            </span>
            <button
              type="button"
              onClick={() => {
                setCreatingFolderParent('');
                setNewFolderName('');
              }}
              className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
              title="Новая папка"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {creatingFolderParent === '' && (
            <div className="flex items-center gap-1 px-2 py-1">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitCreateFolder();
                  if (e.key === 'Escape') setCreatingFolderParent(null);
                }}
                placeholder="Имя или Папка/Подпапка"
                autoFocus
                className="flex-1 min-w-0 px-2 py-1 text-[12px] rounded-md border bg-[var(--bg-elevated)] outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() => setCreatingFolderParent(null)}
                className="p-0.5 text-[var(--ink-muted)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="space-y-0.5">
            {folderTree.map((node) => renderFolderNode(node, 0))}
          </div>
        </section>

        {/* Tags */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between px-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)] flex items-center gap-1">
              <Hash className="w-3 h-3" />
              Теги
            </span>
            {selectedTag && (
              <button
                type="button"
                onClick={() => onSelectTag('')}
                className="text-[10.5px] text-[var(--accent)] hover:underline"
              >
                Сброс
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1 px-1.5">
            {visibleTags.map((tg) => {
              const active = activeView === 'notes' && selectedTag === tg.tag;
              return (
                <button
                  key={tg.tag}
                  type="button"
                  onClick={() => {
                    onSelectTag(active ? '' : tg.tag);
                    onCloseMobile?.();
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--accent)' : 'var(--bg-subtle)',
                    color: active ? '#FCFBF8' : 'var(--ink-secondary)',
                  }}
                >
                  <span>#{tg.tag}</span>
                  <span className="text-[10px] opacity-65 font-mono-code">{tg.count}</span>
                </button>
              );
            })}
          </div>
          {tags.length > 12 && (
            <button
              type="button"
              onClick={() => setShowAllTags((v) => !v)}
              className="px-2 text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              {showAllTags ? 'Свернуть теги' : `Показать все (${tags.length})`}
            </button>
          )}
        </section>

        {/* Utilities */}
        <section className="space-y-0.5 pt-2 border-t">
          <button
            type="button"
            onClick={() => {
              onChangeView('telegram');
              onCloseMobile?.();
            }}
            className={navBtnClass}
            style={{
              backgroundColor: activeView === 'telegram' ? 'var(--accent-soft)' : undefined,
              color: activeView === 'telegram' ? 'var(--accent)' : 'var(--ink-secondary)',
              fontWeight: activeView === 'telegram' ? 500 : 400,
            }}
          >
            <Send className="w-4 h-4 shrink-0" />
            <span className="flex-1 text-left">Импорт Telegram</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeView('settings');
              onCloseMobile?.();
            }}
            className={navBtnClass}
            style={{
              backgroundColor: activeView === 'settings' ? 'var(--accent-soft)' : undefined,
              color: activeView === 'settings' ? 'var(--accent)' : 'var(--ink-secondary)',
              fontWeight: activeView === 'settings' ? 500 : 400,
            }}
          >
            <HardDrive className="w-4 h-4 shrink-0" />
            <span className="flex-1 text-left">Хранилище и бэкапы</span>
          </button>
        </section>
      </div>

      {/* Local-first health footer */}
      <button
        type="button"
        onClick={() => onChangeView('settings')}
        className="mx-2.5 mb-2.5 px-3 py-2 rounded-xl border text-left transition-colors hover:border-[var(--border-strong)] cursor-pointer"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--ink)]">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: 'var(--accent)' }}
          />
          <span>Локально · Markdown</span>
        </div>
        <div className="text-[10.5px] text-[var(--ink-muted)] mt-0.5 truncate font-mono-code">
          {status
            ? `FTS5 · бэкап ${status.lastBackupAt ? formatRelativeTime(status.lastBackupAt) : 'нет'}`
            : 'Индексация…'}
        </div>
      </button>
    </aside>
  );
}
