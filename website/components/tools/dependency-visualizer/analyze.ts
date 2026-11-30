import { parse } from 'yaml';
import { RESOURCE_KINDS, isRecord, shortKindOf, type ResourceField } from '../resource-kinds';

export const NODE_RADIUS = 45;
const MIN_WIDTH = 900;
const MIN_HEIGHT = 500;
const LEVEL_GAP = 130; // vertical distance between levels; > 2 * NODE_RADIUS so circles never overlap
const NODE_GAP = 130; // horizontal distance between nodes in a level

export type GraphNode = {
  id: string;
  field: ResourceField;
  type: string;
  dependIds: string[];
  /** 1-based apply level; null when the graph is invalid. */
  order: number | null;
  inCycle: boolean;
  x: number;
  y: number;
};

export type GraphEdge = { from: string; to: string; inCycle: boolean };

export type Analysis = {
  nodes: GraphNode[];
  /** Only edges whose both ends exist. */
  edges: GraphEdge[];
  width: number;
  height: number;
  /** IDs along the first cycle found, closed (first ID repeated at the end), or null. */
  cycle: string[] | null;
  missing: { from: string; to: string }[];
  duplicates: string[];
  /** Apply levels, IDs sorted within each level as the operator sorts them. Empty when invalid. */
  levels: string[][];
};

export type AnalyzeResult = { ok: true; analysis: Analysis } | { ok: false; error: string };

export function analyzeYaml(text: string): AnalyzeResult {
  let parsed: unknown;
  try {
    parsed = parse(text);
  } catch (error) {
    return { ok: false, error: `YAML parsing error: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!isRecord(parsed) || !isRecord(parsed.spec)) {
    return { ok: false, error: 'Invalid LynqForm: missing spec field' };
  }
  const spec = parsed.spec;

  const nodes: GraphNode[] = [];
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { field } of RESOURCE_KINDS) {
    const list = spec[field];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!isRecord(item) || typeof item.id !== 'string' || !item.id) continue;
      // internal/graph/dependency.go AddResource: "duplicate resource ID".
      if (seen.has(item.id)) {
        duplicates.add(item.id);
        continue;
      }
      seen.add(item.id);
      const deps = Array.isArray(item.dependIds) ? item.dependIds.filter((d): d is string => typeof d === 'string') : [];
      nodes.push({
        id: item.id,
        field,
        type: shortKindOf(field),
        dependIds: [...new Set(deps)],
        order: null,
        inCycle: false,
        x: 0,
        y: 0,
      });
    }
  }

  if (nodes.length === 0) {
    return { ok: false, error: 'No resources with an "id" field found in the form' };
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges: GraphEdge[] = [];
  const missing: { from: string; to: string }[] = [];
  for (const n of nodes) {
    for (const dep of n.dependIds) {
      // internal/graph/dependency.go Validate: "depends on non-existent resource".
      if (byId.has(dep)) edges.push({ from: n.id, to: dep, inCycle: false });
      else missing.push({ from: n.id, to: dep });
    }
  }

  const cycle = findCycle(nodes, byId);
  if (cycle) {
    const inCycle = new Set(cycle);
    for (const n of nodes) n.inCycle = inCycle.has(n.id);
    // Only the edges that walk the cycle, not every edge between two cycle members.
    for (const e of edges) {
      const i = cycle.indexOf(e.from);
      e.inCycle = i >= 0 && i < cycle.length - 1 && cycle[i + 1] === e.to;
    }
  }

  const valid = !cycle && missing.length === 0 && duplicates.size === 0;
  const levels = cycle ? [] : buildLevels(nodes, byId);
  if (valid) levels.forEach((level, i) => level.forEach((id) => (byId.get(id)!.order = i + 1)));

  const width = Math.max(MIN_WIDTH, ...levels.map((l) => (l.length + 1) * NODE_GAP), (nodes.length + 1) * 40);
  const height = Math.max(MIN_HEIGHT, (levels.length + 1) * LEVEL_GAP);
  if (cycle) layoutForCycle(nodes, byId, width, height);
  else layoutHierarchical(levels, byId, width, height);

  return {
    ok: true,
    analysis: { nodes, edges, width, height, cycle, missing, duplicates: [...duplicates], levels: valid ? levels : [] },
  };
}

/**
 * Kahn's algorithm by layers over existing dependencies. A node's level is one past its
 * deepest dependency, the same as calculateLevels in internal/graph/dependency.go.
 */
function buildLevels(nodes: GraphNode[], byId: Map<string, GraphNode>): string[][] {
  const levels: string[][] = [];
  const placed = new Set<string>();
  let current = nodes.filter((n) => n.dependIds.every((d) => !byId.has(d))).map((n) => n.id);
  while (current.length > 0) {
    current.sort();
    levels.push(current);
    current.forEach((id) => placed.add(id));
    current = nodes
      .filter((n) => !placed.has(n.id) && n.dependIds.every((d) => !byId.has(d) || placed.has(d)))
      .map((n) => n.id);
  }
  return levels;
}

/** Depth-first search for a back edge; returns the cycle as A → B → … → A, following dependIds. */
function findCycle(nodes: GraphNode[], byId: Map<string, GraphNode>): string[] | null {
  const state = new Map<string, 0 | 1 | 2>(nodes.map((n) => [n.id, 0]));
  const stack: string[] = [];

  const visit = (id: string): string[] | null => {
    state.set(id, 1);
    stack.push(id);
    for (const dep of byId.get(id)!.dependIds) {
      if (!byId.has(dep)) continue;
      if (state.get(dep) === 1) return [...stack.slice(stack.indexOf(dep)), dep];
      if (state.get(dep) === 0) {
        const found = visit(dep);
        if (found) return found;
      }
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };

  for (const n of nodes) {
    if (state.get(n.id) === 0) {
      const found = visit(n.id);
      if (found) return found;
    }
  }
  return null;
}

function layoutHierarchical(levels: string[][], byId: Map<string, GraphNode>, width: number, height: number) {
  levels.forEach((level, li) => {
    const y = (height / (levels.length + 1)) * (li + 1);
    const spacing = width / (level.length + 1);
    level.forEach((id, ni) => {
      const node = byId.get(id)!;
      node.x = spacing * (ni + 1);
      node.y = y;
    });
  });
}

/** Cycle members on a circle; their neighbours pushed outward; anything else in a row along the top. */
function layoutForCycle(nodes: GraphNode[], byId: Map<string, GraphNode>, width: number, height: number) {
  const cx = width / 2;
  const cy = height / 2;
  const ring = nodes.filter((n) => n.inCycle);
  const radius = Math.min(width, height) / 3;
  ring.forEach((n, i) => {
    const angle = (2 * Math.PI * i) / ring.length - Math.PI / 2;
    n.x = cx + radius * Math.cos(angle);
    n.y = cy + radius * Math.sin(angle);
  });

  const placed = new Set(ring.map((n) => n.id));
  const margin = NODE_RADIUS + 10;
  const clamp = (v: number, max: number) => Math.min(Math.max(v, margin), max - margin);
  const pushOut = (node: GraphNode, anchor: GraphNode, factor: number) => {
    node.x = clamp(cx + (anchor.x - cx) * factor, width);
    node.y = clamp(cy + (anchor.y - cy) * factor, height);
    placed.add(node.id);
  };
  const rest = nodes.filter((n) => !n.inCycle);
  for (const n of rest) {
    const anchor = ring.find((r) => n.dependIds.includes(r.id));
    if (anchor) pushOut(n, anchor, 1.8);
  }
  for (const n of rest) {
    if (placed.has(n.id)) continue;
    const anchorId = n.dependIds.find((d) => placed.has(d));
    if (anchorId) pushOut(n, byId.get(anchorId)!, 1.3);
  }
  const remaining = rest.filter((n) => !placed.has(n.id));
  const spacing = Math.min(width / (remaining.length + 1), 150);
  remaining.forEach((n, i) => {
    n.x = spacing * (i + 1);
    n.y = 60;
  });
}
