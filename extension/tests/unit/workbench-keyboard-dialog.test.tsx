import React, { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useWorkbenchKeyboard } from '../../src/entrypoints/manager/hooks/useWorkbenchKeyboard.js';
import type { SearchHit } from '../../src/core/search.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

function Harness({ onSelect, onClear, onSearch, registered = [] }: {
  onSelect: (key: string) => void;
  onClear: () => void;
  onSearch: () => void;
  registered?: HTMLDialogElement[];
}) {
  useWorkbenchKeyboard({
    surface: 'page', handshakeToken: 'test', dialogRefs: registered.map(dialog => ({ current: dialog })),
    lastInnerModalCloseAtRef: useRef(0), listHits: [{ conversation: { threadKey: 'thread-a' } }] as SearchHit[],
    selectedThreadKey: undefined, checkedCount: 1, searchInputRef: useRef(null), selectAllRef: useRef(null), rowRefs: useRef(new Map()),
    onFocusSearch: onSearch, onSelectThread: onSelect, onClearChecked: onClear, onCloseOverlay: vi.fn(),
  });
  return null;
}

function nativeDialog() {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('open', '');
  dialog.innerHTML = '<button type="button">Close</button>';
  dialog.close = vi.fn(() => { dialog.removeAttribute('open'); dialog.dispatchEvent(new Event('close')); });
  host.append(dialog);
  dialog.querySelector('button')!.focus();
  return dialog;
}

it('holds row/search shortcuts behind an independently owned native dialog and spends Escape on that dialog', async () => {
  const onSelect = vi.fn(); const onClear = vi.fn(); const onSearch = vi.fn();
  await act(async () => root.render(<Harness onSelect={onSelect} onClear={onClear} onSearch={onSearch} />));
  const dialog = nativeDialog();
  for (const key of ['j', 'k', '/']) dialog.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  expect(onSelect).not.toHaveBeenCalled();
  expect(onSearch).not.toHaveBeenCalled();
  dialog.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(dialog.close).toHaveBeenCalledOnce();
  expect(onClear).not.toHaveBeenCalled();
  expect(dialog.open).toBe(false);
});

it('retains the registered innermost-first order and closes only one dialog for each Escape', async () => {
  const inner = nativeDialog(); const outer = nativeDialog();
  await act(async () => root.render(<Harness onSelect={vi.fn()} onClear={vi.fn()} onSearch={vi.fn()} registered={[inner, outer]} />));
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(inner.close).toHaveBeenCalledOnce();
  expect(outer.close).not.toHaveBeenCalled();
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(outer.close).toHaveBeenCalledOnce();
});

const pageRows: HTMLButtonElement[] = [];
afterEach(() => { for (const row of pageRows.splice(0)) row.remove(); });

function ListHarness({ selected, onSelect, onPage }: { selected: string; onSelect: (key: string) => void; onPage: string[] }) {
  const rows = useRef(new Map<string, HTMLButtonElement>());
  for (const key of onPage) {
    if (rows.current.has(key)) continue;
    const button = document.createElement('button');
    // Outside the React root, which empties its container when it first renders.
    document.body.append(button);
    pageRows.push(button);
    rows.current.set(key, button);
  }
  useWorkbenchKeyboard({
    surface: 'sidepanel', handshakeToken: 'test', dialogRefs: [], lastInnerModalCloseAtRef: useRef(0),
    listHits: ['a', 'b', 'c', 'd', 'e'].map((threadKey) => ({ conversation: { threadKey } })) as SearchHit[],
    selectedThreadKey: selected, checkedCount: 0, searchInputRef: useRef(null), selectAllRef: useRef(null), rowRefs: rows,
    onFocusSearch: vi.fn(), onSelectThread: onSelect, onClearChecked: vi.fn(), onCloseOverlay: vi.fn(),
  });
  return null;
}
const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

it('moves to the first row on the page when the open thread is below the rows a long list has rendered', async () => {
  const onSelect = vi.fn();
  await act(async () => root.render(<ListHarness selected="e" onSelect={onSelect} onPage={['a', 'b']} />));
  press('j');
  expect(onSelect).toHaveBeenLastCalledWith('a');
  press('k');
  expect(onSelect).toHaveBeenLastCalledWith('b');
});

it('stays on the last row when that row is on the page', async () => {
  const onSelect = vi.fn();
  await act(async () => root.render(<ListHarness selected="e" onSelect={onSelect} onPage={['a', 'b', 'c', 'd', 'e']} />));
  press('j');
  expect(onSelect).toHaveBeenLastCalledWith('e');
});
