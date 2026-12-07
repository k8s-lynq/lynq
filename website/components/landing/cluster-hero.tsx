'use client';

import { Pause, Play } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import type { DemoDatasource } from '@/lib/sim/customers';
import type { DemoEvent } from '@/components/repl/use-session';
import { RESOURCE_KINDS, resourceChanges, resourceCounts, type ResourceAction } from './cluster-hero-resources';
import styles from './cluster-hero.module.css';

const SOURCES = [
  { id: 'sql-server', image: '/hero/sql-server.svg' },
  { id: 'postgresql', image: '/hero/postgresql.svg', label: 'PostgreSQL' },
  { id: 'mysql', image: '/mysql-icon.svg', label: 'MySQL' },
  { id: 'mongodb', image: '/hero/mongodb.svg' },
  { id: 'sqlite', image: '/hero/sqlite.svg', label: 'SQLite' },
  { id: 'oracle-database', image: '/hero/oracle-database.png' },
] as const;
const ROW_MS = 850;
const RECONCILE_MS = 1100;
const ACTIONS = ['delete', 'update', 'create'] as const;

interface ClusterSignal {
  action: ResourceAction;
  kinds: Set<string>;
  start: number;
}

export interface ClusterHeroHandle {
  receive: (event: DemoEvent) => void;
}

type Point = { x: number; y: number };
type Curve = [Point, Point, Point, Point];
type Signal = 'row' | 'apply';

function pathPalette(art: HTMLElement) {
  const styles = getComputedStyle(art);
  const row = styles.getPropertyValue('--row-line').trim();
  if (!row) return null;
  return {
    row,
    rowHalo: styles.getPropertyValue('--row-halo'),
    rowSignal: styles.getPropertyValue('--row-signal'),
    muted: styles.getPropertyValue('--muted-line'),
    overlap: styles.getPropertyValue('--overlap-line'),
    apply: styles.getPropertyValue('--apply-line'),
    applyHalo: styles.getPropertyValue('--apply-halo'),
    applySignal: styles.getPropertyValue('--apply-signal'),
    branch: styles.getPropertyValue('--branch-line'),
    create: styles.getPropertyValue('--apply-signal'),
    update: styles.getPropertyValue('--row-signal'),
    delete: styles.getPropertyValue('--cleanup-signal'),
  };
}

function center(element: Element, bounds: DOMRect): Point {
  const rect = element.getBoundingClientRect();
  return {
    x: rect.left - bounds.left + rect.width / 2,
    y: rect.top - bounds.top + rect.height / 2,
  };
}

function clamp(progress: number) {
  return Math.min(1, Math.max(0, progress));
}

function ease(t: number) {
  return t * t * (3 - 2 * t);
}

function pointAt([start, first, second, end]: Curve, t: number): Point {
  const u = 1 - t;
  const weights = [u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3];
  const points = [start, first, second, end];
  return {
    x: points.reduce((sum, point, i) => sum + point.x * weights[i], 0),
    y: points.reduce((sum, point, i) => sum + point.y * weights[i], 0),
  };
}

function drawCurve(
  context: CanvasRenderingContext2D,
  [start, first, second, end]: Curve,
  color: string,
  width: number,
  dashed = false,
) {
  context.strokeStyle = color;
  context.lineWidth = width;
  context.setLineDash(dashed ? [2, 5] : []);
  context.beginPath();
  context.moveTo(start.x, start.y);
  context.bezierCurveTo(first.x, first.y, second.x, second.y, end.x, end.y);
  context.stroke();
}

function drawSignal(context: CanvasRenderingContext2D, curve: Curve, progress: number, kind: Signal, color: string, reverse = false) {
  if (progress <= 0 || progress >= 1) return;

  const travel = reverse ? 1 - ease(progress) : ease(progress);
  const point = pointAt(curve, travel);
  const ahead = pointAt(curve, Math.min(travel + 0.018, 1));
  const opacity = ease(clamp(progress / 0.15)) * ease(clamp((1 - progress) / 0.21));
  const width = kind === 'row' ? 21 : 8;
  const height = kind === 'row' ? 4 : 8;

  context.save();
  context.translate(point.x, point.y);
  context.rotate(Math.atan2(ahead.y - point.y, ahead.x - point.x));
  context.fillStyle = color;
  context.globalAlpha = opacity;
  context.shadowColor = context.fillStyle;
  context.shadowBlur = 12;
  context.beginPath();
  context.roundRect(-width / 2, -height / 2, width, height, 2);
  context.fill();
  if (kind === 'row') {
    context.globalAlpha = opacity * 0.62;
    context.fillRect(-16, -1, 3, 2);
    context.fillRect(-22, -1, 2, 2);
  }
  context.restore();
}

export function ClusterHero({ ref, datasource, onSelectDatasource }: {
  ref: Ref<ClusterHeroHandle>;
  datasource: DemoDatasource;
  onSelectDatasource: (source: DemoDatasource) => void;
}) {
  const artRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pauseRef = useRef<((paused: boolean) => void) | null>(null);
  const [paused, setPaused] = useState(false);
  const receiverRef = useRef<((event: DemoEvent) => void) | null>(null);

  useImperativeHandle(ref, () => ({ receive: (event) => receiverRef.current?.(event) }), []);

  useEffect(() => {
    const scene = artRef.current;
    const surface = canvasRef.current;
    const drawingContext = surface?.getContext('2d');
    if (!scene || !surface || !drawingContext) return;
    const art = scene;
    const canvas = surface;
    const context = drawingContext;

    const sourceTiles = [...art.querySelectorAll('[data-source]')];
    const source = art.querySelector<HTMLElement>(`[data-source="${datasource}"]`)!;
    const lynqTile = art.querySelector('[data-lynq]')!;
    const kubernetesTile = art.querySelector('[data-kubernetes]')!;
    const cluster = art.querySelector<HTMLElement>('[data-cluster]')!;
    const resourceTiles = [...cluster.querySelectorAll<HTMLElement>('[data-resource]')];
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0;
    let height = 0;
    let fanIn: { curve: Curve; active: boolean; demo: boolean; behindCopy: boolean }[] = [];
    let applyPath: Curve;
    let fanOut: Curve[] = [];
    let frame = 0;
    let isPaused = art.parentElement?.dataset.paused === 'true';
    let palette = pathPalette(art);
    let rowSignals: number[] = [];
    let clusterSignals: ClusterSignal[] = [];
    let counts = resourceCounts([]);

    function draw(now = performance.now()) {
      if (!width || !height) return;
      const colors = (palette ??= pathPalette(art));
      if (!colors) return;
      rowSignals = rowSignals.filter((start) => now < start + ROW_MS);
      clusterSignals = clusterSignals.filter(({ start }) => now < start + RECONCILE_MS);
      const reading = rowSignals.some((start) => now >= start);
      const rowActivity = String(reading);
      if (source.dataset.rowSignal !== rowActivity) source.dataset.rowSignal = rowActivity;

      context.clearRect(0, 0, width, height);
      for (const { curve, active, demo, behindCopy } of fanIn) {
        if (active) {
          drawCurve(context, curve, colors.rowHalo, 6);
          drawCurve(context, curve, colors.row, 1.4);
          if (!demo) continue;
          for (const start of rowSignals) {
            drawSignal(context, curve, (now - start) / ROW_MS, 'row', colors.rowSignal);
          }
        } else {
          drawCurve(context, curve, behindCopy ? colors.overlap : colors.muted, 1, true);
        }
      }

      drawCurve(context, applyPath, colors.applyHalo, 8);
      drawCurve(context, applyPath, colors.apply, 1.4);
      const output = applyPath[3];
      const junction = fanOut[0][0];
      drawCurve(context, [output, output, junction, junction], colors.apply, 1.3);
      for (const { action, start } of clusterSignals) {
        const deleting = action === 'delete';
        const progress = (now - start - (deleting ? 500 : 0)) / 520;
        drawSignal(context, applyPath, progress, 'apply', colors[action], deleting);
      }
      cluster.style.setProperty('--reveal', String(clusterSignals.some(({ start }) => now >= start) ? 1 : 0.4));
      fanOut.forEach((curve, i) => {
        const kind = RESOURCE_KINDS[i];
        const tile = resourceTiles[i];
        const present = counts[kind] > 0;
        const count = String(counts[kind]);
        if (tile.dataset.count !== count) {
          tile.dataset.count = count;
          tile.style.setProperty('--instances', String(Math.min(5, counts[kind])));
        }
        tile.style.setProperty('--reveal', present ? '1' : '0');
        drawCurve(context, curve, present ? colors.apply : colors.branch, 1.15, !present);

        let visibleAction: ResourceAction | undefined;
        let intensity = 0;
        for (const { action, kinds, start } of clusterSignals) {
          if (!kinds.has(kind) || now < start) continue;
          visibleAction = action;
          const deleting = action === 'delete';
          const delay = deleting ? i * 55 : 460 + i * 55;
          const progress = (now - start - delay) / 390;
          drawSignal(context, curve, progress, 'apply', colors[action], deleting);
          intensity = ease(clamp((now - start) / 90)) * ease(clamp((start + RECONCILE_MS - now) / 180));
        }
        if (visibleAction) {
          if (tile.dataset.change !== visibleAction) tile.dataset.change = visibleAction;
        } else if (tile.dataset.change) {
          delete tile.dataset.change;
        }
        tile.style.setProperty('--activity', String(intensity));
      });
    }

    function resize() {
      const bounds = canvas.getBoundingClientRect();
      width = bounds.width;
      height = bounds.height;
      if (!width || !height) return;

      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      palette = pathPalette(art);
      const lynq = center(lynqTile, bounds);
      const lynqRadius = lynqTile.getBoundingClientRect().width / 2;
      const kubernetes = center(kubernetesTile, bounds);
      const overlapCopy = getComputedStyle(art).getPropertyValue('--copy-overlap') === '1';
      fanIn = sourceTiles.map((tile) => {
        const id = tile.getAttribute('data-source');
        const source = center(tile, bounds);
        const active = tile.hasAttribute('data-supported');
        const bend = source.x < lynq.x ? -0.045 : 0.045;
        const behindCopy = overlapCopy && id === 'mongodb';
        const firstBend = behindCopy
          ? { x: lynq.x + (source.x - lynq.x) * 0.48, y: source.y + (lynq.y - source.y) * 0.1 }
          : { x: source.x + bend * width, y: source.y + (lynq.y - source.y) * 0.49 };
        const lastBend = { x: (lynq.x + source.x) / 2, y: lynq.y - (lynq.y - source.y) * 0.18 };
        const dx = lastBend.x - lynq.x;
        const dy = lastBend.y - lynq.y;
        const offset = (lynqRadius + 12) / (Math.max(Math.abs(dx), Math.abs(dy)) || 1);
        const endpoint = active ? lynq : { x: lynq.x + dx * offset, y: lynq.y + dy * offset };
        return { active, demo: id === datasource, behindCopy, curve: [source, firstBend, lastBend, endpoint] };
      });
      const drop = kubernetes.y - lynq.y;
      applyPath = [
        lynq,
        { x: lynq.x - 10, y: lynq.y + drop * 0.72 },
        { x: kubernetes.x - (kubernetes.x - lynq.x) * 0.33, y: lynq.y + drop * 0.58 },
        kubernetes,
      ];
      const junction = { x: kubernetes.x, y: kubernetes.y + 39 };
      fanOut = resourceTiles.map((tile) => {
        const resource = center(tile, bounds);
        return [
          junction,
          { x: junction.x, y: junction.y + (resource.y - junction.y) * 0.6 },
          { x: resource.x, y: junction.y + (resource.y - junction.y) * 0.4 },
          resource,
        ];
      });
      draw();
    }

    function tick(now: number) {
      frame = 0;
      draw(now);
      if (rowSignals.length || clusterSignals.length) frame = requestAnimationFrame(tick);
    }

    function canAnimate() {
      return !isPaused && !motion.matches && !document.hidden;
    }

    function settle() {
      cancelAnimationFrame(frame);
      frame = 0;
      rowSignals = [];
      clusterSignals = [];
      draw();
    }

    function syncPlayback() {
      if (!canAnimate()) settle();
    }

    receiverRef.current = (event) => {
      const now = performance.now();
      if (event.type === 'reset') {
        counts = resourceCounts(event.nodes);
        settle();
        return;
      }
      if (event.type === 'database-write') {
        if (canAnimate()) {
          const previous = rowSignals.at(-1) ?? now - 110;
          rowSignals.push(Math.max(now, previous + 110));
        }
      } else {
        counts = resourceCounts(event.nodes);
        if (canAnimate()) {
          const changes = resourceChanges(event.before, event.nodes);
          let start = now;
          for (const action of ACTIONS) {
            const kinds = changes.get(action);
            if (!kinds) continue;
            clusterSignals.push({ action, kinds, start });
            start += 650;
          }
        }
      }
      draw(now);
      if (!frame && (rowSignals.length || clusterSignals.length)) frame = requestAnimationFrame(tick);
    };
    pauseRef.current = (next) => {
      isPaused = next;
      syncPlayback();
    };
    const themeObserver = new MutationObserver(() => {
      palette = pathPalette(art);
      draw();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    motion.addEventListener('change', syncPlayback);
    document.addEventListener('visibilitychange', syncPlayback);
    resize();
    syncPlayback();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      themeObserver.disconnect();
      motion.removeEventListener('change', syncPlayback);
      document.removeEventListener('visibilitychange', syncPlayback);
      source.dataset.rowSignal = 'false';
      pauseRef.current = null;
      receiverRef.current = null;
    };
  }, [datasource]);

  return (
    <figure className={styles.figure} data-paused={paused}>
      <div ref={artRef} className={styles.art}>
        <div className={styles.cluster} data-cluster aria-hidden="true">
          <div className={styles.resources}>
            {RESOURCE_KINDS.map((kind) => {
              const resource = kind.toLowerCase();
              return (
                <div className={styles.resource} key={kind} data-resource={resource}>
                  <span className={`${styles.glyph} ${styles[resource]}`} />
                </div>
              );
            })}
          </div>
        </div>
        <canvas ref={canvasRef} className={styles.paths} aria-hidden="true" />
        {SOURCES.map(source => 'label' in source ? (
          <button
            key={source.id}
            type="button"
            className={`${styles.tile} ${styles.supported}`}
            data-source={source.id}
            data-supported
            aria-label={`Play ${source.label} example`}
            aria-pressed={source.id === datasource}
            title={`Play ${source.label} example`}
            onClick={() => onSelectDatasource(source.id)}
          >
            <Image src={source.image} width={48} height={48} alt={source.label} />
          </button>
        ) : (
          <div key={source.id} className={`${styles.tile} ${styles.muted}`} data-source={source.id}>
            <Image src={source.image} width={48} height={48} alt="" />
          </div>
        ))}
        <div className={`${styles.tile} ${styles.lynq}`} data-lynq>
          <Image src="/logo-128.png" width={64} height={64} alt="" />
          <button
            type="button"
            className={styles.control}
            aria-label={paused ? 'Resume cluster animation' : 'Pause cluster animation'}
            data-paused={paused}
            onClick={() => {
              pauseRef.current?.(!paused);
              setPaused(!paused);
            }}
          >
            {paused ? <Play size={13} aria-hidden /> : <Pause size={13} aria-hidden />}
          </button>
        </div>
        <div className={`${styles.tile} ${styles.kubernetes}`} data-kubernetes>
          <Image src="/k8s-logo.svg" width={48} height={48} alt="" />
        </div>
      </div>
      <figcaption className="sr-only">
        Solid curves connect the supported datasources to Lynq. The moving signal follows the current terminal example.
        Faint resource symbols show kinds the demo has not applied.
        Dashed curves indicate potential integrations.
      </figcaption>
    </figure>
  );
}
