import 'fake-indexeddb/auto';
import React, { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useActiveTabThread } from '../../src/entrypoints/manager/hooks/useActiveTabThread.js';
import { useStartPageLanding } from '../../src/entrypoints/manager/hooks/useStartPageLanding.js';
import { useLiveReload } from '../../src/entrypoints/manager/hooks/useLiveReload.js';
import { useOverlayHandshake, type OverlayHandshake } from '../../src/entrypoints/manager/hooks/useOverlayHandshake.js';
import { resetDockClient } from '../../src/entrypoints/manager/dock.js';
import { sharedDb } from '../../src/entrypoints/manager/shared.js';
import type { ConversationRecord, SettingsRecord } from '../../src/core/schema.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type MessageListener = (message: { type?: string }) => void;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetDockClient();
  window.history.replaceState(null, '', '/');
});

describe('useOverlayHandshake', () => {
  type Options = Parameters<typeof useOverlayHandshake>[0];

  function mount(options: Options, onAuthorized = vi.fn()) {
    const probe: { current: OverlayHandshake | null } = { current: null };
    function Harness() {
      const handshake = useOverlayHandshake(options);
      probe.current = handshake;
      useEffect(() => handshake.redeem(onAuthorized), []);
      return null;
    }
    act(() => root.render(<Harness />));
    return { probe, onAuthorized };
  }

  const overlay: Options = { surface: 'overlay', isFramed: true, isUnauthenticatedFrame: false, handshakeToken: 'a-token-of-sixteen+' };

  it('lets the page and the side panel read the library at once, without a token', () => {
    const sendMessage = vi.fn();
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const { probe, onAuthorized } = mount({ surface: 'sidepanel', isFramed: false, isUnauthenticatedFrame: false, handshakeToken: '' });
    expect(probe.current?.state).toBe('authorized');
    expect(probe.current?.authorizedRef.current).toBe(true);
    expect(onAuthorized).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('keeps the overlay pending until the service worker accepts the token, then removes it from the address', () => {
    window.history.replaceState(null, '', '/manager.html?surface=overlay&token=a-token-of-sixteen%2B&view=browse');
    let reply: (response: { ok?: boolean; error?: string }) => void = () => undefined;
    const sendMessage = vi.fn((_message: unknown, callback: typeof reply) => {
      reply = callback;
    });
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const { probe, onAuthorized } = mount(overlay);

    expect(sendMessage).toHaveBeenCalledWith({ type: 'REDEEM_OVERLAY_HANDSHAKE', handshakeToken: 'a-token-of-sixteen+' }, expect.any(Function));
    expect(probe.current?.state).toBe('pending');
    expect(probe.current?.authorizedRef.current).toBe(false);
    expect(onAuthorized).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?surface=overlay&view=browse');

    act(() => reply({ ok: true }));
    expect(probe.current?.state).toBe('authorized');
    expect(probe.current?.authorizedRef.current).toBe(true);
    expect(onAuthorized).toHaveBeenCalledTimes(1);
  });

  it('rejects an overlay whose token the service worker refuses, and never reads the library', () => {
    vi.stubGlobal('chrome', {
      runtime: { sendMessage: (_message: unknown, callback: (response: { ok: boolean; error: string }) => void) => callback({ ok: false, error: 'Token already used' }) },
    });
    const { probe, onAuthorized } = mount(overlay);
    expect(probe.current?.state).toBe('rejected');
    expect(probe.current?.error).toBe('Token already used');
    expect(probe.current?.authorizedRef.current).toBe(false);
    expect(onAuthorized).not.toHaveBeenCalled();
  });

  it('rejects an overlay with a missing or short token without asking the service worker', () => {
    const sendMessage = vi.fn();
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const { probe, onAuthorized } = mount({ ...overlay, handshakeToken: 'too-short' });
    expect(probe.current?.state).toBe('rejected');
    expect(probe.current?.error).toBe('Missing or invalid overlay handshakeToken');
    expect(sendMessage).not.toHaveBeenCalled();
    expect(onAuthorized).not.toHaveBeenCalled();
  });

  it('refuses the manager framed by a page that did not ask for the overlay', () => {
    const sendMessage = vi.fn();
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
    const { probe, onAuthorized } = mount({ surface: 'overlay', isFramed: true, isUnauthenticatedFrame: true, handshakeToken: '' });
    expect(probe.current?.state).toBe('rejected');
    expect(probe.current?.error).toBe('Framing manager.html without surface=overlay is forbidden');
    expect(probe.current?.authorizedRef.current).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(onAuthorized).not.toHaveBeenCalled();
  });
});

describe('useLiveReload', () => {
  function mount(authorized: boolean) {
    const listeners: MessageListener[] = [];
    const removeListener = vi.fn();
    vi.stubGlobal('chrome', { runtime: { onMessage: { addListener: (l: MessageListener) => listeners.push(l), removeListener } } });
    const reloadAll = vi.fn();
    const selectedKeyRef = { current: 'claude:abc' as string | null };
    const authorizedRef = { current: authorized };
    function Harness() {
      useLiveReload({ reloadAll, selectedKeyRef, authorizedRef });
      return null;
    }
    act(() => root.render(<Harness />));
    return { listeners, removeListener, reloadAll, selectedKeyRef, authorizedRef };
  }

  it('folds a burst of library changes into one reload that keeps the open thread', () => {
    vi.useFakeTimers();
    const { listeners, reloadAll, selectedKeyRef } = mount(true);
    listeners[0]({ type: 'LIBRARY_CHANGED' });
    vi.advanceTimersByTime(300);
    listeners[0]({ type: 'LIBRARY_CHANGED' });
    vi.advanceTimersByTime(300);
    listeners[0]({ type: 'LIBRARY_CHANGED' });
    vi.advanceTimersByTime(699);
    expect(reloadAll).not.toHaveBeenCalled();
    selectedKeyRef.current = 'gemini:xyz';
    vi.advanceTimersByTime(1);
    expect(reloadAll).toHaveBeenCalledTimes(1);
    expect(reloadAll).toHaveBeenCalledWith('gemini:xyz');
  });

  it('reloads when the window regains focus, and ignores other messages', () => {
    vi.useFakeTimers();
    const { listeners, reloadAll } = mount(true);
    listeners[0]({ type: 'SOMETHING_ELSE' });
    vi.advanceTimersByTime(1000);
    expect(reloadAll).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('focus'));
    vi.advanceTimersByTime(700);
    expect(reloadAll).toHaveBeenCalledTimes(1);
  });

  it('stays quiet until the overlay is authorized', () => {
    vi.useFakeTimers();
    const { listeners, reloadAll, authorizedRef } = mount(false);
    listeners[0]({ type: 'LIBRARY_CHANGED' });
    window.dispatchEvent(new Event('focus'));
    vi.advanceTimersByTime(2000);
    expect(reloadAll).not.toHaveBeenCalled();
    authorizedRef.current = true;
    listeners[0]({ type: 'LIBRARY_CHANGED' });
    vi.advanceTimersByTime(700);
    expect(reloadAll).toHaveBeenCalledTimes(1);
  });

  it('removes its listeners when the page goes away', () => {
    const { removeListener } = mount(true);
    act(() => root.render(<div />));
    expect(removeListener).toHaveBeenCalledTimes(1);
  });
});

describe('useActiveTabThread', () => {
  const thread = (provider: string, sourceConversationId: string, branchId = 'main') =>
    ({ threadKey: `${provider}:${sourceConversationId}:${branchId}`, provider, sourceConversationId, branchId }) as ConversationRecord;

  function mount(options: { enabled?: boolean; count?: number; url: string | undefined }) {
    const query = vi.fn(async () => [{ url: options.url }]);
    const tabs = { query, onActivated: { addListener: vi.fn(), removeListener: vi.fn() }, onUpdated: { addListener: vi.fn(), removeListener: vi.fn() } };
    vi.stubGlobal('chrome', { tabs });
    const seen: Array<string | null> = [];
    function Harness({ count }: { count: number }) {
      seen.push(useActiveTabThread(options.enabled ?? true, count));
      return null;
    }
    const render = async (count: number) => {
      await act(async () => root.render(<Harness count={count} />));
    };
    return { tabs, seen, render };
  }

  beforeEach(async () => {
    await Promise.all(sharedDb.tables.map((t) => t.clear()));
    await sharedDb.conversations.bulkPut([thread('claude', 'abc'), thread('claude', 'abc', 'edit-1'), thread('chatgpt', 'abc')]);
  });

  it('follows the open conversation to the main branch of that provider, not a sibling or another provider', async () => {
    const { seen, render } = mount({ url: 'https://claude.ai/chat/abc' });
    await render(0);
    expect(seen.at(-1)).toBe('claude:abc:main');
  });

  it('reads null for a page that is not a captured conversation', async () => {
    const unknown = mount({ url: 'https://claude.ai/chat/not-captured' });
    await unknown.render(0);
    expect(unknown.seen.at(-1)).toBeNull();
    act(() => root.render(<div />));
    const unrelated = mount({ url: 'https://example.com/' });
    await unrelated.render(0);
    expect(unrelated.seen.at(-1)).toBeNull();
  });

  it('asks again when the tab changes or finishes loading, and when the library grows', async () => {
    const { tabs, render } = mount({ url: 'https://claude.ai/chat/abc' });
    await render(0);
    expect(tabs.query).toHaveBeenCalledTimes(1);
    const onUpdated = tabs.onUpdated.addListener.mock.calls[0][0] as (id: number, info: { url?: string; status?: string }) => void;
    await act(async () => onUpdated(1, { status: 'loading' }));
    expect(tabs.query).toHaveBeenCalledTimes(1);
    await act(async () => onUpdated(1, { status: 'complete' }));
    expect(tabs.query).toHaveBeenCalledTimes(2);
    await act(async () => (tabs.onActivated.addListener.mock.calls[0][0] as () => void)());
    expect(tabs.query).toHaveBeenCalledTimes(3);
    await render(1);
    expect(tabs.query).toHaveBeenCalledTimes(4);
  });

  it('does nothing in the overlay, which has no active tab of its own', async () => {
    const { tabs, seen, render } = mount({ enabled: false, url: 'https://claude.ai/chat/abc' });
    await render(0);
    expect(tabs.query).not.toHaveBeenCalled();
    expect(seen.at(-1)).toBeNull();
  });
});

describe('useStartPageLanding', () => {
  const settings = { startPage: 'https://claude.ai/code' } as SettingsRecord;

  function mount(initial: { settings?: SettingsRecord | null; url?: string; ok?: boolean }) {
    const openStartPage = vi.fn(() => ({ ok: initial.ok ?? true }));
    const persistSettingPatch = vi.fn(async () => undefined);
    const urlParams = new URLSearchParams(initial.url ?? '');
    function Harness({ ready }: { ready: boolean }) {
      useStartPageLanding({
        enabled: true,
        settings: initial.settings === undefined ? settings : initial.settings,
        workspaceReady: ready,
        embedding: true,
        openStartPage,
        urlParams,
        persistSettingPatch,
      });
      return null;
    }
    const render = (ready = true) => act(() => root.render(<Harness ready={ready} />));
    return { openStartPage, persistSettingPatch, render };
  }

  beforeEach(() => window.sessionStorage.clear());

  it('opens the start page once per browser tab and moves to Browse', () => {
    const first = mount({});
    first.render();
    expect(first.openStartPage).toHaveBeenCalledWith('https://claude.ai/code');
    expect(first.persistSettingPatch).toHaveBeenCalledWith({ activeView: 'browse' });
    act(() => root.unmount());
    root = createRoot(container);
    const reload = mount({});
    reload.render();
    expect(reload.openStartPage).not.toHaveBeenCalled();
  });

  it('waits for the workspace, then lands', () => {
    const { openStartPage, render } = mount({});
    render(false);
    expect(openStartPage).not.toHaveBeenCalled();
    render(true);
    expect(openStartPage).toHaveBeenCalledTimes(1);
  });

  it('follows a link that names a thread, a view or a search, and does not land later', () => {
    const { openStartPage, render } = mount({ url: 'view=threads' });
    render();
    expect(openStartPage).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('threadkeeper.landed')).toBe('1');
  });

  it('stays put when the person chose "where I left off", or the start page would not open', () => {
    const none = mount({ settings: { startPage: '' } as SettingsRecord });
    none.render();
    expect(none.openStartPage).not.toHaveBeenCalled();
    act(() => root.unmount());
    root = createRoot(container);
    window.sessionStorage.clear();
    const refused = mount({ ok: false });
    refused.render();
    expect(refused.openStartPage).toHaveBeenCalledTimes(1);
    expect(refused.persistSettingPatch).not.toHaveBeenCalled();
  });
});
