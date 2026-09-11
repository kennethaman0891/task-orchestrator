import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listFiles, type FileEntry } from '../api/client';
import type { Workspace } from '../workspace';
import type { TerminalEntry } from '../types';
import './TreeTab.css';

/**
 * TREE tab — an ACTUAL drawn tree (SVG), like a botanical illustration.
 *
 * The workspace root is the TRUNK rising from the ground at the bottom
 * center; top-level folders are BRANCHES fanning upward and outward from
 * the trunk top, nested subfolders are thinner STEMS, and files are LEAVES
 * at the branch tips — every connection an organic bezier limb.
 *
 * Interaction model (deliberately NOT an editor):
 *   • click a branch/stem  → it grows or folds its children
 *   • click a leaf/trunk   → selects it (nothing opens in the IDE)
 *   • selected node        → the node panel below shows its path with the
 *                            💬 comment editor and ➤ send-to-terminal buttons
 */

// ── Types ────────────────────────────────────────────────────────────────

interface TreeTabProps {
  workspaces?: Workspace[];
  activeId?: string | null;
  onSelectWorkspace: (id: string) => void;
  projectPath?: string;
  terminals?: Record<string, TerminalEntry>;
  onSendCommand?: (tty: string, command: string) => void | Promise<void>;
  onToast?: (msg: string, error?: boolean) => void;
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  depth: number;
  children: TreeNode[];
  loaded: boolean;
}

interface TreeComment {
  text: string;
  at: number;
}

/** Comments keyed by workspace id, then by node path. */
type CommentStore = Record<string, Record<string, TreeComment[]>>;

const COMMENTS_KEY = 'tto-tree-comments';

/** Dirs never descended into when growing the full tree. */
const GROW_IGNORE = new Set([
  'node_modules',
  '.git',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  'dist',
  'build',
  '.idea',
  '.cache',
  'vendor',
]);

const GROW_MAX_DEPTH = 4;
const GROW_MAX_NODES = 2500;

/**
 * Canvas geometry (px) — angular / radial botanical tree.
 * Branches grow outward from the trunk top at angles, forming a dome canopy.
 */
const TRUNK_H = 180; // ground → first branch level (trunk height)
const BRANCH_LEN = 160; // distance from trunk top to first-level branches (longer for space)
const BRANCH_DECAY = 0.6; // each level is this fraction of parent branch length
const ANGULAR_SPREAD = 160; // total angular spread at root level (degrees) — wider for less overlap
const SPREAD_DECAY = 0.65; // spread narrows by this factor at each deeper level
const GROUND_PAD = 60; // ground → canvas bottom (roots + name plaque)
const TOP_PAD = 50; // canopy headroom above the highest node
const PAD_X = 48; // side margins
const MIN_W = 640; // minimum canvas width
const JITTER_AMP = 6; // max deterministic jitter for organic feel
const LEAF_SCALE_MIN = 0.8; // min leaf size multiplier (bigger for canopy)
const LEAF_SCALE_MAX = 1.6; // max leaf size multiplier

/** Deterministic hash from a string — used for jitter, color, and sizing. */
function pathHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// ── Comment store helpers ────────────────────────────────────────────────

function loadComments(): CommentStore {
  try {
    const raw = localStorage.getItem(COMMENTS_KEY);
    return raw ? (JSON.parse(raw) as CommentStore) : {};
  } catch {
    return {};
  }
}

function saveComments(store: CommentStore): void {
  try {
    localStorage.setItem(COMMENTS_KEY, JSON.stringify(store));
  } catch {
    /* storage unavailable — comments stay session-only */
  }
}

// ── Tree building ────────────────────────────────────────────────────────

function toNodes(files: FileEntry[], parentPath: string, depth: number): TreeNode[] {
  return files
    .map((f) => ({
      name: f.name,
      path: parentPath ? `${parentPath}/${f.name}` : f.name,
      isDir: f.is_dir,
      depth,
      children: [],
      loaded: false,
    }))
    .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
}

/** Node role by depth — trunk (root), branch (top folder), stem (nested), leaf (file). */
type NodeRole = 'trunk' | 'branch' | 'stem' | 'leaf';
function roleOf(node: TreeNode): NodeRole {
  if (!node.isDir) return 'leaf';
  return node.depth === 0 ? 'trunk' : node.depth === 1 ? 'branch' : 'stem';
}

const ROLE_LABEL: Record<NodeRole, string> = {
  trunk: 'trunk',
  branch: 'branch',
  stem: 'stem',
  leaf: 'leaf',
};

/** Rich autumn palette — greens, amber, rust, yellow-green. */
const LEAF_PALETTE = [
  '#5cb860', '#72c976', '#88d68c', '#a0d490', // greens
  '#c4a830', '#d9a23c', '#d98e3c', '#cc7a30', // ambers
  '#c9584a', '#b84840', '#a83c35',             // rusts
  '#b7bf6a', '#98b85c',                         // yellow-greens
];
function leafColor(name: string): string {
  return LEAF_PALETTE[pathHash(name) % LEAF_PALETTE.length];
}
function leafScale(name: string): number {
  const t = (pathHash(name + 'sz') % 1000) / 1000;
  return LEAF_SCALE_MIN + t * (LEAF_SCALE_MAX - LEAF_SCALE_MIN);
}
function leafRotation(name: string): number {
  return ((pathHash(name + 'rot') % 51) - 25); // -25° to +25°
}

// ── Layout — vertical fan ────────────────────────────────────────────────

interface LaidNode {
  node: TreeNode;
  role: NodeRole;
  x: number;
  y: number;
  labelDY?: number; // vertical offset for collision-adjusted label
}

interface Layout {
  nodes: LaidNode[];
  limbs: { d: string; depth: number }[];
  trunk: string;
  groundY: number;
  rootX: number;
  width: number;
  height: number;
}

function hasMatchedDescendant(n: TreeNode, matches: Set<string>): boolean {
  return n.children.some((c) => matches.has(c.path) || hasMatchedDescendant(c, matches));
}

/**
 * Angular / radial tree layout — branches grow outward from the trunk top
 * at angles, forming a natural dome canopy silhouette.
 *
 * Root sits at the top of the trunk (bottom-center of the canvas).
 * Each child is placed at an angular offset from its parent and a radial
 * distance that decays with depth.  The result is a rounded crown where
 * items at the centre of the fan sit highest and items at the edges sit
 * lower — exactly like a real deciduous tree.
 */
function layoutTree(root: TreeNode, expanded: Set<string>, matches: Set<string> | null): Layout {
  const positions = new Map<string, { x: number; y: number }>();
  const parentOf = new Map<string, string | null>();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const DEG = Math.PI / 180;

  const visibleKids = (n: TreeNode): TreeNode[] =>
    n.children.filter((c) => !matches || matches.has(c.path) || hasMatchedDescendant(c, matches));

  /** Deterministic jitter — organic feel without randomness. */
  const jitter = (path: string, axis: 'x' | 'y'): number => {
    const v = ((pathHash(path + axis) % 13) - 6); // -6..+6
    return v * (JITTER_AMP / 6);
  };

  /**
   * Place a node and its visible expanded children using angular spread.
   * `parentAngle` is the direction the parent branch was pointing (radians,
   * 0 = straight up).  `spread` is the total angular range available for
   * this node's children (radians).
   */
  const place = (
    n: TreeNode,
    parentPath: string | null,
    parentX: number,
    parentY: number,
    parentAngle: number,
    spread: number,
    depth: number,
  ): void => {
    parentOf.set(n.path, parentPath);
    const px = parentX;
    const py = parentY;
    positions.set(n.path, { x: px, y: py });
    minX = Math.min(minX, px);
    maxX = Math.max(maxX, px);
    minY = Math.min(minY, py);
    maxY = Math.max(maxY, py);

    const growUp =
      n.isDir &&
      n.children.length > 0 &&
      (expanded.has(n.path) || (matches ? hasMatchedDescendant(n, matches) : false));
    if (!growUp) return;

    const kids = visibleKids(n);
    if (kids.length === 0) return;

    const dist = BRANCH_LEN * Math.pow(BRANCH_DECAY, depth - 1);
    const kidSpread = spread * SPREAD_DECAY;
    const startAngle = parentAngle - spread / 2;
    const angleStep = kids.length > 1 ? spread / (kids.length - 1) : 0;

    for (let i = 0; i < kids.length; i++) {
      const angle = kids.length === 1
        ? parentAngle
        : startAngle + angleStep * i;
      // Deterministic jitter on angle and distance
      const aj = ((pathHash(kids[i].path + 'aj') % 9) - 4) * 1.5 * DEG; // ±6°
      const dj = ((pathHash(kids[i].path + 'dj') % 7) - 3) * (dist * 0.04); // ±4%
      const a = angle + aj;
      const d = dist + dj;
      const cx = px + Math.sin(a) * d + jitter(kids[i].path, 'x');
      const cy = py - Math.cos(a) * d + jitter(kids[i].path, 'y');
      place(kids[i], n.path, cx, cy, a, kidSpread, depth + 1);
    }
  };

  // ── Place root at origin (0, 0) — we'll shift later ──
  const isExpanded = expanded.has(root.path) || (matches ? hasMatchedDescendant(root, matches) : false);
  positions.set(root.path, { x: 0, y: 0 });
  parentOf.set(root.path, null);

  if (isExpanded) {
    const kids = visibleKids(root);
    const dist = BRANCH_LEN;
    const spreadRad = ANGULAR_SPREAD * DEG;
    const startAngle = -spreadRad / 2;
    const angleStep = kids.length > 1 ? spreadRad / (kids.length - 1) : 0;
    for (let i = 0; i < kids.length; i++) {
      const angle = kids.length === 1 ? 0 : startAngle + angleStep * i;
      const aj = ((pathHash(kids[i].path + 'aj') % 9) - 4) * 1.5 * DEG;
      const dj = ((pathHash(kids[i].path + 'dj') % 7) - 3) * (dist * 0.04);
      const a = angle + aj;
      const d = dist + dj;
      const cx = Math.sin(a) * d + jitter(kids[i].path, 'x');
      const cy = -Math.cos(a) * d + jitter(kids[i].path, 'y');
      place(kids[i], root.path, cx, cy, a, spreadRad * SPREAD_DECAY, 1);
    }
  }

  // ── Compute canvas size and shift everything into positive space ──
  const treeW = maxX - minX;
  // minY is negative (above root), maxY is 0
  const shiftX = (treeW / 2) - (minX + maxX) / 2; // center horizontally
  const shiftY = -minY + TOP_PAD; // push highest node below TOP_PAD

  for (const [k, p] of positions) {
    positions.set(k, { x: p.x + shiftX + PAD_X, y: p.y + shiftY });
  }

  // ── Label collision avoidance — push overlapping labels apart ──
  const nodeCount = positions.size;
  if (nodeCount > 3) {
    const LABEL_H = 14; // estimated label height (px)
    const CHAR_W = 6.2; // estimated char width at 11px font
    const LABEL_PAD = 3; // padding around label
    const LABEL_Y_OFF = 18; // distance below node center to label top

    // Build label bounding boxes
    interface LabelBox { path: string; cx: number; cy: number; w: number; h: number }
    const labels: LabelBox[] = [];
    for (const [path, pos] of positions) {
      const node = findIn(root, path);
      if (!node) continue;
      const textW = node.name.length * CHAR_W + LABEL_PAD * 2;
      labels.push({
        path,
        cx: pos.x,
        cy: pos.y + LABEL_Y_OFF + LABEL_H / 2,
        w: textW + LABEL_PAD * 2,
        h: LABEL_H + LABEL_PAD,
      });
    }

    // Iterative force-directed overlap resolution
    const overlaps = (a: LabelBox, b: LabelBox): { dx: number; dy: number } | null => {
      const ox = (a.w / 2 + b.w / 2) - Math.abs(a.cx - b.cx);
      const oy = (a.h / 2 + b.h / 2) - Math.abs(a.cy - b.cy);
      if (ox <= 0 || oy <= 0) return null;
      // Push apart along the axis with less overlap
      if (ox < oy) return { dx: (a.cx < b.cx ? -ox / 2 : ox / 2), dy: 0 };
      return { dx: 0, dy: (a.cy < b.cy ? -oy / 2 : oy / 2) };
    };

    const boxMap = new Map<string, LabelBox>();
    for (const l of labels) boxMap.set(l.path, l);

    for (let iter = 0; iter < 20; iter++) {
      let anyOverlap = false;
      for (let i = 0; i < labels.length; i++) {
        for (let j = i + 1; j < labels.length; j++) {
          const ov = overlaps(labels[i], labels[j]);
          if (ov) {
            anyOverlap = true;
            labels[i].cx += ov.dx;
            labels[i].cy += ov.dy;
            labels[j].cx -= ov.dx;
            labels[j].cy -= ov.dy;
          }
        }
      }
      if (!anyOverlap) break;
    }

    // Apply adjusted label positions back — store as offset from node
    for (const l of labels) {
      const nodePos = positions.get(l.path)!;
      // We store the label y-offset so the renderer can use it
      (nodePos as { x: number; y: number; _labelDY?: number })._labelDY = l.cy - (nodePos.y + LABEL_Y_OFF);
    }
  }

  const width = Math.max(MIN_W, treeW + PAD_X * 2);
  const rootFinalY = shiftY; // root's Y in canvas coords
  const groundY = rootFinalY + TRUNK_H;
  const height = groundY + GROUND_PAD;
  const rootX = shiftX + PAD_X;

  // ── Limbs: child → parent organic bezier curves ──
  const limbs: { d: string; depth: number }[] = [];
  for (const [path, pos] of positions) {
    const pp = parentOf.get(path);
    if (pp == null) continue;
    const parent = positions.get(pp);
    if (!parent) continue;
    const childNode = findIn(root, path);
    const depth = childNode?.depth ?? 1;
    // Branches emerge from the parent node slightly below center
    const startY = pp === root.path ? parent.y + 28 : parent.y + 3;
    limbs.push({ d: organicLimb(parent.x, startY, pos.x, pos.y - 3, path), depth });
  }

  return {
    nodes: [...positions.entries()].map(([path, p]) => ({
      node: findIn(root, path)!,
      role: roleOf(findIn(root, path)!),
      x: p.x,
      y: p.y,
      labelDY: (p as { _labelDY?: number })._labelDY,
    })),
    limbs,
    trunk: trunkPath(rootX, groundY, TRUNK_H - 28),
    groundY,
    rootX,
    width,
    height,
  };
}

function findIn(n: TreeNode, path: string): TreeNode | null {
  if (n.path === path) return n;
  for (const c of n.children) {
    const hit = findIn(c, path);
    if (hit) return hit;
  }
  return null;
}

/**
 * Organic limb: cubic bezier with asymmetric control points and subtle
 * wobble.  Works for any direction (angular branches can go up-left,
 * up-right, or straight up from the trunk).
 */
function organicLimb(x1: number, y1: number, x2: number, y2: number, path: string): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.max(20, Math.sqrt(dx * dx + dy * dy));
  // Deterministic wobble per node
  const wx = ((pathHash(path + 'wx') % 11) - 5) * 1.5;
  const wy = ((pathHash(path + 'wy') % 9) - 4) * 1.2;
  // Control point 1: curves away from parent in the general direction of child,
  // but with a bias upward (negative y) to create natural branch arch
  const c1x = x1 + dx * 0.25 + wx;
  const c1y = y1 + dy * 0.15 - dist * 0.18 + wy;
  // Control point 2: arrives at child from below/side
  const c2x = x2 - dx * 0.1 + wx * 0.4;
  const c2y = y2 - dy * 0.1 + dist * 0.08 + wy * 0.4;
  return `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`;
}

/**
 * Organic trunk: wider base with root flare, slight mid-trunk bulge,
 * tapering to a narrower crown. Two cubic beziers give natural bark contour.
 */
function trunkPath(cx: number, groundY: number, h: number): string {
  const topW = 7;   // half-width at the crown
  const midW = 13;  // half-width at mid-trunk (slight bulge)
  const baseW = 17; // half-width at the base
  const flare = 28; // root flare spread
  const topY = groundY - h;
  const midY = groundY - h * 0.45;
  return [
    // Left side: base → mid → crown
    `M ${cx - flare} ${groundY}`,
    `C ${cx - flare * 0.85} ${groundY - h * 0.06}, ${cx - baseW} ${midY + h * 0.18}, ${cx - midW} ${midY}`,
    `C ${cx - midW * 0.88} ${midY - h * 0.2}, ${cx - topW * 1.05} ${topY + h * 0.08}, ${cx - topW} ${topY}`,
    // Crown top
    `L ${cx + topW} ${topY}`,
    // Right side: crown → mid → base
    `C ${cx + topW * 1.05} ${topY + h * 0.08}, ${cx + midW * 0.88} ${midY - h * 0.2}, ${cx + midW} ${midY}`,
    `C ${cx + baseW} ${midY + h * 0.18}, ${cx + flare * 0.85} ${groundY - h * 0.06}, ${cx + flare} ${groundY}`,
    `Z`,
  ].join(' ');
}

function updateNode(n: TreeNode, path: string, fn: (n: TreeNode) => TreeNode): TreeNode {
  if (n.path === path) return fn(n);
  if (n.children.length === 0) return n;
  let changed = false;
  const children = n.children.map((c) => {
    const nc = updateNode(c, path, fn);
    if (nc !== c) changed = true;
    return nc;
  });
  return changed ? { ...n, children } : n;
}

// ── Component ────────────────────────────────────────────────────────────

export function TreeTab({
  workspaces,
  activeId,
  onSelectWorkspace,
  projectPath,
  terminals,
  onSendCommand,
  onToast,
}: TreeTabProps) {
  const [root, setRoot] = useState<TreeNode | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(new Set());
  const [growing, setGrowing] = useState(false);
  const [growProgress, setGrowProgress] = useState(0);
  const [filter, setFilter] = useState('');
  const [comments, setComments] = useState<CommentStore>(loadComments);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<'info' | 'comment' | 'send'>('info');
  const [commentDraft, setCommentDraft] = useState('');
  const growAbort = useRef(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null);

  const activeWs = useMemo(
    () => workspaces?.find((w) => w.id === activeId) ?? null,
    [workspaces, activeId],
  );

  /** Terminals available in the selected workspace (panes with a tty). */
  const wsTerminals = useMemo(() => {
    if (!activeWs) return [];
    return activeWs.panes
      .filter((p) => p.tty)
      .map((p) => ({
        tty: p.tty!,
        pane: p.id,
        agent: terminals?.[p.tty!]?.agent ?? '',
      }));
  }, [activeWs, terminals]);

  // ── Load the trunk when the workspace (or its path) changes ────────────
  const loadTrunk = useCallback(async () => {
    if (!projectPath) {
      setRoot(null);
      return;
    }
    const trunkName = projectPath.split('/').filter(Boolean).pop() || projectPath;
    setRoot({
      name: trunkName,
      path: projectPath,
      isDir: true,
      depth: 0,
      children: [],
      loaded: false,
    });
    setExpanded(new Set([projectPath]));
    setSelectedPath(projectPath);
    setPanelTab('info');
    setLoadingDirs(new Set([projectPath]));
    try {
      const res = await listFiles(projectPath);
      const children = toNodes(res.files, projectPath, 1);
      setRoot({
        name: trunkName,
        path: projectPath,
        isDir: true,
        depth: 0,
        children,
        loaded: true,
      });
    } catch {
      onToast?.('Could not read the workspace folder', true);
      setRoot({
        name: trunkName,
        path: projectPath,
        isDir: true,
        depth: 0,
        children: [],
        loaded: true,
      });
    } finally {
      setLoadingDirs(new Set());
    }
  }, [projectPath, onToast]);

  useEffect(() => {
    void loadTrunk();
  }, [loadTrunk]);

  // ── Lazy-load one branch ───────────────────────────────────────────────
  const fetchChildren = useCallback(async (dir: TreeNode): Promise<TreeNode[]> => {
    const res = await listFiles(dir.path);
    return toNodes(res.files, dir.path, dir.depth + 1);
  }, []);

  const toggleDir = useCallback(
    async (node: TreeNode) => {
      if (!node.isDir) return;
      const wasExpanded = expanded.has(node.path);
      if (wasExpanded) {
        setExpanded((prev) => {
          const next = new Set(prev);
          next.delete(node.path);
          return next;
        });
        return;
      }
      if (node.loaded) {
        setExpanded((prev) => new Set(prev).add(node.path));
        return;
      }
      setLoadingDirs((prev) => new Set(prev).add(node.path));
      try {
        const children = await fetchChildren(node);
        setRoot((r) => (r ? updateNode(r, node.path, (n) => ({ ...n, children, loaded: true })) : r));
        setExpanded((prev) => new Set(prev).add(node.path));
      } catch {
        onToast?.(`Could not open ${node.name}`, true);
      } finally {
        setLoadingDirs((prev) => {
          const next = new Set(prev);
          next.delete(node.path);
          return next;
        });
      }
    },
    [expanded, fetchChildren, onToast],
  );

  // ── Grow the FULL tree (bounded BFS, heavy dirs skipped) ───────────────
  const growFullTree = useCallback(async () => {
    if (!root || growing) return;
    setGrowing(true);
    setGrowProgress(0);
    growAbort.current = false;
    try {
      let count = 1;
      const queue: TreeNode[] = [root];
      const newExpanded = new Set<string>([root.path]);
      while (queue.length > 0) {
        if (growAbort.current || count >= GROW_MAX_NODES) break;
        const dir = queue.shift()!;
        if (dir.depth >= GROW_MAX_DEPTH) continue;
        setGrowProgress(count);
        try {
          const children = await fetchChildren(dir);
          for (const c of children) {
            count += 1;
            if (c.isDir && !GROW_IGNORE.has(c.name)) queue.push(c);
          }
          setRoot((r) => (r ? updateNode(r, dir.path, (n) => ({ ...n, children, loaded: true })) : r));
          newExpanded.add(dir.path);
        } catch {
          /* unreadable dir — skip */
        }
      }
      setExpanded(newExpanded);
      onToast?.(
        count >= GROW_MAX_NODES
          ? `Tree grown (first ${GROW_MAX_NODES} entries) — use the filter to find anything`
          : `Full tree grown — ${count} nodes`,
      );
    } finally {
      setGrowing(false);
    }
  }, [root, growing, fetchChildren, onToast]);

  const collapseAll = useCallback(() => {
    if (!root) return;
    setExpanded(new Set([root.path]));
  }, [root]);

  // ── Selection & node panel ─────────────────────────────────────────────
  const findNode = useCallback(
    (path: string): TreeNode | null => (root ? findIn(root, path) : null),
    [root],
  );

  const selectedNode = selectedPath ? findNode(selectedPath) : null;

  const selectNode = useCallback(
    (n: LaidNode) => {
      setSelectedPath(n.node.path);
      if (n.node.isDir) void toggleDir(n.node);
      setPanelTab('info');
    },
    [toggleDir],
  );

  const nodeComments = useMemo(
    () => (activeId && selectedPath ? comments[activeId]?.[selectedPath] ?? [] : []),
    [comments, activeId, selectedPath],
  );

  const openCommentPanel = () => {
    setPanelTab('comment');
    setCommentDraft(nodeComments.map((c) => c.text).join('\n---\n'));
  };

  const saveComment = () => {
    if (!activeId || !selectedPath) return;
    const texts = commentDraft
      .split(/\n---\n/)
      .map((t) => t.trim())
      .filter(Boolean);
    setComments((prev) => {
      const next: CommentStore = { ...prev };
      const ws = { ...(next[activeId] ?? {}) };
      if (texts.length === 0) delete ws[selectedPath];
      else
        ws[selectedPath] = texts.map((t, i) => ({
          text: t,
          at: prev[activeId]?.[selectedPath]?.[i]?.at ?? Date.now(),
        }));
      next[activeId] = ws;
      saveComments(next);
      return next;
    });
    onToast?.(texts.length ? 'Comment saved' : 'Comment cleared');
  };

  const sendToTerminal = async (tty: string) => {
    if (!selectedNode) return;
    const q = selectedNode.path.replace(/'/g, "'\\''");
    const cmd = selectedNode.isDir ? `cd '${q}'` : `cat '${q}'`;
    try {
      await onSendCommand?.(tty, cmd);
      onToast?.(`${ROLE_LABEL[roleOf(selectedNode)]} → ${tty}`);
    } catch {
      onToast?.('Failed to send to terminal', true);
    }
  };

  // ── Filter ─────────────────────────────────────────────────────────────
  const filterActive = filter.trim().length > 0;
  const matches = useMemo(() => {
    if (!filterActive || !root) return null;
    const q = filter.trim().toLowerCase();
    const set = new Set<string>();
    const walk = (n: TreeNode): boolean => {
      let childHit = false;
      for (const c of n.children) childHit = walk(c) || childHit;
      const hit = n.name.toLowerCase().includes(q) || childHit;
      if (hit) set.add(n.path);
      return hit;
    };
    walk(root);
    return set;
  }, [filter, filterActive, root]);

  const layout = useMemo(
    () => (root ? layoutTree(root, expanded, matches) : null),
    [root, expanded, matches],
  );

  // ── Drag-to-pan ───────────────────────────────────────────────────────
  const onDragStart = (e: React.MouseEvent) => {
    const el = canvasRef.current;
    if (!el) return;
    // Only start drag on middle-click or when holding space — otherwise let
    // normal click/scroll work.  We use left-click drag always for simplicity
    // since the tree has no native drag.
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
    el.style.cursor = 'grabbing';
    el.style.userSelect = 'none';
  };

  const onDragMove = (e: React.MouseEvent) => {
    if (!dragRef.current) return;
    e.preventDefault();
    const el = canvasRef.current;
    if (!el) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    el.scrollLeft = dragRef.current.scrollLeft - dx;
    el.scrollTop = dragRef.current.scrollTop - dy;
  };

  const onDragEnd = () => {
    dragRef.current = null;
    const el = canvasRef.current;
    if (el) {
      el.style.cursor = '';
      el.style.userSelect = '';
    }
  };

  // ── Render ─────────────────────────────────────────────────────────────
  const commentCount = (path: string) => (activeId ? comments[activeId]?.[path]?.length ?? 0 : 0);

  return (
    <div className="tree-tab">
      {/* Workspace selector — which tree am I looking at */}
      <div className="tree-tab-ws">
        <span className="tree-tab-ws-label">🌳</span>
        <select
          className="tree-tab-ws-select"
          value={activeId || ''}
          onChange={(e) => onSelectWorkspace(e.target.value)}
        >
          {(workspaces ?? []).map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </div>

      {/* Toolbar */}
      <div className="tree-tab-toolbar">
        <button
          className="tree-tab-btn"
          onClick={growFullTree}
          disabled={growing || !root}
          title="Grow the whole tree at once (skips node_modules, .git, …)"
        >
          {growing ? `Growing… ${growProgress}` : '⇕ Grow full tree'}
        </button>
        <button className="tree-tab-btn" onClick={collapseAll} disabled={!root} title="Fold back to the trunk">
          ⇗ Fold
        </button>
      </div>
      <input
        className="tree-tab-filter"
        placeholder="Filter leaves…"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />

      {/* The drawn tree */}
      <div
        className="tree-canvas-scroll"
        ref={canvasRef}
        onMouseDown={onDragStart}
        onMouseMove={onDragMove}
        onMouseUp={onDragEnd}
        onMouseLeave={onDragEnd}
      >
        {!projectPath && (
          <div className="tree-tab-empty">
            <div className="tree-tab-empty-icon">🌳</div>
            <p>This workspace has no folder attached.</p>
            <p className="tree-tab-empty-sub">Open a project path for this workspace to grow its tree.</p>
          </div>
        )}
        {projectPath && !layout && <div className="tree-tab-empty">Growing the trunk…</div>}
        {layout && root && (
          <svg
            className="tree-svg"
            width={layout.width}
            height={layout.height}
            role="tree"
            aria-label="Workspace tree"
          >
            {/* Ground — soft organic curve instead of a harsh line */}
            <defs>
              <linearGradient id="tree-ground-fade" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="transparent" />
                <stop offset="30%" stopColor="#4a5248" stopOpacity="0.5" />
                <stop offset="50%" stopColor="#525c50" stopOpacity="0.7" />
                <stop offset="70%" stopColor="#4a5248" stopOpacity="0.5" />
                <stop offset="100%" stopColor="transparent" />
              </linearGradient>
            </defs>
            <ellipse className="tree-ground-shadow" cx={layout.rootX} cy={layout.groundY + 5} rx={Math.min(180, layout.width * 0.28)} ry={8} />
            <path
              className="tree-ground"
              d={`M 0 ${layout.groundY} Q ${layout.width * 0.25} ${layout.groundY - 3}, ${layout.width * 0.5} ${layout.groundY} Q ${layout.width * 0.75} ${layout.groundY + 2}, ${layout.width} ${layout.groundY}`}
            />

            {/* Limbs (below nodes) */}
            {layout.limbs.map((l, i) => (
              <path
                key={i}
                d={l.d}
                className={`tree-limb depth-${Math.min(l.depth, 4)}`}
                fill="none"
                strokeLinecap="round"
              />
            ))}

            {/* Trunk — clickable as the root node */}
            <g
              className={`tnode role-trunk${root.path === selectedPath ? ' sel' : ''}`}
              onClick={() =>
                selectNode({
                  node: root,
                  role: 'trunk',
                  x: layout.rootX,
                  y: layout.groundY,
                })
              }
            >
              <title>{root.path}</title>
              <path className="tree-trunk-shape" d={layout.trunk} />
              <text className="tree-nlabel plaque" x={layout.rootX} y={layout.groundY + 22} textAnchor="middle">
                {root.name}
                {commentCount(root.path) > 0 ? `  💬${commentCount(root.path)}` : ''}
              </text>
              {root.path === selectedPath && (
                <circle className="tree-sel-ring" cx={layout.rootX} cy={layout.groundY - 24} r={9} />
              )}
            </g>

            {/* loading hint while the first level loads */}
            {loadingDirs.has(root.path) && (
              <text className="tree-svg-loading" x={layout.rootX} y={layout.groundY - TRUNK_H - 10} textAnchor="middle">
                ⟳ growing…
              </text>
            )}

            {/* Nodes (everything except the trunk, which is drawn above) */}
            {layout.nodes
              .filter((n) => n.role !== 'trunk')
              .map((n) => {
                const sel = n.node.path === selectedPath;
                const cnt = commentCount(n.node.path);
                return (
                  <g
                    key={n.node.path}
                    className={`tnode role-${n.role}${sel ? ' sel' : ''}`}
                    onClick={() => selectNode(n)}
                  >
                    <title>{n.node.path}</title>
                    {n.role === 'leaf' ? (() => {
                      const sc = leafScale(n.node.name);
                      const r = leafRotation(n.node.name);
                      const sz = 16 * sc; // bigger leaves for a dense canopy
                      // Organic leaf shape: pointed tip, rounded base
                      const hw = sz * 0.5;
                      const hh = sz * 0.38;
                      const tip = sz * 0.45;
                      return (
                        <path
                          className="tree-leaf-shape"
                          style={{ fill: leafColor(n.node.name) }}
                          d={`M ${-hw} 0 C ${-hw * 0.4} ${-hh}, ${tip} ${-hh * 0.6}, ${tip + hw * 0.3} 0 C ${tip} ${hh * 0.6}, ${-hw * 0.4} ${hh}, ${-hw} 0 Z`}
                          transform={`translate(${n.x}, ${n.y}) rotate(${r})`}
                        />
                      );
                    })() : (
                      <circle className="tree-knot" cx={n.x} cy={n.y} r={n.role === 'branch' ? 5.5 : 4} />
                    )}
                    <text
                      className="tree-nlabel"
                      x={n.x}
                      y={n.y + (n.role === 'leaf' ? 18 : 19) + (n.labelDY ?? 0)}
                      textAnchor="middle"
                      style={{ fontSize: layout.nodes.length > 30 ? '9.5px' : undefined }}
                    >
                      {n.node.name}
                      {cnt > 0 ? `  💬${cnt}` : ''}
                    </text>
                    {sel && <circle className="tree-sel-ring" cx={n.x} cy={n.y} r={9} />}
                  </g>
                );
              })}
          </svg>
        )}
      </div>

      {/* Node panel — comment + send for the selected node */}
      {selectedNode && (
        <div className="tree-panel">
          <div className="tree-panel-head">
            <span className={`tree-panel-role role-${roleOf(selectedNode)}`}>
              {ROLE_LABEL[roleOf(selectedNode)]}
            </span>
            <span className="tree-panel-name" title={selectedNode.path}>
              {selectedNode.name}
            </span>
            <span className="tree-panel-tabs">
              <button
                className={`tree-panel-tab${panelTab === 'comment' ? ' on' : ''}`}
                onClick={openCommentPanel}
                title="Comment on this node"
              >
                💬{commentCount(selectedNode.path) > 0 ? commentCount(selectedNode.path) : ''}
              </button>
              <button
                className={`tree-panel-tab${panelTab === 'send' ? ' on' : ''}`}
                onClick={() => setPanelTab('send')}
                title="Send to a terminal in this workspace"
              >
                ➤
              </button>
            </span>
          </div>
          <div className="tree-panel-path">{selectedNode.path}</div>

          {panelTab === 'comment' && (
            <div className="tree-panel-body">
              <textarea
                className="tree-comment-input"
                placeholder={`Comment on this ${ROLE_LABEL[roleOf(selectedNode)]}…`}
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
                rows={3}
              />
              <div className="tree-comment-actions">
                <button className="tree-tab-btn primary" onClick={saveComment}>
                  Save comment
                </button>
              </div>
            </div>
          )}

          {panelTab === 'send' && (
            <div className="tree-panel-body">
              {wsTerminals.length === 0 ? (
                <div className="tree-send-empty">No terminals in this workspace</div>
              ) : (
                wsTerminals.map((t) => (
                  <button
                    key={t.pane}
                    className="tree-send-target"
                    onClick={() => sendToTerminal(t.tty)}
                    title={t.tty}
                  >
                    <span className="tree-send-pane">{t.pane.replace('pane-', 'Pane ')}</span>
                    {t.agent && <span className="tree-send-agent">{t.agent}</span>}
                    <span className="tree-send-go">➤</span>
                  </button>
                ))
              )}
            </div>
          )}

          {panelTab === 'info' && (
            <div className="tree-panel-body tree-panel-hint">
              {selectedNode.isDir
                ? 'Click the node again to fold its branch · 💬 comment · ➤ send to a terminal'
                : 'Leaves stay on the tree — 💬 to annotate, ➤ to send to a terminal'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
