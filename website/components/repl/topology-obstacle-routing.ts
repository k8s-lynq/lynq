import { topologyEdgeId, type EdgeBounds, type MeasuredEdge, type TopologyEdge } from './topology-routing';

type Side = MeasuredEdge['sourceSide'];
type Point = { x: number; y: number };
type Segment = { from: Point; to: Point };
type Rectangle = Pick<EdgeBounds, 'left' | 'right' | 'top' | 'bottom'>;
type Endpoint = { id: string; box: EdgeBounds; side: Side; toward: EdgeBounds };
const clearance = 4;
const bendCost = 12;
const outward: Record<Side, Point> = {
  north: { x: 0, y: -1 }, south: { x: 0, y: 1 }, west: { x: -1, y: 0 }, east: { x: 1, y: 0 },
};

const manhattan = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const xCenter = (box: EdgeBounds) => (box.left + box.right) / 2;
const yCenter = (box: EdgeBounds) => (box.top + box.bottom) / 2;
const vertical = (side: Side) => side === 'north' || side === 'south';

function offset(port: Point, side: Side, distance: number) {
  return { x: port.x + outward[side].x * distance, y: port.y + outward[side].y * distance };
}

function port({ side, box }: Endpoint, fraction: number) {
  return {
    x: vertical(side) ? box.left + box.width * fraction : side === 'west' ? box.left : box.right,
    y: vertical(side) ? side === 'north' ? box.top : box.bottom : box.top + box.height * fraction,
  };
}

function clears(from: Point, to: Point, obstacles: readonly Rectangle[]) {
  return obstacles.every(({ left, right, top, bottom }) =>
    Math.max(from.x, to.x) <= left || Math.min(from.x, to.x) >= right ||
    Math.max(from.y, to.y) <= top || Math.min(from.y, to.y) >= bottom,
  );
}

function traffic(from: Point, to: Point, used: readonly Segment[]) {
  const vertical = from.x === to.x;
  const low = vertical ? Math.min(from.y, to.y) : Math.min(from.x, to.x);
  const high = vertical ? Math.max(from.y, to.y) : Math.max(from.x, to.x);
  const axis = vertical ? from.x : from.y;
  let cost = 0;
  for (const segment of used) {
    const a = vertical ? segment.from.y : segment.from.x;
    const b = vertical ? segment.to.y : segment.to.x;
    const c = vertical ? segment.from.x : segment.from.y;
    const d = vertical ? segment.to.x : segment.to.y;
    if (c === d && Math.abs(axis - c) < 2) {
      cost += 2 * Math.max(0, Math.min(high, Math.max(a, b)) - Math.max(low, Math.min(a, b)));
    }
  }
  return cost;
}

function pathBetween(start: Point, end: Point, limits: Rectangle, boxes: Rectangle[], used: Segment[]) {
  const { left, right, top, bottom } = limits;
  const inBounds = ({ x, y }: Point) => x >= left && x <= right && y >= top && y <= bottom;
  if (!inBounds(start) || !inBounds(end) || !clears(start, start, boxes) || !clears(end, end, boxes)) return;
  // Every inflated rectangle edge is a legal track. Midpoints provide space for parallel wires.
  const tracks = (values: number[], min: number, max: number) =>
    [...new Set([min, max, ...values.filter((n) => min <= n && n <= max)])].sort((a, b) => a - b);
  const xs = tracks([start.x, end.x, (start.x + end.x) / 2, ...boxes.flatMap((box) => [box.left, box.right])], left, right);
  const ys = tracks([start.y, end.y, (start.y + end.y) / 2, ...boxes.flatMap((box) => [box.top, box.bottom])], top, bottom);
  const at = (x: number, y: number) => ({ x: xs[x], y: ys[y] });
  type Visit = { x: number; y: number; direction: number; cost: number; estimate: number; previous?: Visit };
  const sx = xs.indexOf(start.x);
  const sy = ys.indexOf(start.y);
  const queue: Visit[] = [{ x: sx, y: sy, direction: -1, cost: 0, estimate: manhattan(start, end) }];
  const best = new Map<number, number>();
  while (queue.length) {
    const visit = queue.pop()!;
    const from = at(visit.x, visit.y);
    if (from.x === end.x && from.y === end.y) {
      const path: Point[] = [];
      for (let node: Visit | undefined = visit; node; node = node.previous) path.push(at(node.x, node.y));
      return path.reverse();
    }
    for (const [dx, dy, axis] of [[1, 0, 0], [-1, 0, 0], [0, 1, 1], [0, -1, 1]]) {
      const x = visit.x + dx;
      const y = visit.y + dy;
      if (x < 0 || y < 0 || x >= xs.length || y >= ys.length) continue;
      const to = at(x, y);
      if (!clears(from, to, boxes)) continue;
      const cost = visit.cost + manhattan(from, to) + traffic(from, to, used) +
        (visit.direction === -1 || visit.direction === axis ? 0 : bendCost);
      const key = (y * xs.length + x) * 2 + axis;
      if (cost >= (best.get(key) ?? Infinity)) continue;
      best.set(key, cost);
      const estimate = cost + manhattan(to, end);
      let lo = 0;
      let hi = queue.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (queue[mid].estimate >= estimate) lo = mid + 1;
        else hi = mid;
      }
      queue.splice(lo, 0, { x, y, direction: axis, cost, estimate, previous: visit });
    }
  }
}

function compact(points: Point[]) {
  const path: Point[] = [];
  for (const point of points) {
    const previous = path.at(-1);
    if (previous && !manhattan(previous, point)) continue;
    const before = path.at(-2);
    if (before && previous && manhattan(before, previous) + manhattan(previous, point) === manhattan(before, point) &&
      (before.x === previous.x && previous.x === point.x || before.y === previous.y && previous.y === point.y)) {
      path.pop();
    }
    path.push(point);
  }
  return path;
}

export function routeAroundObstacles(
  edges: TopologyEdge[], boxes: ReadonlyMap<string, EdgeBounds>, parents: ReadonlyMap<string, string>, world: Rectangle,
): MeasuredEdge[] {
  const terminals = edges.flatMap((edge) => {
    const a = boxes.get(edge.from);
    const b = boxes.get(edge.to);
    if (!a || !b) return [];
    const inside = parents.get(edge.to) === edge.from;
    const eastward = xCenter(a) < xCenter(b);
    const sourceSide = inside || edge.direction === 'horizontal' ? eastward ? 'east' : 'west' : 'south';
    const targetSide = inside ? sourceSide : edge.direction === 'horizontal' ? eastward ? 'west' : 'east' : 'north';
    const source: Endpoint = { id: edge.from, box: a, side: sourceSide, toward: b };
    const target: Endpoint = { id: edge.to, box: b, side: targetSide, toward: a };
    return [{ edge, source, target, inside }];
  }).sort((a, b) => topologyEdgeId(a.edge).localeCompare(topologyEdgeId(b.edge)));
  const lanes = new Map<string, Endpoint[]>();
  for (const { source, target, inside } of terminals) {
    for (const endpoint of inside ? [target] : [source, target]) {
      const key = `${endpoint.id}|${endpoint.side}`;
      const peers = lanes.get(key) ?? [];
      peers.push(endpoint);
      lanes.set(key, peers);
    }
  }
  const fractions = new Map<Endpoint, number>();
  for (const peers of lanes.values()) {
    const center = vertical(peers[0].side) ? xCenter : yCenter;
    peers.sort((a, b) => center(a.toward) - center(b.toward));
    peers.forEach((endpoint, i) => fractions.set(endpoint, (i + 1) / (peers.length + 1)));
  }

  const used: Segment[] = [];
  return terminals.map(({ edge, source, target, inside }) => {
    const sourceParent = parents.get(source.id);
    const targetParent = parents.get(target.id);
    const container = inside ? source.id : sourceParent && sourceParent === targetParent ? sourceParent : undefined;
    const limits = container ? boxes.get(container)! : world;
    const obstacles = [...boxes].filter(([id, box]) => {
      if (id === container || id === sourceParent || id === targetParent) return false;
      // The target boundary already shields its label and children from an incoming wire.
      // Using the children's extra clearance here would double-count the boundary at the port.
      return parents.get(id) !== target.id || box.left < target.box.left || box.right > target.box.right ||
        box.top < target.box.top || box.bottom > target.box.bottom;
    }).map(([id, box]) => ({
        id, left: box.left - clearance, right: box.right + clearance, top: box.top - clearance, bottom: box.bottom + clearance,
      })).filter((box) => box.right > limits.left && box.left < limits.right && box.bottom > limits.top && box.top < limits.bottom);
    const other = obstacles.filter(({ id }) => id !== source.id && id !== target.id);
    const targetPort = (side: Side) => offset(port({ ...target, side }, fractions.get(target) ?? .5), side, 3);
    const sourcePort = (side: Side) => offset(port({ ...source, side }, fractions.get(source) ?? .5), side, 1);
    const horizontal: [Side, Side] = xCenter(source.box) <= xCenter(target.box) ? ['east', 'west'] : ['west', 'east'];
    const alternatives: [Side, Side][] = inside ? [[source.side, target.side]] :
      [[source.side, target.side], horizontal, ['south', horizontal[1]], [horizontal[0], 'north'], ['north', 'south']];

    for (const [sourceSide, targetSide] of alternatives) {
      const end = targetPort(targetSide);
      const start = inside ? { x: sourceSide === 'west' ? source.box.left : source.box.right, y: end.y } : sourcePort(sourceSide);
      const leave = inside ? offset(start, sourceSide, -1) : offset(start, sourceSide, 4);
      const arrive = offset(end, targetSide, 8);
      if (!clears(start, leave, other) || !clears(arrive, end, other)) continue;
      const path = pathBetween(leave, arrive, limits, obstacles, used);
      if (!path) continue;
      const points = compact([start, ...path, end]);
      points.slice(1).forEach((to, i) => used.push({ from: points[i], to }));
      return { ...edge, sourceSide, targetSide, path: points.map(({ x, y }, i) => `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`).join(' ') };
    }
    // A transient overlap can seal every port. Leave the wire hidden until the next measurement.
    return { ...edge, sourceSide: source.side, targetSide: target.side, path: '' };
  });
}
