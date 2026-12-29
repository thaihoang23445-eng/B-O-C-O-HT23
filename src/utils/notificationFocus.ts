import { useCallback, useEffect, useRef, useState } from 'react';

export function normalizeFocusMatchText(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function matchesFocusQuery(
  haystackParts: Array<string | number | null | undefined>,
  query?: string
): boolean {
  const q = normalizeFocusMatchText(query);
  if (!q) return false;
  const combined = normalizeFocusMatchText(haystackParts.filter(Boolean).join(' '));
  return Boolean(combined && combined.includes(q));
}

export const FOCUS_ROW_HIGHLIGHT_CLASS =
  'ring-2 ring-[#2563eb] bg-[#eff6ff]/95 shadow-[0_0_0_4px_rgba(37,99,235,0.16)] transition-all duration-300';

/**
 * Scrolls the first visible DOM node matching `[data-notif-focus-id="<id>"]` smoothly to center
 * (retrying briefly while tabs/lists mount) and automatically clears highlight after durationMs (default 1s).
 * Uses a stable ref for `onClear` so unrelated component re-renders never reset the clear timer.
 */
export function useNotificationRowHighlight(
  highlightedKey: string | null,
  focusToken: number | undefined,
  onClear: () => void,
  durationMs = 1000
): void {
  const onClearRef = useRef(onClear);
  onClearRef.current = onClear;

  useEffect(() => {
    if (!highlightedKey) return;

    const timers: number[] = [];
    let clearScheduled = false;

    const scheduleClear = (delayMs: number) => {
      if (clearScheduled) return;
      clearScheduled = true;
      timers.push(
        window.setTimeout(() => {
          onClearRef.current();
        }, delayMs)
      );
    };

    const scrollToTarget = (): boolean => {
      const selector = `[data-notif-focus-id="${CSS.escape(highlightedKey)}"]`;
      const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
      const visible = nodes.find(
        (el) => el.offsetParent !== null && el.getBoundingClientRect().height > 0
      );
      if (visible) {
        visible.scrollIntoView({ behavior: 'smooth', block: 'center' });
        scheduleClear(durationMs);
        return true;
      }
      return false;
    };

    if (!scrollToTarget()) {
      timers.push(
        window.setTimeout(() => {
          if (!scrollToTarget()) {
            timers.push(
              window.setTimeout(() => {
                if (!scrollToTarget()) {
                  scheduleClear(durationMs);
                }
              }, 200)
            );
          }
        }, 80)
      );
    }

    // Hard safety cap so highlight is guaranteed to release even if DOM element never becomes visible
    timers.push(
      window.setTimeout(() => {
        onClearRef.current();
      }, durationMs + 400)
    );

    return () => {
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [highlightedKey, focusToken, durationMs]);
}

export function useTimedHighlightState(): [
  string | null,
  (id: string | null) => void,
  number,
  (id: string) => void
] {
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [pulseToken, setPulseToken] = useState(0);

  const triggerHighlight = useCallback((id: string) => {
    setHighlightedId(id);
    setPulseToken((t) => t + 1);
  }, []);

  return [highlightedId, setHighlightedId, pulseToken, triggerHighlight];
}
