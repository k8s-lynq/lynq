// Shared world of the restart-* illustrations (restart-loop, restart-paced, restart-stall): six
// tiles, one per tenant Deployment, on the left; a maxSkew gate of two slots in the middle; the
// restarted tenants on the right. Verified against:
// - api/v1/lynqform_types.go RolloutConfig.RestartedAt: copied into each workload's pod template
//   as lynq.sh/restarted-at (internal/render/render.go stampRestart), which restarts its pods.
// - A restartedAt change moves the LynqForm generation, so it is a LynqForm rollout: maxSkew paces
//   it and progressDeadlineSeconds marks it Failed (internal/controller/lynqform_controller.go).
// - A node that is not Ready keeps its maxSkew slot (internal/controller/node_health.go).
import { Tile, springIn, tileAlong, type TileKey } from '../kit';
import type { Theme } from '../theme';

export const FULL = { x: 640, y: 296, scale: 1 };
export const TILE = 84;
export const GAP = 22;
export const POOL = { x: 150, y: 170 };
export const DONE = { x: 940, y: 170 };
export const GATE = { x: 640 - TILE / 2, y: 170 + (TILE + GAP) / 2 };
/** The middle of a two-column group of tiles that starts at x. */
export const groupMid = (x: number) => x + (2 * TILE + GAP) / 2;

type Pos = { x: number; y: number };
export const grid = (origin: Pos, i: number): Pos => ({
  x: origin.x + (i % 2) * (TILE + GAP),
  y: origin.y + Math.floor(i / 2) * (TILE + GAP),
});
export const slot = (s: number): Pos => ({ x: GATE.x, y: GATE.y + s * (TILE + GAP) });

export function Tiles({ t, frame, paths }: { t: Theme; frame: number; paths: TileKey[][] }) {
  return (
    <>
      {paths.map((keys, i) => {
        const { x, y, state } = tileAlong(frame, keys);
        return <Tile key={i} t={t} x={x} y={y} state={state} appear={springIn(frame, 0.3 + i * 0.06)} />;
      })}
    </>
  );
}
