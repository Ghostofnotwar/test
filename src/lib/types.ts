export type {
  AttachmentRef,
  BackupInfo,
  FolderNode,
  GraphEdge,
  GraphFilterOptions,
  GraphNode,
  GraphPayload,
  LinkPreview,
  LinkedNoteRef,
  ManualLink,
  NoteDetail,
  NoteRevision,
  NoteSource,
  NoteSummary,
  NoteType,
  SharedTagNeighbor,
  TagStat,
  TelegramImportOptions,
  TelegramImportReport,
  TelegramPreviewResult,
  TelegramSampleNote,
  VaultSettings,
  VaultStatus,
} from '../../server/vault/types.ts';

export type ActiveView = 'notes' | 'graph' | 'telegram' | 'settings';
export type EditorMode = 'edit' | 'split' | 'preview';
export type ThemeMode = 'light' | 'dark';

export interface NoteTitleItem {
  id: string;
  title: string;
  folder: string;
  type: import('../../server/vault/types.ts').NoteType;
}

export interface DesktopBridge {
  isElectron: boolean;
  getInfo: () => Promise<{
    isElectron: boolean;
    platform: string;
    globalShortcut: string;
    vaultPath: string;
  }>;
  selectVaultFolder: () => Promise<string | null>;
  openPath: (folderPath: string) => Promise<boolean>;
  setGlobalShortcut: (shortcut: string) => Promise<{ ok: boolean; shortcut: string }>;
  closeQuickCapture: (notifyMain?: boolean) => Promise<void>;
  onNoteCaptured: (cb: () => void) => () => void;
  onFocusQuickCapture: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    konturDesktop?: DesktopBridge;
  }
}
