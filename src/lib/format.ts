import type { NoteType } from './types.ts';

export const NOTE_TYPE_META: Record<
  NoteType,
  { label: string; shortLabel: string; colorLight: string; colorDark: string }
> = {
  note: {
    label: 'Мысль',
    shortLabel: 'Мысль',
    colorLight: '#2F6F5E',
    colorDark: '#5AB097',
  },
  link: {
    label: 'Ссылка',
    shortLabel: 'Ссылка',
    colorLight: '#3B678C',
    colorDark: '#6BA1CC',
  },
  book: {
    label: 'Книга',
    shortLabel: 'Книга',
    colorLight: '#B85D43',
    colorDark: '#DE8268',
  },
  video: {
    label: 'Видео',
    shortLabel: 'Видео',
    colorLight: '#7A557B',
    colorDark: '#B489B6',
  },
  quote: {
    label: 'Цитата',
    shortLabel: 'Цитата',
    colorLight: '#A97D28',
    colorDark: '#DBAF56',
  },
  telegram: {
    label: 'Telegram',
    shortLabel: 'Telegram',
    colorLight: '#2D779B',
    colorDark: '#58AED6',
  },
};

export const FOLDER_PALETTE_LIGHT = [
  '#2F6F5E', // sage
  '#B85D43', // terracotta
  '#3B678C', // slate blue
  '#A97D28', // warm ochre
  '#7A557B', // muted plum
  '#2D779B', // ocean teal
  '#6B7B3A', // moss olive
  '#9A5A6B', // dusty rose
];

export const FOLDER_PALETTE_DARK = [
  '#5AB097',
  '#DE8268',
  '#6BA1CC',
  '#DBAF56',
  '#B489B6',
  '#58AED6',
  '#9BB25E',
  '#CF8699',
];

export function getFolderColor(topFolder: string, theme: 'light' | 'dark'): string {
  const palette = theme === 'dark' ? FOLDER_PALETTE_DARK : FOLDER_PALETTE_LIGHT;
  if (!topFolder || topFolder === 'Корень') {
    return theme === 'dark' ? '#8C9197' : '#6A6E73';
  }
  const fixed: Record<string, number> = {
    Мысли: 0,
    Книги: 1,
    Ссылки: 2,
    Входящие: 3,
    Видео: 4,
    Telegram: 5,
  };
  if (topFolder in fixed) return palette[fixed[topFolder] % palette.length];
  let hash = 0;
  for (let i = 0; i < topFolder.length; i++) {
    hash = (hash * 31 + topFolder.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return '0 Б';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  }).format(d);
}

export function formatFullDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diffMs = Date.now() - d.getTime();
  const min = Math.floor(diffMs / 60000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} мин назад`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} ч назад`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'вчера';
  if (days < 7) return `${days} дн назад`;
  return formatShortDate(iso);
}

export function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return `${n} ${many}`;
  if (last > 1 && last < 5) return `${n} ${few}`;
  if (last === 1) return `${n} ${one}`;
  return `${n} ${many}`;
}

export function isUrlLike(text: string): string | null {
  const trimmed = text.trim();
  const m = trimmed.match(/^https?:\/\/[^\s]+$/i);
  return m ? m[0] : null;
}

export function extractFirstUrl(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s<>()]+/i);
  return m ? m[0].replace(/[.,;:!?)]+$/, '') : null;
}
