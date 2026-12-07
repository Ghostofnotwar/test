import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Menu, Network, Plus, X } from 'lucide-react';
import { api } from './lib/api.ts';
import { extractFirstUrl, isUrlLike } from './lib/format.ts';
import type {
  ActiveView,
  AttachmentRef,
  EditorMode,
  FolderNode,
  LinkPreview,
  NoteDetail,
  NoteSummary,
  NoteTitleItem,
  NoteType,
  TagStat,
  ThemeMode,
  VaultStatus,
} from './lib/types.ts';
import { CommandPalette } from './components/CommandPalette.tsx';
import { ConnectionsPanel } from './components/ConnectionsPanel.tsx';
import { GraphView } from './components/GraphView.tsx';
import { NoteEditor } from './components/NoteEditor.tsx';
import { NoteList } from './components/NoteList.tsx';
import { QuickCaptureModal } from './components/QuickCaptureModal.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { TelegramImport } from './components/TelegramImport.tsx';
import { ToastStack, type ToastItem } from './components/Toast.tsx';
import { VaultSettingsView } from './components/VaultSettings.tsx';

type SortOption = 'updated_desc' | 'updated_asc' | 'created_desc' | 'created_asc' | 'title_asc';

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem('kontur-theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return 'light';
}

function isStandaloneQuickCapture(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') === 'quick-capture';
  } catch {
    return false;
  }
}

export default function App() {
  const standaloneCapture = useMemo(() => isStandaloneQuickCapture(), []);

  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [activeView, setActiveView] = useState<ActiveView>('notes');
  const [editorMode, setEditorMode] = useState<EditorMode>('edit');
  const [showList, setShowList] = useState(true);
  const [showConnections, setShowConnections] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1180 : true
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Filters
  const [selectedFolder, setSelectedFolder] = useState<string>('__all__');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string>('');
  const [typeFilter, setTypeFilter] = useState<NoteType | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [sort, setSort] = useState<SortOption>('updated_desc');

  // Vault data
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [folderTree, setFolderTree] = useState<FolderNode[]>([]);
  const [foldersFlat, setFoldersFlat] = useState<string[]>([]);
  const [totalNotes, setTotalNotes] = useState(0);
  const [tags, setTags] = useState<TagStat[]>([]);
  const [allTitles, setAllTitles] = useState<NoteTitleItem[]>([]);
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [notesLoading, setNotesLoading] = useState(true);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [activeNote, setActiveNote] = useState<NoteDetail | null>(null);

  // Graph jump state
  const [graphFolder, setGraphFolder] = useState<string>('');
  const [graphCenterId, setGraphCenterId] = useState<string | null>(null);
  const [graphRefreshKey, setGraphRefreshKey] = useState(0);

  // Global overlays
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(1);

  const pushToast = useCallback(
    (message: string, kind: 'success' | 'error' | 'info' = 'success') => {
      const id = toastIdRef.current++;
      setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3600);
    },
    []
  );

  // Apply theme attribute
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('kontur-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Debounce list FTS5 query
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery), 130);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Refresh vault metadata (folders, tags, titles, status)
  const refreshMeta = useCallback(async () => {
    try {
      const [st, fl, tg, tt] = await Promise.all([
        api.getVaultStatus(),
        api.getFolders(),
        api.getTags(),
        api.getNoteTitles(),
      ]);
      setStatus(st);
      setFolderTree(fl.tree);
      setFoldersFlat(fl.flat);
      setTotalNotes(fl.totalNotes);
      setTags(tg.items);
      setAllTitles(tt.items);
    } catch (err) {
      pushToast(`Не удалось связаться с локальным хранилищем: ${(err as Error).message}`, 'error');
    }
  }, [pushToast]);

  // Refresh filtered notes list
  const refreshNotes = useCallback(async () => {
    setNotesLoading(true);
    try {
      const res = await api.listNotes({
        q: debouncedQuery.trim() || undefined,
        folder: selectedFolder !== '__all__' ? selectedFolder : undefined,
        tag: selectedTag || undefined,
        type: typeFilter,
        pinned: pinnedOnly,
        sort,
      });
      setNotes(res.items);
      setActiveNoteId((cur) => {
        if (cur && res.items.some((i) => i.id === cur)) return cur;
        return res.items[0]?.id ?? cur ?? null;
      });
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setNotesLoading(false);
    }
  }, [debouncedQuery, selectedFolder, selectedTag, typeFilter, pinnedOnly, sort, pushToast]);

  const refreshActiveNote = useCallback(async (id: string | null) => {
    if (!id) {
      setActiveNote(null);
      return;
    }
    try {
      const detail = await api.getNote(id);
      setActiveNote(detail);
    } catch {
      setActiveNote(null);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([refreshMeta(), refreshNotes()]);
    if (activeNoteId) await refreshActiveNote(activeNoteId);
    setGraphRefreshKey((k) => k + 1);
  }, [refreshMeta, refreshNotes, refreshActiveNote, activeNoteId]);

  // Initial load
  useEffect(() => {
    refreshMeta();
  }, [refreshMeta]);

  useEffect(() => {
    if (!standaloneCapture) {
      refreshNotes();
    }
  }, [standaloneCapture, refreshNotes]);

  useEffect(() => {
    if (!standaloneCapture) {
      refreshActiveNote(activeNoteId);
    }
  }, [standaloneCapture, activeNoteId, refreshActiveNote]);

  // First-load UX: open the seeded welcome note in rendered Preview so the architecture diagram & [[links]] shine
  const initialNoteModeSet = useRef(false);
  useEffect(() => {
    if (!initialNoteModeSet.current && activeNote) {
      initialNoteModeSet.current = true;
      if (activeNote.title === 'Добро пожаловать в Контур') {
        setEditorMode('preview');
      }
    }
  }, [activeNote]);

  // Listen to Electron floating quick-capture events
  useEffect(() => {
    const unsub = window.konturDesktop?.onNoteCaptured?.(() => {
      refreshAll();
      pushToast('Быстрая заметка сохранена в хранилище', 'success');
    });
    return () => unsub?.();
  }, [refreshAll, pushToast]);

  // Global keyboard shortcuts
  useEffect(() => {
    if (standaloneCapture) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // Ctrl/Cmd + K -> Command Palette / FTS5 Search
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        setQuickCaptureOpen(false);
        return;
      }
      // Alt + N or Ctrl/Cmd + Shift + N -> Quick Capture
      if (
        (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyN') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyN')
      ) {
        e.preventDefault();
        setQuickCaptureOpen(true);
        setCommandPaletteOpen(false);
        return;
      }
      // Alt + G -> Graph view toggle
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyG') {
        e.preventDefault();
        setActiveView((v) => (v === 'graph' ? 'notes' : 'graph'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [standaloneCapture]);

  // Count inbox notes from folderTree
  const inboxCount = useMemo(() => {
    const node = folderTree.find((f) => f.path === 'Входящие');
    return node?.count ?? 0;
  }, [folderTree]);

  // Heading for note list
  const listHeading = useMemo(() => {
    if (pinnedOnly) return 'Закреплённые';
    if (selectedTag) return `#${selectedTag}`;
    if (selectedFolder === '__all__') return 'Все заметки';
    if (selectedFolder === '') return 'Корень';
    return selectedFolder.split('/').pop() || selectedFolder;
  }, [pinnedOnly, selectedTag, selectedFolder]);

  const targetCaptureFolder =
    selectedFolder !== '__all__' && selectedFolder !== '' ? selectedFolder : 'Входящие';

  // --- Handlers ---

  const handleSelectNote = useCallback((id: string) => {
    setActiveView('notes');
    setActiveNoteId(id);
  }, []);

  const handleCreateBlankNote = async (presetTitle?: string) => {
    try {
      const folder = selectedFolder !== '__all__' ? selectedFolder : 'Входящие';
      const created = await api.createNote({
        title: presetTitle || 'Новая заметка',
        body: '',
        folder,
        type: 'note',
        tags: selectedTag ? [selectedTag] : [],
      });
      setActiveView('notes');
      setActiveNoteId(created.id);
      setActiveNote(created);
      setEditorMode('edit');
      await Promise.all([refreshMeta(), refreshNotes()]);
      setGraphRefreshKey((k) => k + 1);
      pushToast(`Создан файл vault/${created.path}`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleQuickStreamSend = async (rawText: string) => {
    const folder = targetCaptureFolder;
    const pureUrl = isUrlLike(rawText);
    const firstUrl = pureUrl || extractFirstUrl(rawText);
    let linkPreview: LinkPreview | undefined;
    let type: NoteType = 'note';

    if (firstUrl) {
      type = /youtube\.com|youtu\.be|vimeo\.com/i.test(firstUrl) ? 'video' : 'link';
      if (status?.settings.allowLinkPreviewFetch) {
        try {
          linkPreview = await api.fetchLinkPreview(firstUrl);
        } catch {
          // keep graceful without blocking capture
        }
      }
    }

    const created = await api.createNote({
      title: pureUrl && linkPreview?.title ? linkPreview.title.slice(0, 80) : undefined,
      body: rawText,
      folder,
      type,
      tags: selectedTag ? [selectedTag] : [],
      url: firstUrl ?? undefined,
      linkPreview,
    });

    setActiveNoteId(created.id);
    setActiveNote(created);
    await Promise.all([refreshMeta(), refreshNotes()]);
    setGraphRefreshKey((k) => k + 1);
    pushToast(`Сохранено в «${folder}»`, 'success');
  };

  const handleSaveNote = useCallback(
    async (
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
    ): Promise<NoteDetail> => {
      const updated = await api.updateNote(id, patch);
      setActiveNote((cur) => (cur?.id === id ? updated : cur));
      // Update summary card in-place smoothly and refresh global indices
      setNotes((prev) =>
        prev.map((n) =>
          n.id === id
            ? {
                ...n,
                title: updated.title,
                folder: updated.folder,
                type: updated.type,
                pinned: updated.pinned,
                excerpt: updated.excerpt,
                tags: updated.tags,
                updatedAt: updated.updatedAt,
                attachmentsCount: updated.attachmentsCount,
                outgoingCount: updated.outgoingCount,
                incomingCount: updated.incomingCount,
              }
            : n
        )
      );
      refreshMeta();
      setGraphRefreshKey((k) => k + 1);
      return updated;
    },
    [refreshMeta]
  );

  const handleDeleteNote = async (id: string) => {
    try {
      await api.deleteNote(id);
      const remaining = notes.filter((n) => n.id !== id);
      setNotes(remaining);
      const nextId = remaining[0]?.id ?? null;
      setActiveNoteId(nextId);
      if (!nextId) setActiveNote(null);
      await refreshMeta();
      setGraphRefreshKey((k) => k + 1);
      pushToast('Заметка (.md) удалена (снимок сохранён в history)', 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleFollowWikiLink = useCallback(
    async (title: string) => {
      try {
        const res = await api.resolveNote(title, 'Мысли');
        setActiveView('notes');
        setSelectedFolder('__all__');
        setSelectedTag('');
        setPinnedOnly(false);
        setActiveNoteId(res.note.id);
        setActiveNote(res.note);
        if (res.created) {
          setEditorMode('edit');
          pushToast(`Создана новая заметка «${res.note.title}»`, 'success');
          await Promise.all([refreshMeta(), refreshNotes()]);
          setGraphRefreshKey((k) => k + 1);
        }
      } catch (err) {
        pushToast((err as Error).message, 'error');
      }
    },
    [pushToast, refreshMeta, refreshNotes]
  );

  const handleAddManualLink = async (target: string, label?: string) => {
    if (!activeNote) return;
    try {
      const updated = await api.addManualLink(activeNote.id, target, label);
      setActiveNote(updated);
      await refreshMeta();
      setGraphRefreshKey((k) => k + 1);
      pushToast(`Связь с «${target}» записана в YAML`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleRemoveManualLink = async (target: string) => {
    if (!activeNote) return;
    try {
      const updated = await api.removeManualLink(activeNote.id, target);
      setActiveNote(updated);
      await refreshMeta();
      setGraphRefreshKey((k) => k + 1);
      pushToast('Ручная связь удалена', 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleRestoreRevision = async (noteId: string, revId: string) => {
    try {
      const restored = await api.restoreRevision(noteId, revId);
      setActiveNote(restored);
      await Promise.all([refreshMeta(), refreshNotes()]);
      setGraphRefreshKey((k) => k + 1);
      pushToast('Версия заметки восстановлена', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleCreateFolder = async (path: string) => {
    try {
      await api.createFolder(path);
      await refreshMeta();
      pushToast(`Папка «${path}» создана на диске`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleRenameFolder = async (oldPath: string, newPath: string) => {
    try {
      await api.renameFolder(oldPath, newPath);
      if (selectedFolder === oldPath) setSelectedFolder(newPath);
      await refreshAll();
      pushToast(`Папка переименована в «${newPath}»`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleDeleteFolder = async (path: string) => {
    try {
      await api.deleteFolder(path, true);
      if (selectedFolder === path || selectedFolder.startsWith(`${path}/`)) {
        setSelectedFolder('__all__');
      }
      await refreshAll();
      pushToast(`Папка «${path}» удалена, заметки перенесены в корень`, 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleQuickBackup = async () => {
    try {
      const info = await api.createBackup();
      await refreshMeta();
      pushToast(`ZIP-бэкап создан: ${info.filename}`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleOpenInGraph = useCallback((noteId: string) => {
    setGraphFolder('');
    setGraphCenterId(noteId);
    setActiveView('graph');
  }, []);

  const handleChangeEditorMode = (next: EditorMode) => {
    setEditorMode(next);
    // On medium desktops give Split mode comfortable breathing room automatically
    if (next === 'split' && window.innerWidth < 1440) {
      setShowConnections(false);
    }
  };

  // Standalone Electron floating Quick Capture window
  if (standaloneCapture) {
    return (
      <div className="h-full w-full">
        <QuickCaptureModal
          standalone
          foldersFlat={foldersFlat}
          allTags={tags}
          defaultFolder="Входящие"
          onCreated={() => {}}
          onClose={() => window.konturDesktop?.closeQuickCapture(false)}
          onToast={pushToast}
        />
        <ToastStack
          toasts={toasts}
          onDismiss={(id) => setToasts((p) => p.filter((x) => x.id !== id))}
        />
      </div>
    );
  }

  const sidebarProps = {
    activeView,
    onChangeView: (v: ActiveView) => {
      if (v === 'graph') {
        setGraphCenterId(null);
      }
      setActiveView(v);
    },
    selectedFolder,
    pinnedOnly,
    selectedTag,
    onSelectAllNotes: () => {
      setActiveView('notes');
      setSelectedFolder('__all__');
      setPinnedOnly(false);
      setSelectedTag('');
    },
    onSelectInbox: () => {
      setActiveView('notes');
      setSelectedFolder('Входящие');
      setPinnedOnly(false);
      setSelectedTag('');
    },
    onSelectPinned: () => {
      setActiveView('notes');
      setPinnedOnly(true);
      setSelectedFolder('__all__');
      setSelectedTag('');
    },
    onSelectFolder: (folder: string) => {
      setActiveView('notes');
      setSelectedFolder(folder);
      setPinnedOnly(false);
      setSelectedTag('');
    },
    onSelectTag: (tag: string) => {
      setActiveView('notes');
      setSelectedTag(tag);
      setPinnedOnly(false);
      if (tag) setSelectedFolder('__all__');
    },
    folderTree,
    totalNotes,
    inboxCount,
    tags,
    status,
    theme,
    onToggleTheme: () => setTheme((t) => (t === 'light' ? 'dark' : 'light')),
    onOpenQuickCapture: () => setQuickCaptureOpen(true),
    onOpenCommandPalette: () => setCommandPaletteOpen(true),
    onCreateFolder: handleCreateFolder,
    onRenameFolder: handleRenameFolder,
    onDeleteFolder: handleDeleteFolder,
  };

  const hasActiveListFilter =
    Boolean(searchQuery.trim()) ||
    typeFilter !== 'all' ||
    Boolean(selectedTag) ||
    pinnedOnly ||
    selectedFolder !== '__all__';

  return (
    <div className="h-dvh w-screen flex overflow-hidden bg-[var(--bg-app)] text-[var(--ink)]">
      {/* Desktop persistent sidebar */}
      <div className="hidden md:flex h-full shrink-0">
        <Sidebar {...sidebarProps} />
      </div>

      {/* Mobile slide-over sidebar */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex bg-black/40 backdrop-blur-xs"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div className="relative h-full" onClick={(e) => e.stopPropagation()}>
            <Sidebar {...sidebarProps} onCloseMobile={() => setMobileMenuOpen(false)} />
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-3 -right-10 p-1.5 rounded-full bg-[var(--bg-elevated)] border text-[var(--ink)] shadow"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Mobile compact top toggle */}
      <button
        type="button"
        onClick={() => setMobileMenuOpen(true)}
        className="md:hidden fixed bottom-4 left-4 z-40 w-10 h-10 rounded-full border flex items-center justify-center shadow-md"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
        aria-label="Открыть меню"
      >
        <Menu className="w-4 h-4" />
      </button>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 h-full flex overflow-hidden">
        {activeView === 'notes' && (
          <>
            {showList && (
              <NoteList
                heading={listHeading}
                notes={notes}
                loading={notesLoading}
                activeNoteId={activeNoteId}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                typeFilter={typeFilter}
                onTypeFilterChange={setTypeFilter}
                sort={sort}
                onSortChange={setSort}
                hasActiveFilter={hasActiveListFilter}
                onClearFilter={() => {
                  setSearchQuery('');
                  setTypeFilter('all');
                  setSelectedTag('');
                  setPinnedOnly(false);
                  setSelectedFolder('__all__');
                }}
                onSelectNote={handleSelectNote}
                onCreateBlankNote={() => handleCreateBlankNote()}
                onQuickStreamSend={handleQuickStreamSend}
                targetFolderLabel={targetCaptureFolder}
              />
            )}

            {activeNote ? (
              <>
                <NoteEditor
                  note={activeNote}
                  foldersFlat={foldersFlat}
                  allTitles={allTitles}
                  allTags={tags}
                  editorMode={editorMode}
                  onChangeEditorMode={handleChangeEditorMode}
                  showList={showList}
                  onToggleList={() => setShowList((v) => !v)}
                  showConnections={showConnections}
                  onToggleConnections={() => setShowConnections((v) => !v)}
                  autoFetchLinkOnPaste={Boolean(status?.settings.autoFetchLinkOnPaste)}
                  onSaveNote={handleSaveNote}
                  onDeleteNote={handleDeleteNote}
                  onFollowWikiLink={handleFollowWikiLink}
                  onClickTag={(tg) => {
                    setSelectedTag(tg);
                    setSelectedFolder('__all__');
                    setPinnedOnly(false);
                    setShowList(true);
                  }}
                  onOpenInGraph={handleOpenInGraph}
                  onRestoreRevision={handleRestoreRevision}
                  onToast={pushToast}
                />

                {showConnections && (
                  <ConnectionsPanel
                    note={activeNote}
                    allTitles={allTitles}
                    theme={theme}
                    graphRefreshKey={graphRefreshKey}
                    onSelectNote={handleSelectNote}
                    onFollowWikiLink={handleFollowWikiLink}
                    onAddManualLink={handleAddManualLink}
                    onRemoveManualLink={handleRemoveManualLink}
                    onExpandFullGraph={handleOpenInGraph}
                    onClose={() => setShowConnections(false)}
                  />
                )}
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3 bg-[var(--bg-editor)]">
                <h2 className="font-serif-editorial text-[22px] font-semibold text-[var(--ink)]">
                  Выберите или создайте заметку
                </h2>
                <p className="text-[13.5px] text-[var(--ink-secondary)] max-w-md">
                  Каждая запись хранится как открытый <code className="font-mono-code text-[12px]">.md</code> файл с YAML frontmatter на вашем диске.
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setQuickCaptureOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13px] font-medium text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    <Plus className="w-4 h-4" />
                    Быстрая заметка
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView('graph')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border text-[13px] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <Network className="w-4 h-4 text-[var(--accent)]" />
                    Открыть граф
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {activeView === 'graph' && (
          <GraphView
            theme={theme}
            foldersFlat={foldersFlat}
            allTags={tags}
            initialFolder={graphFolder}
            initialCenterId={graphCenterId}
            refreshKey={graphRefreshKey}
            onOpenNote={(id) => {
              setActiveView('notes');
              setActiveNoteId(id);
            }}
            onCreateUnresolvedNote={async (title) => {
              await handleFollowWikiLink(title);
            }}
            onManualLinkCreated={() => {
              refreshMeta();
              if (activeNoteId) refreshActiveNote(activeNoteId);
              setGraphRefreshKey((k) => k + 1);
            }}
            onToast={pushToast}
          />
        )}

        {activeView === 'telegram' && (
          <TelegramImport
            onImportComplete={refreshAll}
            onOpenFolderInNotes={(folder) => {
              setSelectedFolder(folder);
              setSelectedTag('');
              setPinnedOnly(false);
              setActiveView('notes');
              setShowList(true);
            }}
            onOpenFolderInGraph={(folder) => {
              setGraphFolder(folder);
              setGraphCenterId(null);
              setActiveView('graph');
            }}
            onToast={pushToast}
          />
        )}

        {activeView === 'settings' && (
          <VaultSettingsView
            status={status}
            onRefreshAll={refreshAll}
            onToast={pushToast}
          />
        )}
      </div>

      {/* Overlays */}
      {quickCaptureOpen && (
        <QuickCaptureModal
          foldersFlat={foldersFlat}
          allTags={tags}
          defaultFolder={targetCaptureFolder}
          onCreated={async (created) => {
            setActiveView('notes');
            setActiveNoteId(created.id);
            setActiveNote(created);
            setEditorMode('edit');
            await Promise.all([refreshMeta(), refreshNotes()]);
            setGraphRefreshKey((k) => k + 1);
            pushToast(`Сохранено в vault/${created.path}`, 'success');
          }}
          onClose={() => setQuickCaptureOpen(false)}
          onToast={pushToast}
        />
      )}

      {commandPaletteOpen && (
        <CommandPalette
          theme={theme}
          onSelectNote={handleSelectNote}
          onCreateNoteWithTitle={(title) => handleCreateBlankNote(title)}
          onOpenQuickCapture={() => setQuickCaptureOpen(true)}
          onOpenGraph={() => setActiveView('graph')}
          onOpenTelegram={() => setActiveView('telegram')}
          onOpenSettings={() => setActiveView('settings')}
          onCreateBackup={handleQuickBackup}
          onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          onClose={() => setCommandPaletteOpen(false)}
        />
      )}

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((p) => p.filter((x) => x.id !== id))}
      />
    </div>
  );
}
