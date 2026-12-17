import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type ConversationRecord } from '../../src/core/schema.js';
import { MemorySearchIndex, type SearchHit } from '../../src/core/search.js';
import { ListPane, type ListPaneProps } from '../../src/entrypoints/manager/threads/ListPane.js';
import {
  ROW_WINDOW_LOOKAHEAD,
  ROW_WINDOW_STEP,
  rowWindowSize,
} from '../../src/entrypoints/manager/threads/rowWindow.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('rowWindowSize', () => {
  it('renders what was asked for, and never more rows than there are', () => {
    expect(rowWindowSize(5000, ROW_WINDOW_STEP, -1)).toBe(ROW_WINDOW_STEP);
    expect(rowWindowSize(12, ROW_WINDOW_STEP, -1)).toBe(12);
    expect(rowWindowSize(0, ROW_WINDOW_STEP, -1)).toBe(0);
  });

  it('keeps rows after the open thread while that thread is one of the requested rows', () => {
    const last = ROW_WINDOW_STEP - 1;
    expect(rowWindowSize(5000, ROW_WINDOW_STEP, last)).toBe(last + 1 + ROW_WINDOW_LOOKAHEAD);
    expect(rowWindowSize(5000, ROW_WINDOW_STEP, 3)).toBe(ROW_WINDOW_STEP);
    expect(rowWindowSize(ROW_WINDOW_STEP + 5, ROW_WINDOW_STEP, last)).toBe(ROW_WINDOW_STEP + 5);
  });

  it('does not pull the rows above a far-down open thread into the document', () => {
    expect(rowWindowSize(5000, ROW_WINDOW_STEP, 4976)).toBe(ROW_WINDOW_STEP);
    expect(rowWindowSize(5000, ROW_WINDOW_STEP, ROW_WINDOW_STEP)).toBe(ROW_WINDOW_STEP);
  });
});

function hitAt(index: number): SearchHit {
  const conversation = {
    threadKey: `chatgpt:${index}`, provider: 'chatgpt', title: `Thread ${index}`, project: 'Research',
    workflowState: 'active', coverage: 'full', branchId: 'main', messageCount: 2,
    updatedAt: '2026-11-14T12:00:00Z', lastCapturedAt: '2026-11-14T12:00:00Z',
  } as ConversationRecord;
  return { conversation, score: 1, lexicalScore: 1, vectorScore: 0, rerankScore: null,
    supportingExcerpt: '', matchReasons: [], matchedMessageOrdinal: null };
}

/** jsdom has no IntersectionObserver; this one reports "near the end" only when a test says so. */
class ManualObserver {
  static instances: ManualObserver[] = [];
  constructor(private readonly callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
    ManualObserver.instances.push(this);
  }
  observe(): void {}
  disconnect(): void {
    ManualObserver.instances = ManualObserver.instances.filter((o) => o !== this);
  }
  static reachEnd(): void {
    for (const o of [...ManualObserver.instances]) o.callback([{ isIntersecting: true }]);
  }
}

describe('the thread list renders a window of a long list', () => {
  let container: HTMLDivElement;
  let root: Root;
  const hits = Array.from({ length: 200 }, (_, i) => hitAt(i));

  function props(overrides: Partial<ListPaneProps> = {}): ListPaneProps {
    return {
      settings: DEFAULT_SETTINGS, conversations: hits.map((h) => h.conversation), insightsByThread: new Map(),
      summariesByThread: new Map(), messagesByThread: new Map(), vectorsByThread: new Map(), searchIndex: new MemorySearchIndex(),
      collectionByName: new Map(), projectNames: ['Research'], providerOptions: ['chatgpt'], listHits: hits,
      kanbanColumns: [], cardGroups: [], viewKeys: hits.map((h) => h.conversation.threadKey), queueItemsMap: null,
      selectedThreadKey: null, activeTabConversation: null, listMode: 'search', searchQuery: '', rerankNote: null,
      providerFilter: 'all', kindFilter: 'all', stateFilter: 'all', coverageFilter: 'all', sortMode: 'recent', checkedKeys: new Set(),
      isCompact: true, stillPaired: false, searchInputRef: { current: null }, selectAllRef: { current: null }, bulkDeleteDialogRef: { current: null },
      onListModeChange: vi.fn(), onSearchChange: vi.fn(), onSearchSubmit: vi.fn(), onProviderFilterChange: vi.fn(),
      onKindFilterChange: vi.fn(), onStateFilterChange: vi.fn(), onCoverageFilterChange: vi.fn(), onSortModeChange: vi.fn(),
      onPatchSettings: vi.fn(async () => {}), onSelectThread: vi.fn(), onToggleChecked: vi.fn(), onSelectionChange: vi.fn(),
      onBulkChanged: vi.fn(async () => {}), onBulkDialogClosed: vi.fn(), onAnnounce: vi.fn(), onSendToStill: vi.fn(),
      onOpenSettings: vi.fn(), onOpenImport: vi.fn(), canEdit: () => true, registerRow: vi.fn(),
      ...overrides,
    };
  }
  const rows = () => container.querySelectorAll('.tk-row-list > .tk-row-item').length;
  const render = (overrides: Partial<ListPaneProps> = {}) => act(async () => root.render(<ListPane {...props(overrides)} />));

  beforeEach(() => {
    ManualObserver.instances = [];
    vi.stubGlobal('IntersectionObserver', ManualObserver);
    container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount()); container.remove(); vi.unstubAllGlobals();
  });

  it('starts with one batch and says how many rows are still to come', async () => {
    await render();
    expect(rows()).toBe(ROW_WINDOW_STEP);
    const more = container.querySelector('.tk-row-more')!;
    expect(more.textContent).toContain(`Show ${ROW_WINDOW_STEP} more`);
    expect(more.textContent).toContain(`${200 - ROW_WINDOW_STEP} not shown yet`);
  });

  it('adds a batch when the end of the list comes near, and from the button', async () => {
    await render();
    await act(async () => ManualObserver.reachEnd());
    expect(rows()).toBe(ROW_WINDOW_STEP * 2);
    await act(async () => container.querySelector<HTMLButtonElement>('.tk-row-more button')!.click());
    expect(rows()).toBe(ROW_WINDOW_STEP * 3);
    await act(async () => ManualObserver.reachEnd());
    expect(rows()).toBe(200);
    expect(container.querySelector('.tk-row-more')).toBeNull();
  });

  it('keeps rows after the open thread once it is among the rendered rows', async () => {
    const lastShown = hits[ROW_WINDOW_STEP - 1].conversation.threadKey;
    await render({ selectedThreadKey: lastShown });
    expect(rows()).toBe(ROW_WINDOW_STEP + ROW_WINDOW_LOOKAHEAD);
    // Moving the selection back up does not take those rows away again.
    await render({ selectedThreadKey: hits[0].conversation.threadKey });
    expect(rows()).toBe(ROW_WINDOW_STEP + ROW_WINDOW_LOOKAHEAD);
  });

  it('does not render the whole list for an open thread far below the first batch', async () => {
    await render({ selectedThreadKey: hits[180].conversation.threadKey });
    expect(rows()).toBe(ROW_WINDOW_STEP);
  });

  it('starts again from one batch when the query changes', async () => {
    await render();
    await act(async () => ManualObserver.reachEnd());
    expect(rows()).toBe(ROW_WINDOW_STEP * 2);
    await render({ searchQuery: 'thread' });
    expect(rows()).toBe(ROW_WINDOW_STEP);
  });

  it('renders every row where the end of the list cannot be observed', async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('IntersectionObserver', undefined);
    await render();
    expect(rows()).toBe(200);
    expect(container.querySelector('.tk-row-more')).toBeNull();
  });
});
