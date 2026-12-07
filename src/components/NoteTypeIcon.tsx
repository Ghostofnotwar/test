import {
  BookOpen,
  FileText,
  Link2,
  Quote,
  Send,
  Video,
} from 'lucide-react';
import type { NoteType } from '../lib/types.ts';

export function NoteTypeIcon({
  type,
  className = 'w-3.5 h-3.5',
  colored = false,
}: {
  type: NoteType;
  className?: string;
  colored?: boolean;
}) {
  const colorStyle = colored
    ? {
        note: { color: 'var(--accent)' },
        link: { color: '#3B678C' },
        book: { color: '#B85D43' },
        video: { color: '#7A557B' },
        quote: { color: '#A97D28' },
        telegram: { color: '#2D779B' },
      }[type]
    : undefined;

  switch (type) {
    case 'link':
      return <Link2 className={className} style={colorStyle} />;
    case 'book':
      return <BookOpen className={className} style={colorStyle} />;
    case 'video':
      return <Video className={className} style={colorStyle} />;
    case 'quote':
      return <Quote className={className} style={colorStyle} />;
    case 'telegram':
      return <Send className={className} style={colorStyle} />;
    default:
      return <FileText className={className} style={colorStyle} />;
  }
}

export function KonturLogo({ size = 26 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <line
        x1="9"
        y1="21.5"
        x2="16"
        y2="9.5"
        stroke="#F6F4EF"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <line
        x1="16"
        y1="9.5"
        x2="23"
        y2="19.2"
        stroke="#F6F4EF"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <line
        x1="9"
        y1="21.5"
        x2="23"
        y2="19.2"
        stroke="#F6F4EF"
        strokeWidth="1.4"
        strokeOpacity="0.52"
        strokeLinecap="round"
      />
      <circle cx="16" cy="9.5" r="3" fill="#F6F4EF" />
      <circle cx="9" cy="21.5" r="2.55" fill="#F6F4EF" />
      <circle cx="23" cy="19.2" r="2.55" fill="#F6F4EF" />
    </svg>
  );
}
