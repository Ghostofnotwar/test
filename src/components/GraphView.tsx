import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import { quadtree } from 'd3-quadtree';
import { select } from 'd3-selection';
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
import {
  ArrowUpRight,
  Calendar,
  Compass,
  Filter,
  Folder,
  Hash,
  Link2,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  NOTE_TYPE_META,
  formatShortDate,
  getFolderColor,
  pluralRu,
} from '../lib/format.ts';
import type {
  GraphEdge,
  GraphNode,
  GraphPayload,
  NoteType,
  TagStat,
  ThemeMode,
} from '../lib/types.ts';
import { NoteTypeIcon } from './NoteTypeIcon.tsx';

interface SimNode extends GraphNode, SimulationNodeDatum {
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
  radius: number;
}

interface SimEdge extends SimulationLinkDatum<SimNode> {
  id: string;
  source: SimNode | string;
  target: SimNode | string;
  kind: GraphEdge['kind'];
  weight: number;
  label?: string;
  sharedTags?: string[];
}

type ColorBy = 'folder' | 'type' | 'degree';
type DatePreset = 'all' | '7d' | '30d' | '90d' | 'custom';

interface Props {
  theme: ThemeMode;
  foldersFlat: string[];
  allTags: TagStat[];
  initialFolder?: string;
  initialCenterId?: string | null;
  refreshKey: number;
  onOpenNote: (noteId: string) => void;
  onCreateUnresolvedNote: (title: string) => Promise<void>;
  onManualLinkCreated: () => void;
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const RELATION_PRESETS = ['связано', 'развивает', 'опирается на', 'источник', 'контраргумент', 'пример'];

function computeNodeRadius(node: GraphNode): number {
  if (node.unresolved) return 5.5;
  const base = 6.5 + Math.sqrt(Math.max(0, node.degree)) * 3.1;
  return Math.min(20, Math.max(6.2, base + (node.pinned ? 1.8 : 0)));
}

function getDegreeColor(degree: number, maxDeg: number, theme: ThemeMode): string {
  const ratio = maxDeg > 0 ? Math.min(1, degree / maxDeg) : 0;
  if (theme === 'dark') {
    if (ratio > 0.65) return '#DE8268';
    if (ratio > 0.35) return '#DBAF56';
    if (ratio > 0.12) return '#5AB097';
    return '#6E7A85';
  }
  if (ratio > 0.65) return '#B85D43';
  if (ratio > 0.35) return '#A97D28';
  if (ratio > 0.12) return '#2F6F5E';
  return '#798187';
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(100,110,105,${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function GraphView({
  theme,
  foldersFlat,
  allTags,
  initialFolder = '',
  initialCenterId = null,
  refreshKey,
  onOpenNote,
  onCreateUnresolvedNote,
  onManualLinkCreated,
  onToast,
}: Props) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Filters
  const [folder, setFolder] = useState<string>(initialFolder);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [noteType, setNoteType] = useState<NoteType | 'all'>('all');
  const [datePreset, setDatePreset] = useState<DatePreset>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [includeWiki, setIncludeWiki] = useState(true);
  const [includeManual, setIncludeManual] = useState(true);
  const [includeReply, setIncludeReply] = useState(true);
  const [includeTagEdges, setIncludeTagEdges] = useState(true);
  const [minSharedTags, setMinSharedTags] = useState(2);
  const [maxTagEdgesPerNode, setMaxTagEdgesPerNode] = useState(3);
  const [includeOrphans, setIncludeOrphans] = useState(true);
  const [includeUnresolved, setIncludeUnresolved] = useState(false);

  // Subgraph neighborhood focus mode
  const [focusCenterId, setFocusCenterId] = useState<string | null>(null);
  const [focusDepth, setFocusDepth] = useState<1 | 2>(1);

  // Visual & physics tuning
  const [colorBy, setColorBy] = useState<ColorBy>('folder');
  const [showHalos, setShowHalos] = useState(true);
  const [showArrows, setShowArrows] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [repulsion, setRepulsion] = useState(310);
  const [linkDistance, setLinkDistance] = useState(118);
  const [clusterStrength, setClusterStrength] = useState(0.16);
  const [frozen, setFrozen] = useState(false);

  // UI panels & interactive states
  const [showPhysics, setShowPhysics] = useState(false);
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<GraphPayload | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);

  // Manual connect mode directly on graph
  const [connectMode, setConnectMode] = useState(false);
  const [connectSource, setConnectSource] = useState<GraphNode | null>(null);
  const [connectTarget, setConnectTarget] = useState<GraphNode | null>(null);
  const [connectLabel, setConnectLabel] = useState('связано');
  const [savingLink, setSavingLink] = useState(false);

  // Sync external initialFolder / initialCenterId
  useEffect(() => {
    if (initialFolder !== undefined) setFolder(initialFolder);
  }, [initialFolder]);

  // Refs for high-FPS Canvas loop without React re-renders
  const simRef = useRef<Simulation<SimNode, SimEdge> | null>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const edgesRef = useRef<SimEdge[]>([]);
  const adjRef = useRef<Map<string, Set<string>>>(new Map());
  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(initialCenterId);
  const connectSourceIdRef = useRef<string | null>(null);
  const transformRef = useRef<ZoomTransform>(zoomIdentity);
  const zoomBehaviorRef = useRef<ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);
  const sizeRef = useRef({ width: 960, height: 640 });
  const rafRef = useRef(0);
  const dirtyRef = useRef(true);
  const dragNodeRef = useRef<SimNode | null>(null);
  const dragMovedRef = useRef(false);
  const pointerWorldRef = useRef<{ x: number; y: number } | null>(null);
  const lastClickRef = useRef<{ id: string; time: number } | null>(null);

  // Keep latest render options in refs
  const renderCfgRef = useRef({
    theme,
    colorBy,
    showHalos,
    showArrows,
    showLabels,
    connectMode,
    searchQuery,
    clusterStrength,
  });
  renderCfgRef.current = {
    theme,
    colorBy,
    showHalos,
    showArrows,
    showLabels,
    connectMode,
    searchQuery,
    clusterStrength,
  };

  connectSourceIdRef.current = connectSource?.id ?? null;

  // Compute effective dateFrom/dateTo from preset
  const effectiveDates = useMemo(() => {
    if (datePreset === 'all') return { from: undefined, to: undefined };
    if (datePreset === 'custom') {
      return {
        from: dateFrom ? new Date(`${dateFrom}T00:00:00.000Z`).toISOString() : undefined,
        to: dateTo ? new Date(`${dateTo}T23:59:59.999Z`).toISOString() : undefined,
      };
    }
    const days = datePreset === '7d' ? 7 : datePreset === '30d' ? 30 : 90;
    const d = new Date();
    d.setDate(d.getDate() - days);
    return { from: d.toISOString(), to: undefined };
  }, [datePreset, dateFrom, dateTo]);

  // Fetch filtered graph from backend SQLite index
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .getGraph({
        folder: folder || undefined,
        tags: selectedTags.length > 0 ? selectedTags : undefined,
        type: noteType,
        dateFrom: effectiveDates.from,
        dateTo: effectiveDates.to,
        includeWiki,
        includeManual,
        includeReply,
        includeTagEdges,
        minSharedTags,
        maxTagEdgesPerNode,
        includeOrphans,
        includeUnresolved,
        centerId: focusCenterId || undefined,
        depth: focusCenterId ? focusDepth : undefined,
      })
      .then((data) => {
        if (cancelled) return;
        setPayload(data);
        setLoading(false);

        if (initialCenterId) {
          const found = data.nodes.find((n) => n.id === initialCenterId);
          if (found) {
            setSelectedNode(found);
            selectedIdRef.current = found.id;
          }
        } else if (selectedIdRef.current) {
          const still = data.nodes.find((n) => n.id === selectedIdRef.current);
          setSelectedNode(still ?? null);
          if (!still) selectedIdRef.current = null;
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        onToast((err as Error).message, 'error');
      });

    return () => {
      cancelled = true;
    };
  }, [
    folder,
    selectedTags,
    noteType,
    effectiveDates.from,
    effectiveDates.to,
    includeWiki,
    includeManual,
    includeReply,
    includeTagEdges,
    minSharedTags,
    maxTagEdgesPerNode,
    includeOrphans,
    includeUnresolved,
    focusCenterId,
    focusDepth,
    refreshKey,
    initialCenterId,
    onToast,
  ]);

  const requestDraw = useCallback(() => {
    dirtyRef.current = true;
  }, []);

  const fitToView = useCallback((animated = true) => {
    const canvas = canvasRef.current;
    const zb = zoomBehaviorRef.current;
    const nodes = nodesRef.current;
    if (!canvas || !zb || nodes.length === 0) return;

    const { width, height } = sizeRef.current;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x - n.radius);
      maxX = Math.max(maxX, n.x + n.radius);
      minY = Math.min(minY, n.y - n.radius);
      maxY = Math.max(maxY, n.y + n.radius);
    }

    const pad = 95;
    const spanX = Math.max(120, maxX - minX);
    const spanY = Math.max(120, maxY - minY);
    const scale = Math.min(
      1.65,
      Math.max(0.18, Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY))
    );
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const nextT = zoomIdentity
      .translate(width / 2 - cx * scale, height / 2 - cy * scale)
      .scale(scale);

    if (animated) {
      // Smooth manual interpolation so we don't need d3-transition package
      const start = transformRef.current;
      const t0 = performance.now();
      const dur = 280;
      const step = (now: number) => {
        const p = Math.min(1, (now - t0) / dur);
        const ease = 1 - Math.pow(1 - p, 3);
        const k = start.k + (nextT.k - start.k) * ease;
        const x = start.x + (nextT.x - start.x) * ease;
        const y = start.y + (nextT.y - start.y) * ease;
        const interp = zoomIdentity.translate(x, y).scale(k);
        select(canvas).call(zb.transform, interp);
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    } else {
      select(canvas).call(zb.transform, nextT);
    }
  }, []);

  const flyToNode = useCallback((nodeId: string) => {
    const canvas = canvasRef.current;
    const zb = zoomBehaviorRef.current;
    const target = nodesRef.current.find((n) => n.id === nodeId);
    if (!canvas || !zb || !target) return;

    const { width, height } = sizeRef.current;
    const nextScale = Math.max(1.25, Math.min(2.1, transformRef.current.k));
    const nextT = zoomIdentity
      .translate(width / 2 - target.x * nextScale, height / 2 - target.y * nextScale)
      .scale(nextScale);

    const start = transformRef.current;
    const t0 = performance.now();
    const dur = 320;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const ease = 1 - Math.pow(1 - p, 3);
      const interp = zoomIdentity
        .translate(start.x + (nextT.x - start.x) * ease, start.y + (nextT.y - start.y) * ease)
        .scale(start.k + (nextT.k - start.k) * ease);
      select(canvas).call(zb.transform, interp);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);

    selectedIdRef.current = target.id;
    setSelectedNode(target);
    dirtyRef.current = true;
  }, []);

  // Build / refresh d3-force simulation when payload changes
  useEffect(() => {
    if (!payload) return;
    simRef.current?.stop();

    const prevPos = new Map(nodesRef.current.map((n) => [n.id, { x: n.x, y: n.y }]));
    const topFolders = Array.from(new Set(payload.nodes.map((n) => n.topFolder))).sort((a, b) =>
      a.localeCompare(b, 'ru')
    );
    const clusterRingR = Math.max(170, Math.min(480, Math.sqrt(payload.nodes.length) * 48));
    const clusterCenters = new Map<string, { x: number; y: number }>();
    topFolders.forEach((f, idx) => {
      if (topFolders.length === 1) {
        clusterCenters.set(f, { x: 0, y: 0 });
      } else {
        const angle = (idx / topFolders.length) * Math.PI * 2 - Math.PI / 2;
        clusterCenters.set(f, {
          x: Math.cos(angle) * clusterRingR,
          y: Math.sin(angle) * clusterRingR,
        });
      }
    });

    const simNodes: SimNode[] = payload.nodes.map((n, i) => {
      const prev = prevPos.get(n.id);
      const center = clusterCenters.get(n.topFolder) ?? { x: 0, y: 0 };
      // Deterministic golden-angle offset within folder constellation
      const theta = i * 2.399963229728653;
      const spread = 24 + Math.sqrt((i % 19) + 1) * 18;
      return {
        ...n,
        radius: computeNodeRadius(n),
        x: prev ? prev.x : center.x + Math.cos(theta) * spread,
        y: prev ? prev.y : center.y + Math.sin(theta) * spread,
      };
    });

    const nodeSet = new Set(simNodes.map((n) => n.id));
    const simEdges: SimEdge[] = payload.edges
      .filter((e) => nodeSet.has(e.source) && nodeSet.has(e.target))
      .map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        kind: e.kind,
        weight: e.weight,
        label: e.label,
        sharedTags: e.sharedTags,
      }));

    // Adjacency map for instant hover/focus highlighting
    const adj = new Map<string, Set<string>>();
    for (const e of payload.edges) {
      if (!adj.has(e.source)) adj.set(e.source, new Set());
      if (!adj.has(e.target)) adj.set(e.target, new Set());
      adj.get(e.source)!.add(e.target);
      adj.get(e.target)!.add(e.source);
    }

    nodesRef.current = simNodes;
    edgesRef.current = simEdges;
    adjRef.current = adj;

    const sim = forceSimulation<SimNode>(simNodes)
      .alphaDecay(0.032)
      .velocityDecay(0.42)
      .force(
        'link',
        forceLink<SimNode, SimEdge>(simEdges)
          .id((d) => d.id)
          .distance((e) => {
            if (e.kind === 'reply') return linkDistance * 0.72;
            if (e.kind === 'tag') return linkDistance * 1.65;
            if (e.kind === 'manual') return linkDistance * 0.95;
            return linkDistance;
          })
          .strength((e) => {
            if (e.kind === 'reply') return 0.62;
            if (e.kind === 'manual') return 0.5;
            if (e.kind === 'tag') return 0.065;
            return 0.42;
          })
      )
      .force(
        'charge',
        forceManyBody<SimNode>()
          .strength((d) => -repulsion * (1 + Math.min(d.degree, 12) * 0.08))
          .distanceMax(720)
          .theta(0.9)
      )
      .force(
        'collide',
        forceCollide<SimNode>()
          .radius((d) => d.radius + (simNodes.length > 250 ? 9 : 19))
          .iterations(2)
      )
      .force(
        'clusterX',
        forceX<SimNode>((d) =>
          clusterStrength > 0 ? (clusterCenters.get(d.topFolder)?.x ?? 0) : 0
        ).strength(clusterStrength > 0 ? clusterStrength : 0.035)
      )
      .force(
        'clusterY',
        forceY<SimNode>((d) =>
          clusterStrength > 0 ? (clusterCenters.get(d.topFolder)?.y ?? 0) : 0
        ).strength(clusterStrength > 0 ? clusterStrength : 0.035)
      );

    simRef.current = sim;

    // Pre-warm layout synchronously so first paint is calm and well-formed
    const warmTicks = simNodes.length > 600 ? 25 : simNodes.length > 200 ? 55 : 95;
    sim.stop();
    for (let i = 0; i < warmTicks; i++) sim.tick();

    sim.on('tick', () => {
      dirtyRef.current = true;
    });

    if (!frozen) {
      sim.alpha(0.16).restart();
    }

    dirtyRef.current = true;
    requestAnimationFrame(() => {
      if (initialCenterId && nodeSet.has(initialCenterId)) {
        flyToNode(initialCenterId);
      } else {
        fitToView(false);
      }
    });

    return () => {
      sim.stop();
    };
    // Only re-build full simulation on new payload; physics sliders adjust smoothly below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload]);

  // Smoothly update physics parameters without resetting node coordinates
  useEffect(() => {
    const sim = simRef.current;
    if (!sim) return;

    const chargeForce = sim.force('charge') as ReturnType<typeof forceManyBody<SimNode>> | undefined;
    chargeForce?.strength((d) => -repulsion * (1 + Math.min(d.degree, 12) * 0.08));

    const lForce = sim.force('link') as ReturnType<typeof forceLink<SimNode, SimEdge>> | undefined;
    lForce?.distance((e) => {
      if (e.kind === 'reply') return linkDistance * 0.72;
      if (e.kind === 'tag') return linkDistance * 1.65;
      if (e.kind === 'manual') return linkDistance * 0.95;
      return linkDistance;
    });

    const nodes = nodesRef.current;
    const topFolders = Array.from(new Set(nodes.map((n) => n.topFolder))).sort((a, b) =>
      a.localeCompare(b, 'ru')
    );
    const ringR = Math.max(170, Math.min(480, Math.sqrt(nodes.length) * 48));
    const centers = new Map<string, { x: number; y: number }>();
    topFolders.forEach((f, idx) => {
      const a = (idx / Math.max(1, topFolders.length)) * Math.PI * 2 - Math.PI / 2;
      centers.set(
        f,
        topFolders.length === 1 ? { x: 0, y: 0 } : { x: Math.cos(a) * ringR, y: Math.sin(a) * ringR }
      );
    });
    sim.force(
      'clusterX',
      forceX<SimNode>((d) => (clusterStrength > 0 ? (centers.get(d.topFolder)?.x ?? 0) : 0)).strength(
        clusterStrength > 0 ? clusterStrength : 0.035
      )
    );
    sim.force(
      'clusterY',
      forceY<SimNode>((d) => (clusterStrength > 0 ? (centers.get(d.topFolder)?.y ?? 0) : 0)).strength(
        clusterStrength > 0 ? clusterStrength : 0.035
      )
    );

    if (frozen) {
      sim.stop();
    } else {
      sim.alpha(0.35).restart();
    }
    dirtyRef.current = true;
  }, [repulsion, linkDistance, clusterStrength, frozen]);

  // Trigger redraw on theme/visual flag changes
  useEffect(() => {
    dirtyRef.current = true;
  }, [theme, colorBy, showHalos, showArrows, showLabels, connectMode, searchQuery, selectedNode, connectSource]);

  // High-DPI ResizeObserver + Canvas render loop + zoom/pan/drag/hit-testing
  useEffect(() => {
    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    if (!wrapper || !canvas) return;

    const updateSize = () => {
      const rect = wrapper.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width));
      const height = Math.max(260, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      sizeRef.current = { width, height };
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      dirtyRef.current = true;
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(wrapper);

    const hitTestNode = (screenX: number, screenY: number): SimNode | null => {
      const t = transformRef.current;
      const wx = (screenX - t.x) / t.k;
      const wy = (screenY - t.y) / t.k;
      const nodes = nodesRef.current;
      if (nodes.length === 0) return null;

      // Quadtree lookup scales cleanly to thousands of nodes
      const qt = quadtree<SimNode>()
        .x((d) => d.x)
        .y((d) => d.y)
        .addAll(nodes);

      const searchRadius = 28 / Math.max(0.25, t.k);
      const nearest = qt.find(wx, wy, searchRadius);
      if (!nearest) return null;
      const dist = Math.hypot(nearest.x - wx, nearest.y - wy);
      const hitR = nearest.radius + 7 / Math.max(0.35, t.k);
      return dist <= hitR ? nearest : null;
    };

    const zb = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.14, 4.2])
      .filter((event) => {
        if (event.type === 'wheel') return true;
        if (event.type === 'dblclick') return false;
        if (event.type === 'mousedown') {
          if (event.button !== 0) return false;
          const rect = canvas.getBoundingClientRect();
          const hit = hitTestNode(event.clientX - rect.left, event.clientY - rect.top);
          return !hit; // Allow dragging nodes instead of panning
        }
        return true;
      })
      .on('zoom', (event) => {
        transformRef.current = event.transform;
        dirtyRef.current = true;
      });

    zoomBehaviorRef.current = zb;
    select(canvas).call(zb);

    const onPointerDown = (ev: MouseEvent) => {
      if (ev.button !== 0) return;
      const rect = canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      const hit = hitTestNode(sx, sy);

      if (hit) {
        dragNodeRef.current = hit;
        dragMovedRef.current = false;
        hit.fx = hit.x;
        hit.fy = hit.y;
        canvas.style.cursor = 'grabbing';
      } else if (!renderCfgRef.current.connectMode) {
        // Clicking empty canvas clears selection cleanly after tiny drag check
        const startX = sx;
        const startY = sy;
        const onUpEmpty = (upEv: MouseEvent) => {
          window.removeEventListener('mouseup', onUpEmpty);
          const ur = canvas.getBoundingClientRect();
          const moved = Math.hypot(upEv.clientX - ur.left - startX, upEv.clientY - ur.top - startY);
          if (moved < 4) {
            selectedIdRef.current = null;
            setSelectedNode(null);
            dirtyRef.current = true;
          }
        };
        window.addEventListener('mouseup', onUpEmpty);
      }
    };

    const onPointerMove = (ev: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      const t = transformRef.current;
      const wx = (sx - t.x) / t.k;
      const wy = (sy - t.y) / t.k;
      pointerWorldRef.current = { x: wx, y: wy };

      if (dragNodeRef.current) {
        const dn = dragNodeRef.current;
        if (Math.hypot(wx - dn.x, wy - dn.y) > 2.5) {
          dragMovedRef.current = true;
        }
        dn.fx = wx;
        dn.fy = wy;
        dn.x = wx;
        dn.y = wy;
        if (simRef.current && simRef.current.alpha() < 0.08) {
          simRef.current.alpha(0.18).restart();
        }
        dirtyRef.current = true;
        return;
      }

      const hit = hitTestNode(sx, sy);
      const nextHov = hit?.id ?? null;
      if (nextHov !== hoveredIdRef.current) {
        hoveredIdRef.current = nextHov;
        dirtyRef.current = true;
      }
      if (renderCfgRef.current.connectMode && connectSourceIdRef.current) {
        dirtyRef.current = true;
      }
      canvas.style.cursor = hit
        ? renderCfgRef.current.connectMode
          ? 'crosshair'
          : 'pointer'
        : 'grab';
    };

    const onPointerUp = () => {
      const dn = dragNodeRef.current;
      if (!dn) return;
      const wasDrag = dragMovedRef.current;
      dn.fx = null;
      dn.fy = null;
      dragNodeRef.current = null;
      canvas.style.cursor = 'pointer';

      if (!wasDrag) {
        // Connect mode click handling
        if (renderCfgRef.current.connectMode) {
          if (dn.unresolved) {
            onToast('Сначала создайте заметку из неразрешённой ссылки', 'info');
            return;
          }
          if (!connectSourceIdRef.current) {
            setConnectSource(dn);
            connectSourceIdRef.current = dn.id;
            onToast(`Выбран источник «${dn.title}». Нажмите на целевую заметку.`, 'info');
          } else if (connectSourceIdRef.current === dn.id) {
            setConnectSource(null);
            connectSourceIdRef.current = null;
          } else {
            setConnectTarget(dn);
          }
          dirtyRef.current = true;
          return;
        }

        // Double click detection -> open note editor directly
        const now = Date.now();
        if (
          lastClickRef.current &&
          lastClickRef.current.id === dn.id &&
          now - lastClickRef.current.time < 340
        ) {
          lastClickRef.current = null;
          if (dn.unresolved) {
            onCreateUnresolvedNote(dn.title);
          } else {
            onOpenNote(dn.id);
          }
          return;
        }
        lastClickRef.current = { id: dn.id, time: now };

        selectedIdRef.current = dn.id;
        setSelectedNode(dn);
        dirtyRef.current = true;
      }
    };

    const onMouseLeave = () => {
      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null;
        dirtyRef.current = true;
      }
      pointerWorldRef.current = null;
    };

    canvas.addEventListener('mousedown', onPointerDown);
    window.addEventListener('mousemove', onPointerMove);
    window.addEventListener('mouseup', onPointerUp);
    canvas.addEventListener('mouseleave', onMouseLeave);

    const drawFrame = () => {
      if (dirtyRef.current) {
        dirtyRef.current = false;
        renderCanvas(canvas);
      }
      rafRef.current = requestAnimationFrame(drawFrame);
    };

    const renderCanvas = (cvs: HTMLCanvasElement) => {
      const ctx = cvs.getContext('2d');
      if (!ctx) return;

      const { width, height } = sizeRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const t = transformRef.current;
      const cfg = renderCfgRef.current;
      const isDark = cfg.theme === 'dark';

      const nodes = nodesRef.current;
      const edges = edgesRef.current;
      const adj = adjRef.current;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Background
      ctx.fillStyle = isDark ? '#13161A' : '#F7F4EE';
      ctx.fillRect(0, 0, width, height);

      // Subtle architectural dot grid moving with pan/zoom
      const baseStep = 32;
      const step = baseStep * t.k;
      if (step >= 10) {
        const dotAlpha = Math.min(0.24, Math.max(0.05, (step - 10) / 140));
        ctx.fillStyle = isDark
          ? `rgba(186, 194, 204, ${dotAlpha * 0.65})`
          : `rgba(105, 98, 86, ${dotAlpha})`;
        const offX = ((t.x % step) + step) % step;
        const offY = ((t.y % step) + step) % step;
        const r = t.k > 1.5 ? 1.25 : 1;
        for (let gx = offX; gx < width; gx += step) {
          for (let gy = offY; gy < height; gy += step) {
            ctx.fillRect(gx, gy, r, r);
          }
        }
      }

      // Compute focus state
      const activeId = hoveredIdRef.current || selectedIdRef.current || connectSourceIdRef.current;
      const neighbors = activeId ? adj.get(activeId) ?? new Set<string>() : null;
      const queryLower = cfg.searchQuery.trim().toLowerCase();
      const maxDeg = nodes.reduce((m, n) => Math.max(m, n.degree), 1);

      const getNodeColor = (n: SimNode): string => {
        if (n.unresolved) return isDark ? '#70757D' : '#8A8F94';
        if (cfg.colorBy === 'type') {
          const meta = NOTE_TYPE_META[n.type] ?? NOTE_TYPE_META.note;
          return isDark ? meta.colorDark : meta.colorLight;
        }
        if (cfg.colorBy === 'degree') {
          return getDegreeColor(n.degree, maxDeg, cfg.theme);
        }
        return getFolderColor(n.topFolder, cfg.theme);
      };

      ctx.save();
      ctx.translate(t.x, t.y);
      ctx.scale(t.k, t.k);

      // 1. Subtle folder constellation halos (anti-hairball spatial anchoring!)
      if (cfg.showHalos && cfg.colorBy === 'folder' && cfg.clusterStrength > 0.02 && nodes.length > 2) {
        const groups = new Map<string, SimNode[]>();
        for (const n of nodes) {
          if (n.unresolved) continue;
          const arr = groups.get(n.topFolder) ?? [];
          arr.push(n);
          groups.set(n.topFolder, arr);
        }

        for (const [folderName, members] of groups.entries()) {
          if (members.length < 2) continue;
          let cx = 0;
          let cy = 0;
          for (const m of members) {
            cx += m.x;
            cy += m.y;
          }
          cx /= members.length;
          cy /= members.length;

          // Compute soft std-like radius ignoring far-flung outliers pulled across graph
          const dists = members.map((m) => Math.hypot(m.x - cx, m.y - cy)).sort((a, b) => a - b);
          const p80 = dists[Math.floor((dists.length - 1) * 0.82)] ?? 50;
          const haloR = Math.min(280, Math.max(58, p80 + 44));
          const col = getFolderColor(folderName, cfg.theme);

          const grad = ctx.createRadialGradient(cx, cy, haloR * 0.15, cx, cy, haloR);
          grad.addColorStop(0, hexToRgba(col, isDark ? 0.085 : 0.075));
          grad.addColorStop(0.7, hexToRgba(col, isDark ? 0.035 : 0.03));
          grad.addColorStop(1, hexToRgba(col, 0));

          ctx.beginPath();
          ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
          ctx.fillStyle = grad;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(cx, cy, haloR * 0.92, 0, Math.PI * 2);
          ctx.strokeStyle = hexToRgba(col, isDark ? 0.12 : 0.12);
          ctx.lineWidth = 1 / t.k;
          ctx.setLineDash([4 / t.k, 5 / t.k]);
          ctx.stroke();
          ctx.setLineDash([]);

          // Faint editorial watermark label at top edge of cluster
          const wmSize = Math.max(9.5, Math.min(13, 11 / Math.sqrt(t.k)));
          ctx.font = `600 ${wmSize}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = hexToRgba(col, activeId ? 0.25 : isDark ? 0.48 : 0.52);
          ctx.fillText(folderName.toUpperCase(), cx, cy - haloR * 0.88 - 4 / t.k);
        }
      }

      // 2. Connect-mode live rubber-band line
      if (cfg.connectMode && connectSourceIdRef.current && pointerWorldRef.current) {
        const src = nodes.find((n) => n.id === connectSourceIdRef.current);
        if (src) {
          ctx.beginPath();
          ctx.setLineDash([5 / t.k, 4 / t.k]);
          ctx.strokeStyle = isDark ? '#DE8268' : '#B85D43';
          ctx.lineWidth = 2 / t.k;
          ctx.moveTo(src.x, src.y);
          ctx.lineTo(pointerWorldRef.current.x, pointerWorldRef.current.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // 3. Draw edges (tag edges first, then direct wiki/reply/manual on top)
      const edgeLabelsToDraw: Array<{ x: number; y: number; text: string; color: string }> = [];

      for (let pass = 0; pass < 2; pass++) {
        for (const e of edges) {
          const isTag = e.kind === 'tag';
          if (pass === 0 && !isTag) continue;
          if (pass === 1 && isTag) continue;

          const s = e.source as SimNode;
          const tgt = e.target as SimNode;
          if (typeof s === 'string' || typeof tgt === 'string') continue;

          const isConnectedToActive =
            Boolean(activeId) && (s.id === activeId || tgt.id === activeId);
          const isMuted = Boolean(activeId) && !isConnectedToActive;

          let strokeColor: string;
          let lineW: number;
          if (e.kind === 'manual') {
            strokeColor = isDark ? '#DE8268' : '#B85D43';
            lineW = isConnectedToActive ? 2.2 : 1.45;
            ctx.setLineDash([]);
          } else if (e.kind === 'reply') {
            strokeColor = isDark ? '#58AED6' : '#2D779B';
            lineW = isConnectedToActive ? 2.0 : 1.35;
            ctx.setLineDash([2.5 / t.k, 3.2 / t.k]);
          } else if (e.kind === 'tag') {
            strokeColor = isDark ? '#8B96A3' : '#7C7A72';
            lineW = isConnectedToActive ? 1.35 : 0.85;
            ctx.setLineDash([3.5 / t.k, 4.5 / t.k]);
          } else {
            strokeColor = isDark ? '#69857C' : '#536A62';
            lineW = isConnectedToActive ? 2.0 : 1.2;
            ctx.setLineDash([]);
          }

          ctx.globalAlpha = isMuted
            ? isTag
              ? 0.035
              : 0.09
            : isConnectedToActive
              ? 0.92
              : isTag
                ? isDark
                  ? 0.2
                  : 0.22
                : isDark
                  ? 0.45
                  : 0.4;

          ctx.lineWidth = lineW / Math.sqrt(Math.max(0.45, t.k));
          ctx.strokeStyle = strokeColor;

          // Subtle gentle curve on direct links so bidirectional pairs stay legible
          const dx = tgt.x - s.x;
          const dy = tgt.y - s.y;
          const dist = Math.hypot(dx, dy) || 1;
          const curveOffset = isTag ? 0 : Math.min(18, dist * 0.08);
          const mx = (s.x + tgt.x) / 2 - (dy / dist) * curveOffset;
          const my = (s.y + tgt.y) / 2 + (dx / dist) * curveOffset;

          ctx.beginPath();
          ctx.moveTo(s.x, s.y);
          if (curveOffset !== 0) {
            ctx.quadraticCurveTo(mx, my, tgt.x, tgt.y);
          } else {
            ctx.lineTo(tgt.x, tgt.y);
          }
          ctx.stroke();

          // Subtle directional arrowhead for wiki/manual/reply edges when zoomed in or focused
          if (
            cfg.showArrows &&
            !isTag &&
            !isMuted &&
            (isConnectedToActive || t.k >= 0.85) &&
            dist > s.radius + tgt.radius + 14
          ) {
            const angle = Math.atan2(tgt.y - my, tgt.x - mx);
            const tipX = tgt.x - Math.cos(angle) * (tgt.radius + 3.5);
            const tipY = tgt.y - Math.sin(angle) * (tgt.radius + 3.5);
            const arrowLen = (isConnectedToActive ? 7.2 : 5.4) / Math.sqrt(Math.max(0.55, t.k));
            ctx.setLineDash([]);
            ctx.fillStyle = strokeColor;
            ctx.beginPath();
            ctx.moveTo(tipX, tipY);
            ctx.lineTo(
              tipX - arrowLen * Math.cos(angle - 0.42),
              tipY - arrowLen * Math.sin(angle - 0.42)
            );
            ctx.lineTo(
              tipX - arrowLen * Math.cos(angle + 0.42),
              tipY - arrowLen * Math.sin(angle + 0.42)
            );
            ctx.closePath();
            ctx.fill();
          }

          // Edge semantic label on active focus
          if (isConnectedToActive && t.k >= 0.5) {
            const lbl =
              e.label ||
              (e.kind === 'tag' && e.sharedTags?.length
                ? `#${e.sharedTags.slice(0, 2).join(' #')}`
                : undefined);
            if (lbl) {
              edgeLabelsToDraw.push({
                x: (s.x + 2 * mx + tgt.x) / 4,
                y: (s.y + 2 * my + tgt.y) / 4,
                text: lbl,
                color: strokeColor,
              });
            }
          }
        }
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      // 4. Draw nodes
      for (const n of nodes) {
        const isActive = n.id === activeId;
        const isNeighbor = Boolean(neighbors && neighbors.has(n.id));
        const isSearchMatch =
          queryLower.length > 0 &&
          (n.title.toLowerCase().includes(queryLower) ||
            n.tags.some((tg) => tg.includes(queryLower)));
        const isMuted =
          (Boolean(activeId) && !isActive && !isNeighbor) ||
          (queryLower.length > 0 && !isSearchMatch && !isActive);

        const col = getNodeColor(n);
        const r = n.radius * (isActive ? 1.18 : 1);

        ctx.globalAlpha = isMuted ? 0.16 : 1;

        // Soft ambient halo for active, hovered, or search-matched node
        if (isActive || isSearchMatch || n.id === connectSourceIdRef.current) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 8 / Math.sqrt(Math.max(0.5, t.k)), 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba(col, isActive ? 0.26 : 0.2);
          ctx.fill();
        }

        // Subtle outer compass ring for pinned hub notes
        if (n.pinned && !n.unresolved) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 3.2, 0, Math.PI * 2);
          ctx.strokeStyle = hexToRgba(col, 0.55);
          ctx.lineWidth = 1.25;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        if (n.unresolved) {
          ctx.fillStyle = isDark ? '#1B1F24' : '#FCFBF8';
          ctx.fill();
          ctx.setLineDash([2.5, 2]);
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = col;
          ctx.fill();
          ctx.strokeStyle = isDark ? '#13161A' : '#F7F4EE';
          ctx.lineWidth = isActive ? 2.4 : 1.7;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      // 5. Screen-space anti-collision labels (crisp typography at every zoom level!)
      if (cfg.showLabels && nodes.length > 0) {
        // Draw edge relation pills first
        if (edgeLabelsToDraw.length > 0) {
          ctx.font = '500 10px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          for (const el of edgeLabelsToDraw.slice(0, 12)) {
            const sx = el.x * t.k + t.x;
            const sy = el.y * t.k + t.y;
            const tw = ctx.measureText(el.text).width + 10;
            ctx.fillStyle = isDark ? 'rgba(26, 30, 35, 0.92)' : 'rgba(255, 254, 250, 0.94)';
            ctx.strokeStyle = hexToRgba(el.color, 0.45);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(sx - tw / 2, sy - 8.5, tw, 17, 999);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = el.color;
            ctx.fillText(el.text, sx, sy + 0.5);
          }
        }

        const prioritized = [...nodes].sort((a, b) => {
          const score = (n: SimNode) => {
            if (n.id === hoveredIdRef.current) return 10000;
            if (n.id === selectedIdRef.current) return 9000;
            if (queryLower && n.title.toLowerCase().includes(queryLower)) return 8000;
            if (neighbors?.has(n.id)) return 5000 + n.degree;
            return (n.pinned ? 500 : 0) + n.degree * 10 + (n.unresolved ? -50 : 0);
          };
          return score(b) - score(a);
        });

        const placedBoxes: Array<[number, number, number, number]> = [];
        const baseFont = t.k > 1.3 ? 12 : t.k < 0.5 ? 10 : 11;

        for (const n of prioritized) {
          const sx = n.x * t.k + t.x;
          const sy = n.y * t.k + t.y;
          if (sx < -120 || sx > width + 120 || sy < -40 || sy > height + 40) continue;

          const isActive = n.id === activeId;
          const isNeighbor = Boolean(neighbors && neighbors.has(n.id));
          const isSearchMatch =
            queryLower.length > 0 && n.title.toLowerCase().includes(queryLower);

          // At wide zoom out, show only hubs unless focused/matched
          if (
            !isActive &&
            !isNeighbor &&
            !isSearchMatch &&
            t.k < 0.42 &&
            n.degree < Math.max(3, maxDeg * 0.45) &&
            !n.pinned
          ) {
            continue;
          }

          // When hovering/selecting a node, dim/hide unrelated labels for crystalline clarity
          if (activeId && !isActive && !isNeighbor && t.k < 1.15) continue;

          const maxLen = isActive ? 42 : t.k > 1.35 ? 34 : 26;
          const label = n.title.length > maxLen ? `${n.title.slice(0, maxLen - 1)}…` : n.title;

          ctx.font = `${isActive || isNeighbor || n.pinned ? 600 : 500} ${
            isActive ? baseFont + 1 : baseFont
          }px Inter, system-ui, sans-serif`;

          const tw = ctx.measureText(label).width;
          const padX = isActive || isNeighbor ? 6 : 3;
          const boxW = tw + padX * 2;
          const boxH = baseFont + 6;
          const bx = sx - boxW / 2;
          const by = sy + n.radius * t.k + 5;

          const collides = placedBoxes.some(
            ([px, py, pw, ph]) =>
              bx - 3 < px + pw && bx + boxW + 3 > px && by - 2 < py + ph && by + boxH + 2 > py
          );
          if (collides && !isActive) continue;
          placedBoxes.push([bx, by, boxW, boxH]);

          const muted = Boolean(activeId) && !isActive && !isNeighbor;
          ctx.globalAlpha = muted ? 0.22 : 1;

          // Subtle paper pill backdrop keeps text effortlessly legible over lines
          ctx.fillStyle = isActive
            ? isDark
              ? 'rgba(34, 39, 45, 0.96)'
              : 'rgba(255, 255, 255, 0.96)'
            : isDark
              ? 'rgba(19, 22, 26, 0.78)'
              : 'rgba(247, 244, 238, 0.84)';
          ctx.beginPath();
          ctx.roundRect(bx, by, boxW, boxH, 5);
          ctx.fill();

          if (isActive || isSearchMatch) {
            ctx.strokeStyle = hexToRgba(getNodeColor(n), 0.55);
            ctx.lineWidth = 1;
            ctx.stroke();
          }

          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = isActive
            ? isDark
              ? '#F2EEE5'
              : '#16191D'
            : n.unresolved
              ? isDark
                ? '#8A8F97'
                : '#7A7F85'
              : isDark
                ? '#D3CFC6'
                : '#2E3236';
          ctx.fillText(label, sx, by + boxH / 2 + 0.5);
        }
        ctx.globalAlpha = 1;
      }

      ctx.restore();
    };

    rafRef.current = requestAnimationFrame(drawFrame);

    return () => {
      ro.disconnect();
      cancelAnimationFrame(rafRef.current);
      canvas.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('mousemove', onPointerMove);
      window.removeEventListener('mouseup', onPointerUp);
      canvas.removeEventListener('mouseleave', onMouseLeave);
    };
  }, [onCreateUnresolvedNote, onOpenNote, onToast]);

  const zoomBy = (factor: number) => {
    const canvas = canvasRef.current;
    const zb = zoomBehaviorRef.current;
    if (!canvas || !zb) return;
    const t = transformRef.current;
    const { width, height } = sizeRef.current;
    const nextK = Math.min(4.2, Math.max(0.14, t.k * factor));
    const cx = (width / 2 - t.x) / t.k;
    const cy = (height / 2 - t.y) / t.k;
    const nextT = zoomIdentity
      .translate(width / 2 - cx * nextK, height / 2 - cy * nextK)
      .scale(nextK);
    select(canvas).call(zb.transform, nextT);
  };

  const restartLayout = () => {
    setFrozen(false);
    simRef.current?.alpha(0.75).restart();
  };

  const confirmManualLink = async () => {
    if (!connectSource || !connectTarget) return;
    setSavingLink(true);
    try {
      await api.addManualLink(connectSource.id, connectTarget.id, connectLabel.trim() || undefined);
      onToast(
        `Связано: «${connectSource.title}» → «${connectTarget.title}»`,
        'success'
      );
      setConnectSource(null);
      setConnectTarget(null);
      setConnectLabel('связано');
      setConnectMode(false);
      onManualLinkCreated();
    } catch (err) {
      onToast((err as Error).message, 'error');
    } finally {
      setSavingLink(false);
    }
  };

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !payload) return [];
    return payload.nodes
      .filter(
        (n) =>
          n.title.toLowerCase().includes(q) ||
          n.tags.some((tg) => tg.includes(q)) ||
          n.folder.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [searchQuery, payload]);

  const activeFiltersCount =
    (folder ? 1 : 0) +
    selectedTags.length +
    (noteType !== 'all' ? 1 : 0) +
    (datePreset !== 'all' ? 1 : 0) +
    (focusCenterId ? 1 : 0);

  const resetFilters = () => {
    setFolder('');
    setSelectedTags([]);
    setNoteType('all');
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setFocusCenterId(null);
    setSearchQuery('');
  };

  const selectedNodeEdges = useMemo(() => {
    if (!selectedNode || !payload) return [];
    const byId = new Map(payload.nodes.map((n) => [n.id, n]));
    return payload.edges
      .filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
      .map((e) => {
        const otherId = e.source === selectedNode.id ? e.target : e.source;
        const other = byId.get(otherId);
        return other
          ? {
              edge: e,
              other,
              direction: e.source === selectedNode.id ? 'out' : 'in',
            }
          : null;
      })
      .filter(Boolean) as Array<{ edge: GraphEdge; other: GraphNode; direction: 'out' | 'in' }>;
  }, [selectedNode, payload]);

  const topFoldersLegend = useMemo(() => {
    if (!payload) return [];
    return payload.folders.filter((f) => f !== 'Несозданные').slice(0, 7);
  }, [payload]);

  return (
    <div ref={wrapperRef} className="relative flex-1 h-full w-full overflow-hidden select-none">
      <canvas ref={canvasRef} className="block w-full h-full" />

      {/* Top floating filter & search bar */}
      <div className="absolute top-3.5 left-3.5 right-3.5 z-20 flex flex-wrap items-center gap-2 pointer-events-none">
        {/* Node search & fly-to */}
        <div
          className="relative pointer-events-auto flex items-center gap-1.5 px-2.5 h-9 rounded-xl border text-[13px]"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 92%, transparent)',
            borderColor: 'var(--border-strong)',
            backdropFilter: 'blur(10px)',
            boxShadow: 'var(--shadow-sm)',
          }}
        >
          <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onFocus={() => setSearchOpen(true)}
            onBlur={() => setTimeout(() => setSearchOpen(false), 160)}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Найти узел на графе…"
            className="w-44 bg-transparent outline-none text-[var(--ink)] placeholder:text-[var(--ink-muted)] text-[12.5px]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          {searchOpen && searchMatches.length > 0 && (
            <div
              className="absolute left-0 top-10 w-72 rounded-xl border p-1 z-30 max-h-64 overflow-y-auto"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                boxShadow: 'var(--shadow-md)',
              }}
            >
              {searchMatches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    flyToNode(m.id);
                    setSearchOpen(false);
                  }}
                  className="w-full text-left flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[12.5px]"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: getFolderColor(m.topFolder, theme) }}
                  />
                  <span className="truncate flex-1 text-[var(--ink)]">{m.title}</span>
                  <span className="text-[11px] text-[var(--ink-muted)] shrink-0">
                    {m.folder || 'Корень'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Filter pills group */}
        <div
          className="pointer-events-auto flex flex-wrap items-center gap-1.5 px-2 py-1 rounded-xl border text-[12px]"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 92%, transparent)',
            borderColor: 'var(--border)',
            backdropFilter: 'blur(10px)',
            boxShadow: 'var(--shadow-sm)',
          }}
        >
          {/* Folder filter */}
          <label className="flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-[var(--bg-subtle)] cursor-pointer">
            <Folder className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
            <select
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              className="bg-transparent outline-none text-[12px] text-[var(--ink)] cursor-pointer max-w-[130px]"
              aria-label="Фильтр по папке"
            >
              <option value="">Все папки</option>
              {foldersFlat.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>

          <span className="h-4 w-px bg-[var(--border)]" />

          {/* Tag multi-select */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowTagPicker((v) => !v)}
              className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)] transition-colors"
              style={{
                backgroundColor: selectedTags.length > 0 ? 'var(--tag-bg)' : undefined,
                color: selectedTags.length > 0 ? 'var(--tag-ink)' : 'var(--ink)',
              }}
            >
              <Hash className="w-3.5 h-3.5 opacity-70" />
              <span>
                {selectedTags.length === 0
                  ? 'Теги'
                  : selectedTags.length === 1
                    ? `#${selectedTags[0]}`
                    : `Теги (${selectedTags.length})`}
              </span>
            </button>
            {showTagPicker && (
              <div
                className="absolute left-0 top-9 w-64 rounded-xl border p-2 z-30"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                  boxShadow: 'var(--shadow-md)',
                }}
              >
                <div className="flex items-center justify-between px-1 pb-1.5 mb-1 border-b text-[11px] text-[var(--ink-muted)]">
                  <span>Фильтр по тегам</span>
                  {selectedTags.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedTags([])}
                      className="text-[var(--accent)] hover:underline"
                    >
                      Сбросить
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1 max-h-48 overflow-y-auto py-0.5">
                  {allTags.map((tg) => {
                    const active = selectedTags.includes(tg.tag);
                    return (
                      <button
                        key={tg.tag}
                        type="button"
                        onClick={() =>
                          setSelectedTags((prev) =>
                            active ? prev.filter((x) => x !== tg.tag) : [...prev, tg.tag]
                          )
                        }
                        className="px-2 py-0.5 rounded-full text-[11.5px] border transition-colors"
                        style={{
                          backgroundColor: active ? 'var(--accent)' : 'var(--bg-subtle)',
                          borderColor: active ? 'var(--accent)' : 'transparent',
                          color: active ? '#FCFBF8' : 'var(--ink-secondary)',
                        }}
                      >
                        #{tg.tag} <span className="opacity-65">{tg.count}</span>
                      </button>
                    );
                  })}
                  {allTags.length === 0 && (
                    <span className="text-[11.5px] text-[var(--ink-muted)] px-1">
                      Тегов пока нет
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          <span className="h-4 w-px bg-[var(--border)]" />

          {/* Content type filter */}
          <label className="flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-[var(--bg-subtle)] cursor-pointer">
            <Filter className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
            <select
              value={noteType}
              onChange={(e) => setNoteType(e.target.value as NoteType | 'all')}
              className="bg-transparent outline-none text-[12px] text-[var(--ink)] cursor-pointer"
              aria-label="Фильтр по типу"
            >
              <option value="all">Все типы</option>
              {(Object.keys(NOTE_TYPE_META) as NoteType[]).map((k) => (
                <option key={k} value={k}>
                  {NOTE_TYPE_META[k].label}
                </option>
              ))}
            </select>
          </label>

          <span className="h-4 w-px bg-[var(--border)]" />

          {/* Date filter */}
          <label className="flex items-center gap-1 px-1.5 py-1 rounded-lg hover:bg-[var(--bg-subtle)] cursor-pointer">
            <Calendar className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
            <select
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value as DatePreset)}
              className="bg-transparent outline-none text-[12px] text-[var(--ink)] cursor-pointer"
              aria-label="Фильтр по дате"
            >
              <option value="all">Всё время</option>
              <option value="7d">7 дней</option>
              <option value="30d">30 дней</option>
              <option value="90d">90 дней</option>
              <option value="custom">Свой период</option>
            </select>
          </label>

          {datePreset === 'custom' && (
            <div className="flex items-center gap-1 pl-1">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="px-1.5 py-0.5 rounded border text-[11px] bg-[var(--bg-editor)] text-[var(--ink)]"
              />
              <span className="text-[var(--ink-muted)]">—</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="px-1.5 py-0.5 rounded border text-[11px] bg-[var(--bg-editor)] text-[var(--ink)]"
              />
            </div>
          )}

          {activeFiltersCount > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11.5px] font-medium hover:opacity-85"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <X className="w-3 h-3" />
              Сбросить ({activeFiltersCount})
            </button>
          )}
        </div>

        {/* Right action buttons */}
        <div className="ml-auto pointer-events-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setConnectMode((v) => !v);
              setConnectSource(null);
              setConnectTarget(null);
            }}
            className="flex items-center gap-1.5 px-3 h-9 rounded-xl border text-[12.5px] font-medium transition-colors"
            style={{
              backgroundColor: connectMode
                ? 'var(--accent)'
                : 'color-mix(in srgb, var(--bg-elevated) 92%, transparent)',
              borderColor: connectMode ? 'var(--accent)' : 'var(--border-strong)',
              color: connectMode ? '#FCFBF8' : 'var(--ink)',
              backdropFilter: 'blur(10px)',
              boxShadow: 'var(--shadow-sm)',
            }}
            title="Вручную связать две любые заметки прямо на графе"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>{connectMode ? 'Отмена связи' : 'Связать'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPhysics((v) => !v)}
            className="flex items-center gap-1.5 px-3 h-9 rounded-xl border text-[12.5px] font-medium transition-colors"
            style={{
              backgroundColor: showPhysics
                ? 'var(--accent-soft)'
                : 'color-mix(in srgb, var(--bg-elevated) 92%, transparent)',
              borderColor: showPhysics ? 'var(--accent-border)' : 'var(--border-strong)',
              color: showPhysics ? 'var(--accent)' : 'var(--ink)',
              backdropFilter: 'blur(10px)',
              boxShadow: 'var(--shadow-sm)',
            }}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Вид и физика</span>
          </button>
        </div>
      </div>

      {/* Connect mode helper banner */}
      {connectMode && !connectTarget && (
        <div
          className="absolute top-16 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 px-4 py-2 rounded-full border text-[12.5px]"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--accent)',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
          {!connectSource ? (
            <span>Режим связывания: нажмите на <b>первую</b> заметку</span>
          ) : (
            <span>
              От <b>«{connectSource.title}»</b> → выберите <b>вторую</b> заметку
            </span>
          )}
        </div>
      )}

      {/* Neighborhood Focus banner */}
      {focusCenterId && (
        <div
          className="absolute top-16 left-3.5 z-20 flex items-center gap-2 px-3 py-1.5 rounded-xl border text-[12px]"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--accent-border)',
            boxShadow: 'var(--shadow-sm)',
          }}
        >
          <Compass className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span>Фокус на окружении</span>
          <div className="flex items-center rounded-lg overflow-hidden border">
            <button
              type="button"
              onClick={() => setFocusDepth(1)}
              className="px-2 py-0.5 text-[11px]"
              style={{
                backgroundColor: focusDepth === 1 ? 'var(--accent-soft)' : 'transparent',
                color: focusDepth === 1 ? 'var(--accent)' : 'var(--ink-muted)',
              }}
            >
              1 шаг
            </button>
            <button
              type="button"
              onClick={() => setFocusDepth(2)}
              className="px-2 py-0.5 text-[11px]"
              style={{
                backgroundColor: focusDepth === 2 ? 'var(--accent-soft)' : 'transparent',
                color: focusDepth === 2 ? 'var(--accent)' : 'var(--ink-muted)',
              }}
            >
              2 шага
            </button>
          </div>
          <button
            type="button"
            onClick={() => setFocusCenterId(null)}
            className="text-[var(--ink-muted)] hover:text-[var(--ink)] ml-1"
            title="Показать весь граф"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Collapsible Display & Physics Tuning Popover */}
      {showPhysics && (
        <div
          className="absolute top-16 right-3.5 z-30 w-76 rounded-2xl border p-4 space-y-4 max-h-[calc(100%-6rem)] overflow-y-auto"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 96%, transparent)',
            borderColor: 'var(--border-strong)',
            backdropFilter: 'blur(14px)',
            boxShadow: 'var(--shadow-lg)',
          }}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] font-semibold text-[var(--ink)]">Настройки графа</h3>
            <button
              type="button"
              onClick={() => setShowPhysics(false)}
              className="p-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Color mode */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--ink-muted)]">
              Цвет узлов
            </div>
            <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[var(--bg-subtle)] text-[11.5px]">
              {(
                [
                  ['folder', 'Папки'],
                  ['type', 'Типы'],
                  ['degree', 'Связи'],
                ] as Array<[ColorBy, string]>
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setColorBy(k)}
                  className="py-1 rounded-md font-medium transition-all"
                  style={{
                    backgroundColor: colorBy === k ? 'var(--bg-elevated)' : 'transparent',
                    color: colorBy === k ? 'var(--ink)' : 'var(--ink-secondary)',
                    boxShadow: colorBy === k ? 'var(--shadow-sm)' : 'none',
                  }}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* Edge & node layers */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--ink-muted)]">
              Типы связей и слои
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[12px]">
              {[
                ['Wiki [[…]]', includeWiki, setIncludeWiki],
                ['Ручные связи', includeManual, setIncludeManual],
                ['Ответы Telegram', includeReply, setIncludeReply],
                ['Общие #теги', includeTagEdges, setIncludeTagEdges],
                ['Одиночные узлы', includeOrphans, setIncludeOrphans],
                ['Пустые [[ссылки]]', includeUnresolved, setIncludeUnresolved],
                ['Ореолы папок', showHalos, setShowHalos],
                ['Стрелки', showArrows, setShowArrows],
                ['Подписи', showLabels, setShowLabels],
              ].map(([label, val, setter]) => (
                <label
                  key={label as string}
                  className="flex items-center gap-2 px-2 py-1 rounded-lg hover:bg-[var(--bg-subtle)] cursor-pointer text-[var(--ink-secondary)]"
                >
                  <input
                    type="checkbox"
                    checked={val as boolean}
                    onChange={(e) => (setter as (v: boolean) => void)(e.target.checked)}
                    className="accent-[var(--accent)] rounded"
                  />
                  <span className="truncate">{label as string}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Anti-hairball tag controls */}
          {includeTagEdges && (
            <div className="space-y-2.5 pt-2 border-t">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--ink-muted)]">
                Анти-шум для тегов
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[11.5px]">
                  <span className="text-[var(--ink-secondary)]">Мин. общих тегов</span>
                  <span className="font-mono-code text-[var(--ink)]">{minSharedTags}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={4}
                  step={1}
                  value={minSharedTags}
                  onChange={(e) => setMinSharedTags(Number(e.target.value))}
                  className="kontur-range"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[11.5px]">
                  <span className="text-[var(--ink-secondary)]">Макс. тег-рёбер на узел</span>
                  <span className="font-mono-code text-[var(--ink)]">{maxTagEdgesPerNode}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={8}
                  step={1}
                  value={maxTagEdgesPerNode}
                  onChange={(e) => setMaxTagEdgesPerNode(Number(e.target.value))}
                  className="kontur-range"
                />
              </div>
            </div>
          )}

          {/* Physics sliders */}
          <div className="space-y-2.5 pt-2 border-t">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--ink-muted)]">
              Физика (d3-force)
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11.5px]">
                <span className="text-[var(--ink-secondary)]">Отталкивание</span>
                <span className="font-mono-code text-[var(--ink)]">{repulsion}</span>
              </div>
              <input
                type="range"
                min={100}
                max={680}
                step={20}
                value={repulsion}
                onChange={(e) => setRepulsion(Number(e.target.value))}
                className="kontur-range"
              />
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11.5px]">
                <span className="text-[var(--ink-secondary)]">Дистанция связей</span>
                <span className="font-mono-code text-[var(--ink)]">{linkDistance} px</span>
              </div>
              <input
                type="range"
                min={60}
                max={240}
                step={10}
                value={linkDistance}
                onChange={(e) => setLinkDistance(Number(e.target.value))}
                className="kontur-range"
              />
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-[11.5px]">
                <span className="text-[var(--ink-secondary)]">Кластеризация папок</span>
                <span className="font-mono-code text-[var(--ink)]">
                  {Math.round(clusterStrength * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={0.35}
                step={0.02}
                value={clusterStrength}
                onChange={(e) => setClusterStrength(Number(e.target.value))}
                className="kontur-range"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setFrozen((v) => !v)}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg border text-[12px] hover:bg-[var(--bg-subtle)]"
              >
                {frozen ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                {frozen ? 'Возобновить' : 'Заморозить'}
              </button>
              <button
                type="button"
                onClick={restartLayout}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg border text-[12px] hover:bg-[var(--bg-subtle)]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Пересчитать
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Selected Node Floating Preview Card */}
      {selectedNode && !showPhysics && (
        <div
          className="absolute top-16 right-3.5 z-20 w-80 rounded-2xl border overflow-hidden flex flex-col max-h-[calc(100%-6.5rem)]"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 96%, transparent)',
            borderColor: 'var(--border-strong)',
            backdropFilter: 'blur(14px)',
            boxShadow: 'var(--shadow-lg)',
          }}
        >
          <div className="p-4 border-b space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: getFolderColor(selectedNode.topFolder, theme) }}
                />
                <span>{selectedNode.folder || (selectedNode.unresolved ? 'Не создана' : 'Корень')}</span>
                <span className="opacity-40">·</span>
                <NoteTypeIcon type={selectedNode.type} className="w-3 h-3" />
                <span>{NOTE_TYPE_META[selectedNode.type]?.label}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedNode(null);
                  selectedIdRef.current = null;
                  requestDraw();
                }}
                className="p-0.5 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <h3 className="font-serif-editorial text-[17px] font-semibold leading-snug text-[var(--ink)]">
              {selectedNode.title}
            </h3>

            {selectedNode.tags.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {selectedNode.tags.slice(0, 6).map((tg) => (
                  <span
                    key={tg}
                    className="px-2 py-0.5 rounded-full text-[11px]"
                    style={{ backgroundColor: 'var(--tag-bg)', color: 'var(--tag-ink)' }}
                  >
                    #{tg}
                  </span>
                ))}
              </div>
            )}

            {selectedNode.excerpt && (
              <p className="text-[12.5px] leading-relaxed text-[var(--ink-secondary)] line-clamp-4 pt-1">
                {selectedNode.excerpt}
              </p>
            )}

            {!selectedNode.unresolved && (
              <div className="flex items-center gap-3 text-[11px] text-[var(--ink-muted)] pt-0.5">
                <span>{pluralRu(selectedNode.degree, 'связь', 'связи', 'связей')}</span>
                <span>·</span>
                <span>{pluralRu(selectedNode.wordCount, 'слово', 'слова', 'слов')}</span>
                <span>·</span>
                <span>{formatShortDate(selectedNode.createdAt)}</span>
              </div>
            )}
          </div>

          {selectedNodeEdges.length > 0 && (
            <div className="px-4 py-2.5 overflow-y-auto flex-1 space-y-1">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--ink-muted)] mb-1">
                Связанные узлы ({selectedNodeEdges.length})
              </div>
              {selectedNodeEdges.slice(0, 10).map(({ edge, other }) => (
                <button
                  key={edge.id}
                  type="button"
                  onClick={() => flyToNode(other.id)}
                  className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[12px] transition-colors"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: getFolderColor(other.topFolder, theme) }}
                  />
                  <span className="truncate flex-1 text-[var(--ink)]">{other.title}</span>
                  <span className="text-[10px] font-mono-code text-[var(--ink-muted)] shrink-0">
                    {edge.kind === 'manual'
                      ? edge.label || 'ручная'
                      : edge.kind === 'reply'
                        ? 'ответ'
                        : edge.kind === 'tag'
                          ? `#${edge.sharedTags?.length ?? 1}`
                          : 'wiki'}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div
            className="p-3 border-t flex flex-wrap gap-1.5"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
          >
            {selectedNode.unresolved ? (
              <button
                type="button"
                onClick={() => onCreateUnresolvedNote(selectedNode.title)}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-[12.5px] font-medium text-white"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                Создать заметку
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onOpenNote(selectedNode.id)}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl text-[12.5px] font-medium text-white transition-opacity hover:opacity-92"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <span>Открыть</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFocusCenterId(
                      focusCenterId === selectedNode.id ? null : selectedNode.id
                    );
                  }}
                  className="px-2.5 py-1.5 rounded-xl border text-[12px] hover:bg-[var(--bg-elevated)] text-[var(--ink-secondary)]"
                  style={{ backgroundColor: 'var(--bg-elevated)' }}
                  title="Показать только окружение этого узла"
                >
                  <Compass className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConnectMode(true);
                    setConnectSource(selectedNode);
                    onToast(
                      `Выберите второй узел для связи с «${selectedNode.title}»`,
                      'info'
                    );
                  }}
                  className="px-2.5 py-1.5 rounded-xl border text-[12px] hover:bg-[var(--bg-elevated)] text-[var(--ink-secondary)]"
                  style={{ backgroundColor: 'var(--bg-elevated)' }}
                  title="Создать ручную связь от этой заметки"
                >
                  <Link2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Manual link label confirmation dialog */}
      {connectSource && connectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-xs p-4">
          <div
            className="w-full max-w-md rounded-2xl border p-5 space-y-4"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-lg)',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold">Создать ручную связь</h3>
              <button
                type="button"
                onClick={() => setConnectTarget(null)}
                className="p-1 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-[var(--bg-subtle)] text-[13px] space-y-1">
              <div className="font-medium truncate">{connectSource.title}</div>
              <div className="text-[11px] text-[var(--ink-muted)]">↓ {connectLabel || 'связано'}</div>
              <div className="font-medium truncate">{connectTarget.title}</div>
            </div>
            <div className="space-y-1.5">
              <label className="text-[12px] text-[var(--ink-secondary)]">
                Тип связи (сохранится в YAML frontmatter)
              </label>
              <input
                type="text"
                value={connectLabel}
                onChange={(e) => setConnectLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') confirmManualLink();
                }}
                autoFocus
                placeholder="например: развивает, источник, контраргумент"
                className="w-full px-3 py-2 rounded-xl border bg-[var(--bg-editor)] text-[13px] outline-none focus:border-[var(--accent)]"
              />
              <div className="flex flex-wrap gap-1 pt-1">
                {RELATION_PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setConnectLabel(p)}
                    className="px-2 py-0.5 rounded-full text-[11px] border hover:border-[var(--accent)]"
                    style={{
                      backgroundColor: connectLabel === p ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      color: connectLabel === p ? 'var(--accent)' : 'var(--ink-secondary)',
                    }}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConnectTarget(null)}
                className="px-3.5 py-1.5 rounded-xl border text-[13px] hover:bg-[var(--bg-subtle)]"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={savingLink}
                onClick={confirmManualLink}
                className="px-4 py-1.5 rounded-xl text-[13px] font-medium text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                {savingLink ? 'Сохранение…' : 'Связать'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom-left subtle legend & stats */}
      <div
        className="absolute bottom-3.5 left-3.5 z-10 flex flex-wrap items-center gap-x-3.5 gap-y-1 px-3 py-2 rounded-xl border text-[11px] max-w-[calc(100%-11rem)]"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 88%, transparent)',
          borderColor: 'var(--border)',
          backdropFilter: 'blur(8px)',
        }}
      >
        <span className="font-mono-code font-medium text-[var(--ink)]">
          {payload
            ? `${pluralRu(payload.stats.visibleNodes, 'узел', 'узла', 'узлов')} · ${pluralRu(payload.stats.visibleEdges, 'связь', 'связи', 'связей')}`
            : 'Загрузка…'}
        </span>
        <span className="h-3 w-px bg-[var(--border)] hidden sm:inline-block" />
        <div className="hidden md:flex items-center gap-3 text-[var(--ink-muted)]">
          <span className="flex items-center gap-1">
            <span className="w-3.5 h-[1.5px] bg-[#536A62] inline-block" />
            wiki
          </span>
          <span className="flex items-center gap-1">
            <span className="w-3.5 h-[2px] bg-[#B85D43] inline-block" />
            ручная
          </span>
          <span className="flex items-center gap-1">
            <span className="w-3.5 border-t border-dotted border-[#2D779B] inline-block" />
            Telegram
          </span>
          {includeTagEdges && (
            <span className="flex items-center gap-1">
              <span className="w-3.5 border-t border-dashed border-[#82868B] inline-block" />
              теги
            </span>
          )}
        </div>
        {colorBy === 'folder' && topFoldersLegend.length > 0 && (
          <>
            <span className="h-3 w-px bg-[var(--border)] hidden lg:inline-block" />
            <div className="hidden lg:flex items-center gap-2.5 text-[var(--ink-secondary)]">
              {topFoldersLegend.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFolder((cur) => (cur === f ? '' : f === 'Корень' ? '' : f))}
                  className="flex items-center gap-1 hover:text-[var(--ink)] transition-colors"
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: getFolderColor(f, theme) }}
                  />
                  <span>{f}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Bottom-right zoom controls */}
      <div
        className="absolute bottom-3.5 right-3.5 z-10 flex items-center gap-0.5 p-1 rounded-xl border"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 92%, transparent)',
          borderColor: 'var(--border)',
          backdropFilter: 'blur(8px)',
          boxShadow: 'var(--shadow-sm)',
        }}
      >
        <button
          type="button"
          onClick={() => zoomBy(1.3)}
          className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
          title="Приблизить"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1 / 1.3)}
          className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
          title="Отдалить"
        >
          <Minus className="w-4 h-4" />
        </button>
        <span className="h-4 w-px bg-[var(--border)] mx-0.5" />
        <button
          type="button"
          onClick={() => fitToView(true)}
          className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
          title="Вместить весь граф"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Empty state */}
      {!loading && payload && payload.nodes.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div
            className="pointer-events-auto text-center px-6 py-5 rounded-2xl border max-w-sm space-y-2"
            style={{ backgroundColor: 'var(--bg-elevated)', boxShadow: 'var(--shadow-md)' }}
          >
            <div className="font-serif-editorial text-[16px] font-semibold">
              Узлы не найдены
            </div>
            <p className="text-[12.5px] text-[var(--ink-secondary)]">
              По текущим фильтрам нет подходящих заметок. Попробуйте сбросить фильтры или
              включить одиночные узлы.
            </p>
            {activeFiltersCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-1 px-3.5 py-1.5 rounded-xl text-[12.5px] font-medium text-white"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                Сбросить фильтры
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
