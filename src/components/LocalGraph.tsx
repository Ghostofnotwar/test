import { useEffect, useRef, useState } from 'react';
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import { Maximize2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { getFolderColor } from '../lib/format.ts';
import type { GraphEdge, GraphNode, ThemeMode } from '../lib/types.ts';

interface SimNode extends GraphNode, SimulationNodeDatum {
  x: number;
  y: number;
}
interface SimLink extends SimulationLinkDatum<SimNode> {
  kind: GraphEdge['kind'];
}

export function LocalGraph({
  noteId,
  theme,
  refreshKey,
  onSelectNote,
  onExpandFullGraph,
}: {
  noteId: string;
  theme: ThemeMode;
  refreshKey: number;
  onSelectNote: (id: string) => void;
  onExpandFullGraph: (centerId: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [depth, setDepth] = useState<1 | 2>(1);
  const [includeTags, setIncludeTags] = useState(false);
  const [counts, setCounts] = useState({ nodes: 0, edges: 0 });
  const hoveredRef = useRef<string | null>(null);
  const nodesRef = useRef<SimNode[]>([]);

  useEffect(() => {
    let cancelled = false;
    let sim: ReturnType<typeof forceSimulation<SimNode>> | null = null;
    let rafId = 0;

    api
      .getGraph({
        centerId: noteId,
        depth,
        includeWiki: true,
        includeManual: true,
        includeReply: true,
        includeTagEdges: includeTags,
        minSharedTags: 2,
        maxTagEdgesPerNode: 2,
        includeOrphans: true,
        includeUnresolved: true,
      })
      .then((payload) => {
        if (cancelled) return;
        setCounts({ nodes: payload.nodes.length, edges: payload.edges.length });

        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const width = Math.max(220, rect.width || 256);
        const height = 188;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = width * dpr;
        canvas.height = height * dpr;

        const simNodes: SimNode[] = payload.nodes.map((n, i) => {
          if (n.id === noteId) {
            return { ...n, x: width / 2, y: height / 2, fx: width / 2, fy: height / 2 };
          }
          const angle = (i / Math.max(1, payload.nodes.length - 1)) * Math.PI * 2;
          const r = 56;
          return {
            ...n,
            x: width / 2 + Math.cos(angle) * r,
            y: height / 2 + Math.sin(angle) * r,
          };
        });
        nodesRef.current = simNodes;

        const idMap = new Map(simNodes.map((n) => [n.id, n]));
        const simLinks: SimLink[] = payload.edges
          .filter((e) => idMap.has(e.source) && idMap.has(e.target))
          .map((e) => ({
            source: e.source,
            target: e.target,
            kind: e.kind,
          }));

        const draw = () => {
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, width, height);

          // Soft background dots
          ctx.fillStyle = theme === 'dark' ? 'rgba(200,206,214,0.08)' : 'rgba(90,85,75,0.12)';
          for (let gx = 12; gx < width; gx += 18) {
            for (let gy = 12; gy < height; gy += 18) {
              ctx.fillRect(gx, gy, 1.2, 1.2);
            }
          }

          // Compute bounding box padding to auto-fit all nodes comfortably
          let minX = width / 2 - 40;
          let maxX = width / 2 + 40;
          let minY = height / 2 - 40;
          let maxY = height / 2 + 40;
          for (const n of simNodes) {
            minX = Math.min(minX, n.x);
            maxX = Math.max(maxX, n.x);
            minY = Math.min(minY, n.y);
            maxY = Math.max(maxY, n.y);
          }
          const spanX = Math.max(80, maxX - minX + 64);
          const spanY = Math.max(80, maxY - minY + 52);
          const scale = Math.min(1, width / spanX, height / spanY);
          const cx = (minX + maxX) / 2;
          const cy = (minY + maxY) / 2;

          ctx.translate(width / 2, height / 2);
          ctx.scale(scale, scale);
          ctx.translate(-cx, -cy);

          const hovered = hoveredRef.current;

          // Draw links
          for (const l of simLinks) {
            const s = l.source as SimNode;
            const t = l.target as SimNode;
            if (typeof s === 'string' || typeof t === 'string') continue;
            const active =
              !hovered || s.id === hovered || t.id === hovered;

            ctx.beginPath();
            if (l.kind === 'tag') ctx.setLineDash([2.5, 3]);
            else if (l.kind === 'reply') ctx.setLineDash([1.5, 2.5]);
            else ctx.setLineDash([]);

            ctx.strokeStyle =
              l.kind === 'manual'
                ? theme === 'dark'
                  ? 'rgba(222,130,104,0.75)'
                  : 'rgba(184,93,67,0.65)'
                : l.kind === 'reply'
                  ? theme === 'dark'
                    ? 'rgba(88,174,214,0.75)'
                    : 'rgba(45,119,155,0.65)'
                  : l.kind === 'tag'
                    ? theme === 'dark'
                      ? 'rgba(160,168,178,0.28)'
                      : 'rgba(100,105,110,0.28)'
                    : theme === 'dark'
                      ? 'rgba(145,160,155,0.48)'
                      : 'rgba(65,85,78,0.38)';
            ctx.globalAlpha = active ? 1 : 0.18;
            ctx.lineWidth = l.kind === 'tag' ? 0.9 : 1.3;
            ctx.moveTo(s.x, s.y);
            ctx.lineTo(t.x, t.y);
            ctx.stroke();
          }
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;

          // Draw nodes
          for (const n of simNodes) {
            const isCenter = n.id === noteId;
            const isHov = n.id === hovered;
            const r = isCenter ? 7.2 : isHov ? 6 : n.unresolved ? 3.8 : 4.6;
            const color = n.unresolved
              ? theme === 'dark'
                ? '#767B82'
                : '#8E9297'
              : getFolderColor(n.topFolder, theme);

            if (isCenter || isHov) {
              ctx.beginPath();
              ctx.arc(n.x, n.y, r + 4.5, 0, Math.PI * 2);
              ctx.fillStyle = color;
              ctx.globalAlpha = isCenter ? 0.2 : 0.28;
              ctx.fill();
              ctx.globalAlpha = 1;
            }

            ctx.beginPath();
            ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
            if (n.unresolved) {
              ctx.fillStyle = theme === 'dark' ? '#1B1F24' : '#FCFBF8';
              ctx.fill();
              ctx.setLineDash([2, 1.5]);
              ctx.strokeStyle = color;
              ctx.lineWidth = 1.2;
              ctx.stroke();
              ctx.setLineDash([]);
            } else {
              ctx.fillStyle = color;
              ctx.fill();
              ctx.strokeStyle = theme === 'dark' ? '#1B1F24' : '#FCFBF8';
              ctx.lineWidth = 1.4;
              ctx.stroke();
            }
          }

          // Draw minimal non-overlapping labels (center + hovered + neighbors)
          ctx.font = '500 10px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          const placed: Array<[number, number, number, number]> = [];
          const sorted = [...simNodes].sort((a, b) => {
            if (a.id === hovered) return -1;
            if (b.id === hovered) return 1;
            if (a.id === noteId) return -1;
            if (b.id === noteId) return 1;
            return b.degree - a.degree;
          });

          for (const n of sorted) {
            const isForced = n.id === noteId || n.id === hovered;
            const text = n.title.length > 20 ? `${n.title.slice(0, 19)}…` : n.title;
            const tw = ctx.measureText(text).width + 6;
            const bx = n.x - tw / 2;
            const by = n.y + (n.id === noteId ? 10 : 7);
            const bh = 13;
            const collides = placed.some(
              ([px, py, pw, ph]) => bx < px + pw && bx + tw > px && by < py + ph && by + bh > py
            );
            if (collides && !isForced) continue;
            placed.push([bx, by, tw, bh]);

            ctx.fillStyle =
              theme === 'dark' ? 'rgba(24,28,32,0.82)' : 'rgba(252,251,248,0.88)';
            ctx.beginPath();
            ctx.roundRect(bx, by - 1, tw, bh, 3);
            ctx.fill();

            ctx.fillStyle =
              n.id === noteId || n.id === hovered
                ? theme === 'dark'
                  ? '#ECE8DF'
                  : '#1E2226'
                : theme === 'dark'
                  ? '#A8ABB0'
                  : '#54585D';
            ctx.fillText(text, n.x, by);
          }

          ctx.restore();
          // Save transform parameters on canvas for hit testing
          (canvas as HTMLCanvasElement & { __fit?: { scale: number; cx: number; cy: number; width: number; height: number } }).__fit = {
            scale,
            cx,
            cy,
            width,
            height,
          };
        };

        sim = forceSimulation<SimNode>(simNodes)
          .force(
            'link',
            forceLink<SimNode, SimLink>(simLinks)
              .id((d) => d.id)
              .distance((l) => (l.kind === 'tag' ? 76 : 56))
              .strength((l) => (l.kind === 'tag' ? 0.25 : 0.7))
          )
          .force('charge', forceManyBody().strength(-135).distanceMax(220))
          .force('collide', forceCollide(18))
          .force('center', forceCenter(width / 2, height / 2))
          .stop();

        for (let i = 0; i < 90; i++) sim.tick();
        draw();

        const handleMove = (ev: MouseEvent) => {
          const r = canvas.getBoundingClientRect();
          const mx = ev.clientX - r.left;
          const my = ev.clientY - r.top;
          const fit = (canvas as HTMLCanvasElement & { __fit?: { scale: number; cx: number; cy: number; width: number; height: number } }).__fit;
          if (!fit) return;
          const wx = (mx - fit.width / 2) / fit.scale + fit.cx;
          const wy = (my - fit.height / 2) / fit.scale + fit.cy;
          let found: SimNode | null = null;
          let best = 14 / fit.scale;
          for (const n of simNodes) {
            const d = Math.hypot(n.x - wx, n.y - wy);
            if (d < best) {
              best = d;
              found = n;
            }
          }
          const nextId = found?.id ?? null;
          if (nextId !== hoveredRef.current) {
            hoveredRef.current = nextId;
            canvas.style.cursor = found && !found.unresolved && found.id !== noteId ? 'pointer' : 'default';
            cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(draw);
          }
        };

        const handleClick = () => {
          const hid = hoveredRef.current;
          if (hid && hid !== noteId && !hid.startsWith('unresolved:')) {
            onSelectNote(hid);
          }
        };

        const handleLeave = () => {
          if (hoveredRef.current !== null) {
            hoveredRef.current = null;
            draw();
          }
        };

        canvas.addEventListener('mousemove', handleMove);
        canvas.addEventListener('click', handleClick);
        canvas.addEventListener('mouseleave', handleLeave);

        return () => {
          canvas.removeEventListener('mousemove', handleMove);
          canvas.removeEventListener('click', handleClick);
          canvas.removeEventListener('mouseleave', handleLeave);
        };
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      sim?.stop();
    };
  }, [noteId, depth, includeTags, theme, refreshKey, onSelectNote]);

  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{ backgroundColor: 'var(--graph-bg)', borderColor: 'var(--border)' }}
    >
      <div
        className="flex items-center justify-between px-2.5 py-1.5 border-b text-[11px]"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        <span className="font-medium text-[var(--ink-secondary)]">
          Локальный граф · {counts.nodes}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setDepth((d) => (d === 1 ? 2 : 1))}
            className="px-1.5 py-0.5 rounded text-[10.5px] font-mono-code transition-colors"
            style={{
              backgroundColor: depth === 2 ? 'var(--accent-soft)' : 'var(--bg-subtle)',
              color: depth === 2 ? 'var(--accent)' : 'var(--ink-muted)',
            }}
            title="Глубина связей (1 или 2 шага)"
          >
            {depth}ш
          </button>
          <button
            type="button"
            onClick={() => setIncludeTags((v) => !v)}
            className="px-1.5 py-0.5 rounded text-[10.5px] transition-colors"
            style={{
              backgroundColor: includeTags ? 'var(--tag-bg)' : 'var(--bg-subtle)',
              color: includeTags ? 'var(--tag-ink)' : 'var(--ink-muted)',
            }}
            title="Показать связи по общим тегам"
          >
            #теги
          </button>
          <button
            type="button"
            onClick={() => onExpandFullGraph(noteId)}
            className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
            title="Открыть на полном графе"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
        </div>
      </div>
      <canvas ref={canvasRef} className="block w-full h-[188px]" />
    </div>
  );
}
