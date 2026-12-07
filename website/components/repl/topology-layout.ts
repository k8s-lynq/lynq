type Resource = { id: string; dependIds?: readonly string[]; skippedFor?: string };
export type ResourceGrid = { rows: number; columns: number; positions: ReadonlyMap<string, { gridRow: number; gridColumn: number }> };

/** Schedule the union of each LynqNode's stages. A slot belongs to a resource ID for the entire walkthrough. */
export function layoutResources(stages: readonly (readonly Resource[])[], maxColumns: number): ResourceGrid {
  const dependencies = new Map<string, Set<string>>();
  for (const resources of stages) {
    for (const resource of resources) {
      const parents = dependencies.get(resource.id) ?? new Set<string>();
      for (const id of resource.dependIds ?? []) parents.add(id);
      if (resource.skippedFor) parents.add(resource.skippedFor);
      dependencies.set(resource.id, parents);
    }
  }
  const keys = [...dependencies.keys()].sort();
  const children = new Map(keys.map((id) => [id, keys.filter((child) => dependencies.get(child)!.has(id))]));
  const distance = new Map<string, number>();
  // Relax longest remaining paths. Bound the passes for unions containing a cycle
  // (individual stages can be acyclic even when their union is cyclic).
  for (const id of keys) distance.set(id, 0);
  for (let pass = 1; pass < keys.length; pass++) {
    const next = new Map(keys.map((id) => [id, Math.max(0, ...children.get(id)!.map((child) => distance.get(child)! + 1))]));
    if (keys.every((id) => next.get(id) === distance.get(id))) break;
    for (const [id, depth] of next) distance.set(id, depth);
  }

  const positions = new Map<string, { gridRow: number; gridColumn: number }>();
  const pending = new Set(keys);
  let usedColumns = 1;
  for (let gridRow = 1; pending.size; gridRow++) {
    const ready = [...pending].filter((id) => [...dependencies.get(id)!].every((parent) => !pending.has(parent)));
    const candidates = ready.length ? ready : [...pending];
    const slots = candidates.sort((a, b) => distance.get(b)! - distance.get(a)! || a.localeCompare(b)).slice(0, maxColumns);
    const column = (id: string) => {
      const parents = [...dependencies.get(id)!].flatMap((parent) => positions.get(parent)?.gridColumn ?? []);
      return parents.length ? parents.reduce((left, right) => left + right, 0) / parents.length : 1;
    };
    slots.sort((a, b) => column(a) - column(b) || a.localeCompare(b));
    usedColumns = Math.max(usedColumns, slots.length);
    slots.forEach((id, index) => {
      const preferred = slots.length === 1 ? Math.min(usedColumns, Math.round(column(id))) : index + 1;
      positions.set(id, { gridRow, gridColumn: preferred });
      pending.delete(id);
    });
  }
  const rows = Math.max(1, ...[...positions.values()].map(({ gridRow }) => gridRow));
  return { rows, columns: usedColumns, positions };
}

/** Assign each newly introduced node to the shorter column using its full walkthrough height. */
export function layoutNodeColumns(resources: ReadonlyMap<string, ResourceGrid>) {
  const columns = Array.from({ length: Math.min(2, resources.size) }, () => ({ keys: [] as string[], rows: 0 }));
  for (const [key, grid] of resources) {
    const column = columns.length === 1 || columns[0].rows <= columns[1].rows ? columns[0] : columns[1];
    column.keys.push(key);
    column.rows += grid.rows + 1; // Include the LynqNode label.
  }
  return columns.map(({ keys }) => keys);
}
