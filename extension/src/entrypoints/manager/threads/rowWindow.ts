// How much of a long thread list is in the document.
//
// The list used to put every row of the library in the page. In the side panel that is about 24
// elements a row: 1,600 threads were 39,000 elements and 5,000 threads were 120,000, and both the
// first paint and every keystroke in the search field paid for all of them
// (doc/plans/2026-12-16-side-panel-platform-switcher.md has the measurements).
//
// The list now starts with one batch of rows and grows as its end comes near. Rows are added and
// never recycled: the document keeps the list's order, a row that was shown stays focusable and
// findable, and nothing needs to know a row's height.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/** Rows in the first batch, and rows added each time the end of the list comes near. */
export const ROW_WINDOW_STEP = 60;
/** Rows kept after the open thread, so moving down from it always has a row to land on. */
export const ROW_WINDOW_LOOKAHEAD = 20;
/** How far below the visible part of the list the next batch is fetched, in CSS pixels. */
const PRELOAD_MARGIN_PX = 800;

/**
 * How many of `total` rows to render. While the open thread (`anchorIndex`, or -1 for none) is
 * one of the requested rows, a few rows after it are included too. An open thread further down
 * (the one remembered from the last visit, or one opened from the detail pane) does not pull the
 * rows before it into the document: that would undo the window on every load.
 */
export function rowWindowSize(total: number, requested: number, anchorIndex: number): number {
  const anchored = anchorIndex >= 0 && anchorIndex < requested;
  const wanted = anchored ? Math.max(requested, anchorIndex + 1 + ROW_WINDOW_LOOKAHEAD) : requested;
  return Math.max(0, Math.min(total, wanted));
}

/** The nearest ancestor that scrolls vertically, which is what the end of the list is measured against. */
function scrollParentOf(element: Element): Element | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflowY = getComputedStyle(node).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
  }
  return null;
}

export interface RowWindow {
  /** Rows to render, counted from the start of the list. */
  shown: number;
  /** Goes on the element that follows the last rendered row; unused once every row is shown. */
  endRef: RefObject<HTMLLIElement>;
  /** Adds one batch. The end element calls this itself; a button can call it too. */
  showMore: () => void;
}

/**
 * The rendered part of a list of `total` rows. `listKey` names the list: when it changes (another
 * query, filter or sort) the window starts again from one batch.
 *
 * Without IntersectionObserver (jsdom, very old browsers) every row is rendered, as before.
 */
export function useRowWindow(total: number, anchorIndex: number, listKey: string): RowWindow {
  const canObserve = typeof IntersectionObserver !== 'undefined';
  const [request, setRequest] = useState({ listKey, rows: ROW_WINDOW_STEP });
  const requested = request.listKey === listKey ? request.rows : ROW_WINDOW_STEP;
  const shown = canObserve ? rowWindowSize(total, requested, anchorIndex) : total;
  // Rows added for the open thread stay: moving on from it must not take them away again.
  useEffect(() => {
    if (canObserve && shown > requested) setRequest({ listKey, rows: shown });
  }, [canObserve, shown, requested, listKey]);

  const showMore = useCallback(() => {
    setRequest({ listKey, rows: shown + ROW_WINDOW_STEP });
  }, [listKey, shown]);

  const endRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const end = endRef.current;
    if (!canObserve || !end || shown >= total) return;
    // Observing again after each batch reports the end's position afresh, so a batch that still
    // leaves the end near the visible part is followed by another.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) showMore();
      },
      { root: scrollParentOf(end), rootMargin: `${PRELOAD_MARGIN_PX}px 0px` }
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [canObserve, shown, total, showMore]);

  return { shown, endRef, showMore };
}
