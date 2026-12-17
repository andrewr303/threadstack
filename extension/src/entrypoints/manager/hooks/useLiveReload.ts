import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';

/** Quiet period that folds a burst of capture and analysis messages into one reload. */
const RELOAD_DELAY_MS = 700;

/**
 * Re-read the library when the service worker says it changed (a capture, background analysis)
 * and when the window regains focus. Reloads are debounced and keep the selected thread.
 */
export function useLiveReload({
  reloadAll,
  selectedKeyRef,
  authorizedRef,
}: {
  reloadAll: (preserveSelectionKey?: string | null) => Promise<void> | void;
  selectedKeyRef: MutableRefObject<string | null>;
  authorizedRef: MutableRefObject<boolean>;
}): void {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleReload = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void reloadAll(selectedKeyRef.current), RELOAD_DELAY_MS);
  }, [reloadAll, selectedKeyRef]);

  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
    const listener = (message: { type?: string }) => {
      if (message?.type === 'LIBRARY_CHANGED' && authorizedRef.current) scheduleReload();
    };
    chrome.runtime.onMessage.addListener(listener);
    const onFocus = () => authorizedRef.current && scheduleReload();
    window.addEventListener('focus', onFocus);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
      window.removeEventListener('focus', onFocus);
    };
  }, [scheduleReload, authorizedRef]);
}
