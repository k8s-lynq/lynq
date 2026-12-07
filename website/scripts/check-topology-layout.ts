import assert from 'node:assert/strict';
import { layoutNodeColumns, layoutResources } from '../components/repl/topology-layout';
import { routeAroundObstacles } from '../components/repl/topology-obstacle-routing';
import type { TopologyEdge } from '../components/repl/topology-routing';

const stages = [
  [{ id: 'publish', dependIds: ['merge'] }, { id: 'seed' }, { id: 'merge', dependIds: ['validate', 'build'] },
    { id: 'build', dependIds: ['seed'] }, { id: 'validate', dependIds: ['seed'] }],
  [{ id: 'archive', dependIds: ['publish', 'validate'] }],
];
const grid = layoutResources(stages, 2);
assert.deepEqual(grid, layoutResources(stages.toReversed().map((resources) => resources.toReversed()), 2));
for (const stage of stages) {
  for (const { id, dependIds } of stage) {
    for (const dependency of dependIds ?? []) {
      assert.ok(grid.positions.get(dependency)!.gridRow < grid.positions.get(id)!.gridRow);
    }
  }
}
assert.equal(grid.columns, 2);
assert.deepEqual(layoutNodeColumns(new Map([
  ['first', grid], ['second', layoutResources([[{ id: 'smoke' }]], 1)],
  ['third', layoutResources([[{ id: 'sign' }]], 1)],
])), [['first'], ['second', 'third']]);

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, width, height, right: left + width, bottom: top + height };
}
const world = rect(0, 0, 250, 410);
const boxes = new Map([['workload', rect(8, 8, 234, 394)], ['heading', rect(9, 9, 232, 35)]]);
const parents = new Map([['heading', 'workload']]);
for (const [key, { gridRow, gridColumn }] of grid.positions) {
  boxes.set(key, rect(22 + (gridColumn - 1) * 108, 52 + (gridRow - 1) * 65, 98, 41));
  parents.set(key, 'workload');
}
// An unrelated annotation closes part of the central gutter.
boxes.set('annotation', rect(119, 165, 9, 15));
const edges: TopologyEdge[] = stages.flat().flatMap(({ id, dependIds }) =>
  (dependIds ?? ['workload']).map((from) => ({ from, to: id, kind: 'render' })),
);
const paths = routeAroundObstacles(edges, boxes, parents, world);
assert.deepEqual(paths, routeAroundObstacles([...edges].reverse(), boxes, parents, world));
assert.equal(paths.length, 8);
for (const { from, to, path } of paths) {
  assert.ok(path, `${from} -> ${to} has an open route`);
  const points = path.split(' ').map((point) => point.slice(1).split(',').map(Number));
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1];
    const [x2, y2] = points[i];
    assert.ok(x1 === x2 || y1 === y2, 'Orthogonal route');
    for (const [key, { left, top, right, bottom }] of boxes) {
      if (key === 'workload' || key === from || key === to) continue;
      assert.ok(Math.max(x1, x2) <= left - 3.9 || Math.min(x1, x2) >= right + 3.9 ||
        Math.max(y1, y2) <= top - 3.9 || Math.min(y1, y2) >= bottom + 3.9,
      `${from} -> ${to} clears ${key}`);
    }
  }
}
boxes.set('partition', rect(8, 220, 234, 30));
const [closed] = routeAroundObstacles([{ from: 'seed', to: 'archive', kind: 'render' }], boxes, parents, world);
assert.equal(closed.path, '', 'A sealed container has no visible crossing');
const boundary = rect(11, 180.156294, 288, 220);
const [entry] = routeAroundObstacles([{ from: 'source', to: 'boundary', kind: 'render' }], new Map([
  ['source', rect(8.19, 75.47, 193.25, 26.5)],
  ['section heading', rect(11, 133.66, 193, 19)],
  ['boundary', boundary],
  ['boundary label', rect(12, 181.156265, 286, 44)],
]), new Map([['boundary label', 'boundary']]), rect(0, 0, 310, 410));
assert.equal(entry.targetSide, 'north');
assert.ok(entry.path, 'The boundary shields the inset label even under fractional transforms');
console.log('Unseen graph: stage union, shuffled input, branch/join, obstacle detour and sealed gutter passed');
