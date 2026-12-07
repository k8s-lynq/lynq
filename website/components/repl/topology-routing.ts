export type TopologyEdge = {
  from: string;
  to: string;
  kind: 'render' | 'input' | 'owner' | 'route';
  direction?: 'horizontal';
  revision?: string;
  blocked?: boolean;
  request?: number;
  sourceLogicalNode?: string;
};

export type EdgeBounds = Pick<DOMRectReadOnly, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>;
type Side = 'north' | 'south' | 'west' | 'east';
type Point = { x: number; y: number };
export type MeasuredEdge = TopologyEdge & { path: string; sourceSide: Side; targetSide: Side };
type Connection = TopologyEdge & { fromBox: EdgeBounds; toBox: EdgeBounds; sourceSide: Side; targetSide: Side };
const gap = 3;
const isLogicalNode = (key: string) => key.startsWith('lynqnode:');
export const topologyEdgeId = ({ from, to, kind }: TopologyEdge) => `${kind}:${from}:${to}`;

function isVertical(side: Side) {
  return side === 'north' || side === 'south';
}

function center(box: EdgeBounds, side: Side) {
  return isVertical(side) ? box.left + box.width / 2 : box.top + box.height / 2;
}

function port(box: EdgeBounds, side: Side, fraction: number, clearance: number): Point {
  const x = box.left + box.width * fraction;
  const y = box.top + box.height * fraction;
  switch (side) {
    case 'north': return { x, y: box.top - clearance };
    case 'south': return { x, y: box.bottom + clearance };
    case 'west': return { x: box.left - clearance, y };
    case 'east': return { x: box.right + clearance, y };
  }
}

// Retain normal entry and exit tangents while replacing each interior corner with a small fillet.
function rounded(points: Point[]) {
  const xy = ({ x, y }: Point) => `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`;
  const length = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const toward = (a: Point, b: Point, distance: number) => {
    const ratio = distance / length(a, b);
    return { x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio };
  };
  const corners = points.filter((point, index) => index === 0 || length(point, points[index - 1]) > .1);
  let path = `M${xy(corners[0])}`;
  for (let index = 1; index < corners.length - 1; index++) {
    const point = corners[index];
    const before = corners[index - 1];
    const after = corners[index + 1];
    const radius = Math.min(6, length(point, before) / 2, length(point, after) / 2);
    path += ` L${xy(toward(point, before, radius))} Q${xy(point)} ${xy(toward(point, after, radius))}`;
  }
  return `${path} L${xy(corners[corners.length - 1])}`;
}

function clears(points: Point[], obstacles: EdgeBounds[]) {
  const clearance = 4;
  return points.slice(1).every((to, index) => {
    const from = points[index];
    return obstacles.every((box) =>
      Math.max(from.x, to.x) <= box.left - clearance || Math.min(from.x, to.x) >= box.right + clearance ||
      Math.max(from.y, to.y) <= box.top - clearance || Math.min(from.y, to.y) >= box.bottom + clearance);
  });
}

function routeBetweenLogicalRows(
  points: Point[], start: Point, end: Point,
  obstacles: EdgeBounds[], lanes: number[], departure: number, arrival: number, departureLane?: number,
) {
  if (clears(points, obstacles)) return points;

  const leave = departureLane === undefined
    ? [{ x: start.x, y: departure }]
    : [{ x: start.x, y: start.y + 4 }, { x: departureLane, y: start.y + 4 }, { x: departureLane, y: departure }];
  let best: Point[] | undefined;
  let bestLength = Infinity;
  for (const lane of lanes) {
    const length = Math.abs((departureLane ?? start.x) - lane) + Math.abs(end.x - lane);
    if (length >= bestLength) continue;
    const candidate = [start, ...leave, { x: lane, y: departure }, { x: lane, y: arrival }, { x: end.x, y: arrival }, end];
    if (clears(candidate, obstacles)) {
      best = candidate;
      bestLength = length;
    }
  }
  return best ?? points;
}

export function routeTopologyEdges(edges: TopologyEdge[], boxes: ReadonlyMap<string, EdgeBounds>): MeasuredEdge[] {
  const logicalParents = new Map<string, string>();
  for (const { from, to, sourceLogicalNode } of edges) {
    if (isLogicalNode(from)) logicalParents.set(to, from);
    if (sourceLogicalNode) logicalParents.set(from, sourceLogicalNode);
  }
  const logicalBoxes = [...boxes].filter(([key]) => isLogicalNode(key));
  const computeBoxes = [...boxes].filter(([key]) => key.startsWith('Pod/'));
  const logicalLanes = [...new Set(logicalBoxes.flatMap(([, box]) => [box.left - 5, box.right + 5]))];
  const computeLanes = [...new Set([...logicalLanes, ...computeBoxes.flatMap(([, box]) => [box.left - 5, box.right + 5])])];
  const firstRowTop = Math.min(...logicalBoxes.map(([, box]) => box.top));
  const connections = edges.flatMap((edge): Connection[] => {
    const fromBox = boxes.get(edge.from);
    const toBox = boxes.get(edge.to);
    if (!fromBox || !toBox) return [];
    let sourceSide: Side = 'south';
    let targetSide: Side = 'north';
    if (edge.kind === 'render' && isLogicalNode(edge.from)) sourceSide = targetSide = 'west';
    else if ((edge.kind === 'owner' || edge.kind === 'route') && logicalParents.has(edge.from) && toBox.top > fromBox.bottom) {
      sourceSide = 'south';
      targetSide = 'north';
    } else if (edge.kind === 'owner') sourceSide = targetSide = 'west';
    else if (fromBox.bottom > toBox.top - 12) {
      if (toBox.bottom < fromBox.top - 12) {
        sourceSide = 'north';
        targetSide = 'south';
      } else if (toBox.left > fromBox.right) {
        sourceSide = 'east';
        targetSide = 'west';
      } else if (toBox.right < fromBox.left) {
        sourceSide = 'west';
        targetSide = 'east';
      }
    }
    return [{ ...edge, fromBox, toBox, sourceSide, targetSide }];
  });

  const shares = new Map<string, { connection: Connection; isSource: boolean; toward: number }[]>();
  for (const connection of connections) {
    for (const isSource of [true, false]) {
      const { from, to, sourceSide, targetSide, fromBox, toBox, kind } = connection;
      const side = isSource ? sourceSide : targetSide;
      const id = `${isSource ? from : to}|${side}|${kind}|${isSource}`;
      const peers = shares.get(id) ?? [];
      peers.push({ connection, isSource, toward: center(isSource ? toBox : fromBox, side) });
      shares.set(id, peers);
    }
  }
  const fractions = new Map<Connection, { source: number; target: number; rank: number }>();
  for (const peers of shares.values()) {
    peers.sort((a, b) => a.toward - b.toward || topologyEdgeId(a.connection).localeCompare(topologyEdgeId(b.connection)));
    peers.forEach(({ connection, isSource }, index) => {
      const ports = fractions.get(connection) ?? { source: .5, target: .5, rank: 0 };
      const position = (index + 1) / (peers.length + 1);
      const placed = logicalParents.has(connection.from) && connection.sourceSide === 'south';
      if (isSource) {
        ports.source = placed && connection.kind === 'owner' ? .18 + position * .24 : placed && connection.kind === 'route' ? .59 + position * .27 : connection.kind === 'owner' ? .44 + position * .38 : .19 + position * .62;
        ports.rank = index;
      } else {
        ports.target = placed && connection.kind === 'owner' ? .12 + position * .24 : placed && connection.kind === 'route' ? .58 + position * .26 : connection.kind === 'render' && connection.from === 'render:lynq' ? .16 + position * .28 :
          connection.kind === 'route' ? .43 + position * .46 : .22 + position * .56;
      }
      fractions.set(connection, ports);
    });
  }

  return connections.map((connection) => {
    const { fromBox, toBox, ...edge } = connection;
    const { source, target, rank } = fractions.get(connection)!;
    const end = port(toBox, edge.targetSide, target, gap);
    // A child route leaves the inside face of its logical boundary at the child's height.
    const entersGroup = edge.kind === 'render' && edge.from === 'render:lynq' && isLogicalNode(edge.to);
    const insideGroup = edge.kind === 'render' && isLogicalNode(edge.from);
    const start = insideGroup ? { x: fromBox.left + 9, y: end.y } : port(fromBox, edge.sourceSide, source, 1);
    let points: Point[];
    if (insideGroup) {
      points = [start, end];
    } else if (entersGroup) {
      const trunk = Math.max(start.y + 5, end.y - 8 - Math.min(rank, 4) * 4);
      points = [start, { x: start.x, y: trunk }, { x: end.x, y: trunk }, end];
    } else if (edge.kind === 'owner' && edge.sourceSide === 'south') {
      const group = boxes.get(logicalParents.get(edge.from)!);
      const lane = group ? group.left + 5.5 : fromBox.left - 9;
      points = [start, { x: start.x, y: start.y + 4 }, { x: lane, y: start.y + 4 },
        { x: lane, y: end.y - 6 }, { x: end.x, y: end.y - 6 }, end];
    } else if (edge.kind === 'route' && edge.sourceSide === 'south' && logicalParents.has(edge.from)) {
      const trunk = end.y - 7;
      points = [start, { x: start.x, y: trunk }, { x: end.x, y: trunk }, end];
    } else if (edge.kind === 'owner') {
      const lane = Math.max(2, Math.min(fromBox.left, toBox.left) - 9 - rank * 2);
      points = [start, { x: lane, y: start.y }, { x: lane, y: end.y }, end];
    } else if (edge.kind === 'route' && edge.sourceSide === 'south' && edge.targetSide === 'north' && end.y - start.y > 28) {
      const lane = Math.max(fromBox.right, toBox.right) + 5 + rank * 2;
      points = [start, { x: start.x, y: start.y + 8 }, { x: lane, y: start.y + 8 },
        { x: lane, y: end.y - 8 }, { x: end.x, y: end.y - 8 }, end];
    } else if (isVertical(edge.sourceSide)) {
      const trunk = (start.y + end.y) / 2;
      points = [start, { x: start.x, y: trunk }, { x: end.x, y: trunk }, end];
    } else {
      const trunk = (start.x + end.x) / 2;
      points = [start, { x: trunk, y: start.y }, { x: trunk, y: end.y }, end];
    }
    const parent = logicalParents.get(edge.from);
    const fromLogicalRow = parent && (edge.kind === 'owner' || edge.kind === 'route') &&
      edge.sourceSide === 'south' && edge.targetSide === 'north' ? boxes.get(parent) : undefined;
    if (entersGroup || fromLogicalRow) {
      const siblingCards = fromLogicalRow ? [...boxes].filter(([key, box]) =>
        key !== edge.from && key !== parent && box.left >= fromLogicalRow.left && box.right <= fromLogicalRow.right &&
        box.top >= fromLogicalRow.top && box.bottom <= fromLogicalRow.bottom) : [];
      const obstacles = (fromLogicalRow ? [...logicalBoxes, ...computeBoxes, ...siblingCards] : logicalBoxes)
        .filter(([key]) => key !== parent && key !== edge.to).map(([, box]) => box);
      // Long links leave their row before moving down a column gutter.
      const departure = fromLogicalRow ? fromLogicalRow.bottom + 8 : firstRowTop - 8;
      const arrival = entersGroup ? toBox.top - 8 : end.y - 7;
      if (arrival >= departure) {
        const lane = fromLogicalRow && (edge.kind === 'owner' ? fromLogicalRow.left + 5.5 : fromLogicalRow.right + 5);
        points = routeBetweenLogicalRows(points, start, end, obstacles, fromLogicalRow ? computeLanes : logicalLanes,
          departure, arrival, lane);
      }
    }
    return { ...edge, path: rounded(points) };
  });
}
