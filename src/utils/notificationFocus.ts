import { useEffect, useState } from 'react';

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
  'ring-2 ring-[#2563eb] bg-[#eff6ff]/95 shadow-[0_0_0_4px_rgba(37,99,235,0.15)] transition-all duration-300';

/**
 * Scrolls the first visible DOM node matching `[data-notif-focus-id="<id>"]` smoothly to center
 * (retrying briefly while tabs/lists mount) and automatically clears highlight after durationMs.
 */
export function useNotificationRowHighlight(
  highlightedKey: string | null,
  focusToken: number | undefined,
  onClear: () => void,
  durationMs = 6500
): void {
  useEffect(() => {
    if (!highlightedKey) return;

    const scrollToTarget = (): boolean => {
      const selector = `[data-notif-focus-id="${CSS.escape(highlightedKey)}"]`;
      const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
      const visible = nodes.find((el) => el.offsetParent !== null && el.getBoundingClientRect().height > 0);
      if (visible) {
        visible.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return true;
      }
      return false;
    };

    const timers: number[] = [];
    if (!scrollToTarget()) {
      timers.push(window.setTimeout(() => {
        if (!scrollToTarget()) {
          timers.push(window.setTimeout(() => {
            if (!scrollToTarget()) {
              timers.push(window.setTimeout(() => {
                scrollToTarget();
              }, 450));
            }
          }, 260));
        }
      }, 100));
    }

    const clearTimer = window.setTimeout(() => {
      onClear();
    }, durationMs);
    timers.push(clearTimer);

    return () => {
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [highlightedKey, focusToken, durationMs, onClear]);
}

export function useTimedHighlightState(): [
  string | null,
  (id: string | null) => void,
  number,
  (id: string) => void
] {
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [pulseToken, setPulseToken] = useState(0);

  const triggerHighlight = (id: string) => {
    setHighlightedId(id);
    setPulseToken((t) => t + 1);
  };

  return [highlightedId, setHighlightedId, pulseToken, triggerHighlight];
}
