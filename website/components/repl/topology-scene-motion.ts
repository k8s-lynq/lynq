import { useLayoutEffect, useRef, type RefObject } from 'react';

const motionQuery = '(prefers-reduced-motion: reduce)';
const easing = 'cubic-bezier(.22, .65, .32, 1)';

export function sceneBounds(element: HTMLElement, root: HTMLElement) {
  let x = 0;
  let y = 0;
  for (let current: HTMLElement | null = element; current && current !== root; current = current.offsetParent as HTMLElement | null) {
    x += current.offsetLeft;
    y += current.offsetTop;
  }
  return new DOMRect(x, y, element.offsetWidth, element.offsetHeight);
}

type SceneItem = {
  element: HTMLElement;
  bounds: DOMRect;
  origin?: string;
  revision?: string;
  animation?: Animation;
  pulse?: Animation;
  opacity: number;
};

const keyOf = (element: HTMLElement) => element.dataset.sceneKey ?? element.dataset.topologyAnchor!;
const fadeReflow = (element: HTMLElement) => element.dataset.sceneReflow === 'fade';
const fadeInPlace = (element: HTMLElement) => fadeReflow(element) || element.hasAttribute('data-scene-fade');
const overlaps = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const position = (x: number, y: number, scale = 1) => ({
  translate: `${x}px ${y}px`,
  scale: String(scale),
});

function direction(from: DOMRect | undefined, to: DOMRect) {
  if (!from) return position(0, -9, .98);
  const dx = from.x + from.width / 2 - (to.x + to.width / 2);
  const dy = from.y + from.height / 2 - (to.y + to.height / 2);
  const fraction = Math.min(.32, 28 / (Math.hypot(dx, dy) || 1));
  return position(dx * fraction, dy * fraction, .96);
}

function pose(item: SceneItem | undefined) {
  const effect = item?.animation?.effect as KeyframeEffect | undefined;
  const progress = effect?.getComputedTiming().progress;
  if (item && effect && progress != null) {
    const [from, to] = effect.getKeyframes();
    const [startX, startY = 0] = String(from.translate).split(' ').map(parseFloat);
    const [endX, endY = 0] = String(to.translate).split(' ').map(parseFloat);
    const interpolate = (start: number, end: number) => start + (end - start) * progress;
    return { x: interpolate(startX, endX), y: interpolate(startY, endY),
      scale: interpolate(Number(from.scale), Number(to.scale)), opacity: interpolate(Number(from.opacity), Number(to.opacity)) };
  }
  return { x: 0, y: 0, scale: 1, opacity: item?.opacity ?? 1 };
}

export function useTopologySceneMotion(
  stage: string | undefined,
  world: RefObject<HTMLDivElement | null>,
  viewport: RefObject<HTMLDivElement | null>,
) {
  const previous = useRef(new Map<string, SceneItem>());
  const exits = useRef(new Map<string, SceneItem>());
  const previousStage = useRef<string>(undefined);
  const focused = useRef<HTMLElement | null>(null);
  const enabled = stage !== undefined;

  useLayoutEffect(() => {
    if (!enabled || !viewport.current) return;
    const screen = viewport.current;
    const media = window.matchMedia(motionQuery);
    const onFocus = (event: FocusEvent) => { focused.current = event.target as HTMLElement; };
    const onBlur = (event: FocusEvent) => {
      if (event.relatedTarget && !screen.contains(event.relatedTarget as Node)) focused.current = null;
    };
    const stopMotion = () => {
      if (!media.matches) return;
      for (const item of previous.current.values()) {
        item.animation?.cancel();
        item.pulse?.cancel();
      }
      for (const item of exits.current.values()) {
        item.animation?.cancel();
        item.element.remove();
      }
      exits.current.clear();
    };
    screen.addEventListener('focusin', onFocus);
    screen.addEventListener('focusout', onBlur);
    media.addEventListener('change', stopMotion);
    return () => {
      screen.removeEventListener('focusin', onFocus);
      screen.removeEventListener('focusout', onBlur);
      media.removeEventListener('change', stopMotion);
    };
  }, [enabled, viewport]);

  useLayoutEffect(() => {
    const root = world.current;
    if (stage === undefined || !root) return;
    const current = new Map<string, SceneItem>();
    for (const element of root.querySelectorAll<HTMLElement>('[data-scene-key], [data-topology-anchor]')) {
      const bounds = sceneBounds(element, root);
      current.set(keyOf(element), { element, bounds, origin: element.dataset.sceneOrigin, revision: element.dataset.sceneRevision, opacity: 1 });
    }

    const last = previous.current;
    const animate = previousStage.current !== undefined && previousStage.current !== stage && !window.matchMedia(motionQuery).matches;
    const focus = focused.current;
    if (focus && !focus.isConnected && document.activeElement === document.body) {
      viewport.current?.focus({ preventScroll: true });
    }

    for (const [key, item] of current) {
      const before = last.get(key);
      const exit = exits.current.get(key);
      const active = exit ?? before;
      const moving = active?.animation?.playState === 'running';
      const { x, y, scale, opacity } = pose(active);
      active?.animation?.cancel();
      active?.pulse?.cancel();
      item.opacity = Number(getComputedStyle(item.element).opacity);
      if (exit) {
        exit.element.remove();
        exits.current.delete(key);
      }
      if (!animate) continue;
      if (!before) {
        const origin = item.origin ? current.get(item.origin) ?? last.get(item.origin) : undefined;
        // Gutter-routed cards fade in place so they stay clear of connections while appearing.
        const start = fadeReflow(item.element) ? position(0, 0)
          : exit ? position(exit.bounds.x - item.bounds.x + x, exit.bounds.y - item.bounds.y + y, scale)
          : fadeInPlace(item.element) ? position(0, 0)
          : direction(origin?.bounds, item.bounds);
        const schema = key === 'schema';
        item.animation = item.element.animate([
          { ...start, opacity: exit ? opacity : item.opacity * (schema ? .8 : .46), clipPath: schema ? 'inset(0 0 68% 0)' : undefined },
          { ...position(0, 0), opacity: item.opacity, clipPath: schema ? 'inset(0)' : undefined },
        ], { duration: 290, easing });
        continue;
      }
      // A moving parent already carries its children. Compensate only for local reflow.
      const parent = item.element.parentElement?.closest<HTMLElement>('[data-scene-key], [data-topology-anchor]');
      const parentNow = parent && current.get(keyOf(parent));
      const parentBefore = parent && last.get(keyOf(parent));
      const deltaX = before.bounds.x - item.bounds.x - (parentNow && parentBefore ? parentBefore.bounds.x - parentNow.bounds.x : 0) + x;
      const deltaY = before.bounds.y - item.bounds.y - (parentNow && parentBefore ? parentBefore.bounds.y - parentNow.bounds.y : 0) + y;
      if (deltaX || deltaY || moving) {
        // A supplementary panel can span the lanes an entering card needs. Fade at
        // the new layout position so the panel never sweeps across those ports.
        const start = fadeReflow(item.element)
          ? { ...position(0, 0), opacity: deltaX || deltaY ? Math.min(opacity, item.opacity * .46) : opacity }
          : { ...position(deltaX, deltaY, scale), opacity };
        item.animation = item.element.animate([start, { ...position(0, 0), opacity: item.opacity }], { duration: 270, easing });
      }
      if (item.revision !== before.revision && item.revision !== undefined) {
        item.pulse = item.element.animate([{ outline: '2px solid var(--lynq-kind-form)', outlineOffset: '1px' }, { outline: '2px solid transparent', outlineOffset: '3px' }], { duration: 430, easing });
      }
    }

    for (const item of exits.current.values()) {
      item.animation?.cancel();
      item.element.remove();
    }
    exits.current.clear();
    const present = [...current.values()];
    const panels = present.filter(({ element }) => fadeReflow(element));
    const anchors = present.filter(({ element }) => element.hasAttribute('data-topology-anchor'));
    for (const [key, item] of last) {
      if (current.has(key)) continue;
      const { x, y, scale, opacity } = pose(item);
      item.animation?.cancel();
      item.pulse?.cancel();
      if (!animate) continue;
      const { bounds } = item;
      // An exit copy is decorative. Leave space the new layout already uses for
      // a panel or an anchor clear as soon as that content arrives.
      const occupied = fadeReflow(item.element) ? anchors : panels;
      const departure = new DOMRect(bounds.x + x, bounds.y + y, bounds.width, bounds.height);
      if (occupied.some((item) => overlaps(departure, item.bounds))) continue;
      const ghost = item.element.cloneNode(true) as HTMLElement;
      const origin = item.origin ? current.get(item.origin) ?? last.get(item.origin) : undefined;
      ghost.removeAttribute('data-scene-key');
      ghost.removeAttribute('data-topology-anchor');
      ghost.removeAttribute('id');
      ghost.querySelector('[data-logical-children]')?.replaceChildren();
      ghost.querySelectorAll('[id]').forEach((child) => child.removeAttribute('id'));
      ghost.setAttribute('aria-hidden', 'true');
      ghost.inert = true;
      ghost.dataset.sceneExit = key;
      const schema = key === 'schema';
      Object.assign(ghost.style, {
        position: 'absolute', zIndex: schema ? '0' : '5', margin: '0', pointerEvents: 'none',
        left: `${bounds.x}px`, top: `${bounds.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px`,
      });
      root.append(ghost);
      ghost.scrollTop = item.element.scrollTop;
      const animation = ghost.animate([
        { ...position(x, y, scale), opacity, clipPath: schema ? 'inset(0)' : undefined },
        { ...(fadeInPlace(item.element) ? position(x, y, scale) : direction(origin?.bounds, bounds)),
          opacity: 0, clipPath: schema ? 'inset(0 0 100% 0)' : undefined },
      ], { duration: 220, easing: schema ? easing : 'ease-in' });
      exits.current.set(key, { ...item, element: ghost, animation });
      const remove = () => {
        ghost.remove();
        if (exits.current.get(key)?.element === ghost) exits.current.delete(key);
      };
      void animation.finished.then(remove, remove);
    }

    previous.current = current;
    previousStage.current = stage;
  }, [stage, viewport, world]);
}
