import { useCallback, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';

type PressKind = 'icon' | 'control' | 'card';

interface ActivePressState {
  el: HTMLElement;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  downAt: number;
  cancelledByScroll: boolean;
  rippleSpawned: boolean;
  touchRippleTimer: number | null;
}

const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'select',
  'summary',
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[data-click-feedback]',
  'input[type="checkbox"]',
  'input[type="radio"]',
  'input[type="submit"]',
  'input[type="button"]',
  'input[type="reset"]',
  'input[type="file"]',
  'label',
].join(',');

const SCROLL_CANCEL_MOVE_PX = 8;
const MOUSE_CANCEL_MOVE_PX = 20;
const MIN_PRESSED_MS = 95;
const TOUCH_HOLD_RIPPLE_DELAY_MS = 65;

let initializedCleanup: (() => void) | null = null;

function isElementDisabled(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return true;
  if (el.getAttribute('aria-disabled') === 'true') return true;
  if (el instanceof HTMLButtonElement || el instanceof HTMLSelectElement || el instanceof HTMLInputElement) {
    if (el.disabled) return true;
  }
  if (el.tagName === 'LABEL') {
    const labelEl = el as HTMLLabelElement;
    if (labelEl.control && 'disabled' in labelEl.control && (labelEl.control as HTMLInputElement).disabled) {
      return true;
    }
  }
  return false;
}

function isInteractiveLabel(label: HTMLLabelElement): boolean {
  if (label.hasAttribute('data-click-feedback')) return true;
  if (label.classList.contains('cursor-pointer')) return true;
  const nested = label.querySelector('input[type="file"], input[type="checkbox"], input[type="radio"]');
  if (nested) return true;
  if (label.control instanceof HTMLInputElement) {
    return ['file', 'checkbox', 'radio'].includes(label.control.type);
  }
  return false;
}

function findInteractiveTarget(rawTarget: EventTarget | null): HTMLElement | null {
  if (!(rawTarget instanceof Element)) return null;
  let candidate = rawTarget.closest(INTERACTIVE_SELECTOR) as HTMLElement | null;

  while (candidate) {
    if (candidate.closest('[data-no-click-feedback]')) {
      return null;
    }

    // Ignore Google Map panning/canvas unless an actual overlay button/role=button was clicked
    if (
      candidate.closest('.gm-style') &&
      candidate.tagName !== 'BUTTON' &&
      candidate.getAttribute('role') !== 'button'
    ) {
      return null;
    }

    if (candidate.tagName === 'LABEL' && !isInteractiveLabel(candidate as HTMLLabelElement)) {
      const parent = candidate.parentElement;
      candidate = parent ? (parent.closest(INTERACTIVE_SELECTOR) as HTMLElement | null) : null;
      continue;
    }

    if (isElementDisabled(candidate)) {
      return null;
    }

    return candidate;
  }

  return null;
}

function resolvePressKind(el: HTMLElement): PressKind {
  const rect = el.getBoundingClientRect();
  if (
    el.hasAttribute('data-feedback-card') ||
    el.tagName === 'ARTICLE' ||
    (rect.width >= 150 && rect.height >= 72)
  ) {
    return 'card';
  }
  if (rect.width > 0 && rect.height > 0 && rect.width <= 44 && rect.height <= 44) {
    return 'icon';
  }
  return 'control';
}

function parseRgb(colorStr: string): [number, number, number, number] | null {
  const match = colorStr.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!match) return null;
  return [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    match[4] !== undefined ? Number(match[4]) : 1,
  ];
}

function resolveRippleColor(el: HTMLElement): string {
  let curr: HTMLElement | null = el;
  for (let depth = 0; depth < 6 && curr; depth++) {
    const bg = window.getComputedStyle(curr).backgroundColor;
    const rgba = parseRgb(bg);
    if (rgba && rgba[3] > 0.12) {
      const [r, g, b] = rgba;
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      // Dark backgrounds (e.g. #141416, #991B1B, emerald-600) get crisp light wave
      if (luminance < 0.48) {
        return 'rgba(255, 255, 255, 0.24)';
      }
      // Warm amber/gold surfaces get dark ink ripple
      if (r > 190 && g > 130 && b < 110) {
        return 'rgba(20, 20, 22, 0.16)';
      }
      // Light white/zinc surfaces get subtle BUHKARI crimson tint
      return 'rgba(153, 27, 27, 0.13)';
    }
    curr = curr.parentElement;
  }
  return 'rgba(153, 27, 27, 0.13)';
}

function getOrCreateRippleLayer(): HTMLElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  let layer = document.getElementById('bfh-ripple-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'bfh-ripple-layer';
    layer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(layer);
  }
  return layer;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function shouldSkipRipple(el: HTMLElement): boolean {
  if (prefersReducedMotion()) return true;
  if (el.hasAttribute('data-no-ripple') || el.closest('[data-no-ripple]')) return true;
  if (el.tagName === 'SELECT') return true;
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio' || el.type === 'file')) {
    return true;
  }
  return false;
}

function spawnRipple(el: HTMLElement, clientX?: number, clientY?: number): void {
  if (shouldSkipRipple(el)) return;
  const layer = getOrCreateRippleLayer();
  if (!layer) return;

  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  // Limit active simultaneous ripple hosts
  while (layer.childElementCount >= 6 && layer.firstElementChild) {
    layer.removeChild(layer.firstElementChild);
  }

  const cs = window.getComputedStyle(el);
  const host = document.createElement('span');
  host.className = 'bfh-ripple-host';
  host.style.left = `${rect.left}px`;
  host.style.top = `${rect.top}px`;
  host.style.width = `${rect.width}px`;
  host.style.height = `${rect.height}px`;
  host.style.borderRadius = cs.borderRadius || '0px';

  const originX = typeof clientX === 'number' && clientX > 0 ? clientX - rect.left : rect.width / 2;
  const originY = typeof clientY === 'number' && clientY > 0 ? clientY - rect.top : rect.height / 2;

  const maxDistX = Math.max(originX, rect.width - originX);
  const maxDistY = Math.max(originY, rect.height - originY);
  const radius = Math.hypot(maxDistX, maxDistY);
  const diameter = Math.max(24, Math.ceil(radius * 2));

  const circle = document.createElement('span');
  circle.className = 'bfh-ripple-circle';
  circle.style.width = `${diameter}px`;
  circle.style.height = `${diameter}px`;
  circle.style.left = `${originX - diameter / 2}px`;
  circle.style.top = `${originY - diameter / 2}px`;
  circle.style.backgroundColor = resolveRippleColor(el);

  host.appendChild(circle);
  layer.appendChild(host);

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    host.remove();
  };
  circle.addEventListener('animationend', cleanup, { once: true });
  window.setTimeout(cleanup, 420);
}

function clearActiveRipples(): void {
  if (typeof document === 'undefined') return;
  const layer = document.getElementById('bfh-ripple-layer');
  if (layer) {
    layer.replaceChildren();
  }
}

function applyPressedAttribute(el: HTMLElement, kind: PressKind): void {
  el.setAttribute('data-bfh-press', kind);
  el.setAttribute('data-pressed', 'true');
}

function removePressedAttribute(el: HTMLElement): void {
  el.removeAttribute('data-pressed');
  el.removeAttribute('data-bfh-press');
}

export function initGlobalClickFeedback(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => undefined;
  }
  if (initializedCleanup) {
    return initializedCleanup;
  }

  let activePress: ActivePressState | null = null;
  let releaseTimer: number | null = null;
  let recentScrollTarget: HTMLElement | null = null;
  let recentTouchScrollUntil = 0;

  const clearReleaseTimer = () => {
    if (releaseTimer !== null) {
      window.clearTimeout(releaseTimer);
      releaseTimer = null;
    }
  };

  const clearCurrentPressImmediately = () => {
    clearReleaseTimer();
    if (!activePress) return;
    if (activePress.touchRippleTimer !== null) {
      window.clearTimeout(activePress.touchRippleTimer);
      activePress.touchRippleTimer = null;
    }
    removePressedAttribute(activePress.el);
    activePress = null;
  };

  const schedulePressRelease = (el: HTMLElement, downAt: number) => {
    clearReleaseTimer();
    const elapsed = performance.now() - downAt;
    const wait = Math.max(0, MIN_PRESSED_MS - elapsed);
    if (wait === 0) {
      removePressedAttribute(el);
    } else {
      releaseTimer = window.setTimeout(() => {
        removePressedAttribute(el);
        releaseTimer = null;
      }, wait);
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = findInteractiveTarget(e.target);
    if (!target) return;

    clearCurrentPressImmediately();

    const kind = resolvePressKind(target);
    applyPressedAttribute(target, kind);

    const state: ActivePressState = {
      el: target,
      pointerId: e.pointerId,
      pointerType: e.pointerType || 'mouse',
      startX: e.clientX,
      startY: e.clientY,
      downAt: performance.now(),
      cancelledByScroll: false,
      rippleSpawned: false,
      touchRippleTimer: null,
    };

    if (state.pointerType === 'mouse') {
      spawnRipple(target, e.clientX, e.clientY);
      state.rippleSpawned = true;
    } else {
      // Delay touch ripple slightly so fast vertical/horizontal scroll gestures never flash
      state.touchRippleTimer = window.setTimeout(() => {
        state.touchRippleTimer = null;
        if (activePress === state && !state.cancelledByScroll && !state.rippleSpawned) {
          spawnRipple(state.el, state.startX, state.startY);
          state.rippleSpawned = true;
        }
      }, TOUCH_HOLD_RIPPLE_DELAY_MS);
    }

    activePress = state;
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!activePress || e.pointerId !== activePress.pointerId) return;
    const dx = e.clientX - activePress.startX;
    const dy = e.clientY - activePress.startY;
    const dist = Math.hypot(dx, dy);
    const threshold = activePress.pointerType === 'mouse' ? MOUSE_CANCEL_MOVE_PX : SCROLL_CANCEL_MOVE_PX;

    if (dist > threshold) {
      activePress.cancelledByScroll = true;
      if (activePress.touchRippleTimer !== null) {
        window.clearTimeout(activePress.touchRippleTimer);
        activePress.touchRippleTimer = null;
      }
      if (activePress.pointerType !== 'mouse') {
        recentScrollTarget = activePress.el;
        recentTouchScrollUntil = performance.now() + 360;
      }
      removePressedAttribute(activePress.el);
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!activePress || e.pointerId !== activePress.pointerId) return;
    const state = activePress;
    activePress = null;

    if (state.touchRippleTimer !== null) {
      window.clearTimeout(state.touchRippleTimer);
      state.touchRippleTimer = null;
    }

    if (state.cancelledByScroll) {
      removePressedAttribute(state.el);
      return;
    }

    if (!state.rippleSpawned) {
      spawnRipple(state.el, e.clientX || state.startX, e.clientY || state.startY);
    }
    schedulePressRelease(state.el, state.downAt);
  };

  const onPointerCancel = (e: PointerEvent) => {
    if (!activePress || e.pointerId !== activePress.pointerId) return;
    if (activePress.pointerType !== 'mouse') {
      recentScrollTarget = activePress.el;
      recentTouchScrollUntil = performance.now() + 360;
    }
    clearCurrentPressImmediately();
  };

  const onAnyScroll = () => {
    clearActiveRipples();
    if (activePress && activePress.pointerType !== 'mouse') {
      activePress.cancelledByScroll = true;
      recentScrollTarget = activePress.el;
      recentTouchScrollUntil = performance.now() + 360;
      clearCurrentPressImmediately();
    }
  };

  const onClickCapture = (e: MouseEvent) => {
    // Only suppress synthetic tap clicks immediately following a cancelled touch scroll gesture
    if (
      e.isTrusted &&
      e.detail > 0 &&
      recentScrollTarget &&
      performance.now() < recentTouchScrollUntil &&
      e.target instanceof Node &&
      (e.target === recentScrollTarget || recentScrollTarget.contains(e.target))
    ) {
      e.preventDefault();
      e.stopPropagation();
      recentScrollTarget = null;
      recentTouchScrollUntil = 0;
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const raw = e.target;
    if (!(raw instanceof HTMLElement)) return;
    if (raw.tagName === 'TEXTAREA' || raw.isContentEditable) return;
    if (
      raw instanceof HTMLInputElement &&
      !['button', 'submit', 'reset', 'checkbox', 'radio', 'file'].includes(raw.type)
    ) {
      return;
    }

    const target = findInteractiveTarget(raw);
    if (!target) return;
    // Links navigate on Enter, not Space
    if (target.tagName === 'A' && e.key === ' ') return;

    const kind = resolvePressKind(target);
    applyPressedAttribute(target, kind);
    if (!e.repeat) {
      spawnRipple(target);
    }
    schedulePressRelease(target, performance.now());
  };

  const onWindowBlur = () => {
    clearCurrentPressImmediately();
    clearActiveRipples();
  };

  document.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
  document.addEventListener('pointermove', onPointerMove, { passive: true, capture: true });
  document.addEventListener('pointerup', onPointerUp, { passive: true, capture: true });
  document.addEventListener('pointercancel', onPointerCancel, { passive: true, capture: true });
  document.addEventListener('scroll', onAnyScroll, { passive: true, capture: true });
  document.addEventListener('click', onClickCapture, { capture: true });
  document.addEventListener('keydown', onKeyDown, { passive: true, capture: true });
  window.addEventListener('blur', onWindowBlur, { passive: true });

  const cleanup = () => {
    clearCurrentPressImmediately();
    clearActiveRipples();
    document.removeEventListener('pointerdown', onPointerDown, { capture: true });
    document.removeEventListener('pointermove', onPointerMove, { capture: true });
    document.removeEventListener('pointerup', onPointerUp, { capture: true });
    document.removeEventListener('pointercancel', onPointerCancel, { capture: true });
    document.removeEventListener('scroll', onAnyScroll, { capture: true });
    document.removeEventListener('click', onClickCapture, { capture: true });
    document.removeEventListener('keydown', onKeyDown, { capture: true });
    window.removeEventListener('blur', onWindowBlur);
    initializedCleanup = null;
  };

  initializedCleanup = cleanup;
  return cleanup;
}

export function handleCardKeyDown(
  e: ReactKeyboardEvent<HTMLElement>,
  onActivate: () => void
): void {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    onActivate();
  }
}

export function useActionLock() {
  const [busy, setBusy] = useState(false);
  const lockRef = useRef(false);

  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (lockRef.current) return undefined;
    lockRef.current = true;
    setBusy(true);
    try {
      return await fn();
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }, []);

  return { busy, run };
}
