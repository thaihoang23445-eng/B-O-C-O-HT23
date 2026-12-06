import { useEffect } from 'react';

const MAX_PINCH_SCALE = 2.5;
const MIN_PINCH_SCALE = 1;
const SPRING_DURATION_MS = 260;

function getTouchDistance(t1: Touch, t2: Touch): number {
  const dx = t2.clientX - t1.clientX;
  const dy = t2.clientY - t1.clientY;
  return Math.hypot(dx, dy);
}

function getTouchMidpoint(t1: Touch, t2: Touch): { x: number; y: number } {
  return {
    x: (t1.clientX + t2.clientX) / 2,
    y: (t1.clientY + t2.clientY) / 2,
  };
}

/**
 * Enables smooth 2-finger pinch-to-zoom on mobile devices that automatically
 * springs back to the default 1x scale as soon as the user releases their fingers.
 * Also prevents native browser zoom from getting stuck on mobile/PWA.
 */
export function usePinchSpringBack() {
  useEffect(() => {
    const isTouchDevice =
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0 ||
      window.matchMedia('(pointer: coarse)').matches;

    if (!isTouchDevice) return;

    const rootEl = document.getElementById('root');
    if (!rootEl) return;

    let isPinching = false;
    let initialDist = 0;
    let startMidX = 0;
    let startMidY = 0;
    let currentScale = 1;
    let cleanupTimer: number | null = null;

    const clearInlineStyles = () => {
      rootEl.style.transition = '';
      rootEl.style.transform = '';
      rootEl.style.transformOrigin = '';
      rootEl.style.willChange = '';
      if (cleanupTimer !== null) {
        window.clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
    };

    const springBackToDefault = () => {
      if (!isPinching && currentScale === 1) return;
      isPinching = false;
      currentScale = 1;

      rootEl.style.transition = `transform ${SPRING_DURATION_MS}ms cubic-bezier(0.16, 1, 0.3, 1)`;
      rootEl.style.transform = 'translate3d(0px, 0px, 0px) scale(1)';

      if (cleanupTimer !== null) {
        window.clearTimeout(cleanupTimer);
      }
      cleanupTimer = window.setTimeout(() => {
        clearInlineStyles();
      }, SPRING_DURATION_MS + 40);
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (window.innerWidth >= 1024) return;
      if (e.touches.length === 2) {
        if (cleanupTimer !== null) {
          window.clearTimeout(cleanupTimer);
          cleanupTimer = null;
        }

        const [t1, t2] = [e.touches[0], e.touches[1]];
        initialDist = getTouchDistance(t1, t2);
        if (initialDist < 10) return;

        const mid = getTouchMidpoint(t1, t2);
        startMidX = mid.x;
        startMidY = mid.y;

        const rect = rootEl.getBoundingClientRect();
        const originX = mid.x - rect.left;
        const originY = mid.y - rect.top;

        isPinching = true;
        currentScale = 1;

        rootEl.style.transition = 'none';
        rootEl.style.willChange = 'transform';
        rootEl.style.transformOrigin = `${originX}px ${originY}px`;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!isPinching || e.touches.length !== 2) return;
      // Prevent native browser zoom from taking over and getting stuck
      if (e.cancelable) {
        e.preventDefault();
      }

      const [t1, t2] = [e.touches[0], e.touches[1]];
      const dist = getTouchDistance(t1, t2);
      if (initialDist <= 0) return;

      const rawScale = dist / initialDist;
      const clampedScale = Math.min(
        MAX_PINCH_SCALE,
        Math.max(MIN_PINCH_SCALE, rawScale)
      );
      currentScale = clampedScale;

      const mid = getTouchMidpoint(t1, t2);
      const dx = mid.x - startMidX;
      const dy = mid.y - startMidY;

      rootEl.style.transform = `translate3d(${dx}px, ${dy}px, 0px) scale(${clampedScale})`;
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (isPinching && e.touches.length < 2) {
        springBackToDefault();
      }

      // Safety fallback: if a mobile browser somehow applied native zoom, reset viewport scale
      if (
        e.touches.length === 0 &&
        window.innerWidth < 1024 &&
        window.visualViewport &&
        window.visualViewport.scale > 1.02
      ) {
        const viewportMeta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
        if (viewportMeta) {
          viewportMeta.setAttribute(
            'content',
            'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover'
          );
        }
      }
    };

    // Block iOS Safari native gesture zoom so it never sticks after release
    const handleGesture = (e: Event) => {
      if (window.innerWidth < 1024 && e.cancelable) {
        e.preventDefault();
      }
    };

    const handleGestureEnd = (e: Event) => {
      if (window.innerWidth < 1024 && e.cancelable) {
        e.preventDefault();
      }
      if (isPinching) {
        springBackToDefault();
      }
    };

    document.addEventListener('touchstart', handleTouchStart, { passive: true });
    document.addEventListener('touchmove', handleTouchMove, { passive: false });
    document.addEventListener('touchend', handleTouchEnd, { passive: true });
    document.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    document.addEventListener('gesturestart', handleGesture, { passive: false });
    document.addEventListener('gesturechange', handleGesture, { passive: false });
    document.addEventListener('gestureend', handleGestureEnd, { passive: false });

    return () => {
      clearInlineStyles();
      document.removeEventListener('touchstart', handleTouchStart);
      document.removeEventListener('touchmove', handleTouchMove);
      document.removeEventListener('touchend', handleTouchEnd);
      document.removeEventListener('touchcancel', handleTouchEnd);
      document.removeEventListener('gesturestart', handleGesture);
      document.removeEventListener('gesturechange', handleGesture);
      document.removeEventListener('gestureend', handleGestureEnd);
    };
  }, []);
}
