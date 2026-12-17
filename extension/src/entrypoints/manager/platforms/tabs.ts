// What the side panel does with browser tabs: read the one in front, go back to a platform's
// tab, and open a new one. The chrome calls sit behind PanelTabs so the rest can be tested.
//
// ThreadStack has no "tabs" permission, so Chrome reports a tab's address only on hosts the
// extension may read. A platform on a host that is not allowed yet therefore looks closed, and
// choosing it opens a new tab until its host is allowed.
import { useCallback, useEffect, useState } from 'react';
import { newChatUrl, pickPlatformTab, type BrowserTab, type Platform } from './catalog.js';

export interface PanelTabs {
  /** The tab in front of the window the person is using. */
  active(): Promise<BrowserTab | null>;
  all(): Promise<BrowserTab[]>;
  focus(tab: BrowserTab): Promise<void>;
  /** Opens `url` in a new tab, next to `beside` when there is one. */
  open(url: string, beside: BrowserTab | null): Promise<void>;
  /** Calls back when the tab in front, or its address, may have changed. Returns the unsubscribe. */
  watch(onChange: () => void): () => void;
}

function asBrowserTab(tab: chrome.tabs.Tab | undefined): BrowserTab | null {
  if (!tab || typeof tab.id !== 'number') return null;
  return {
    id: tab.id,
    windowId: tab.windowId,
    url: tab.url ?? tab.pendingUrl ?? '',
    index: tab.index,
    lastAccessed: (tab as { lastAccessed?: number }).lastAccessed,
  };
}

/** The browser's tabs, or null where there is no extension API (a preview page, a test). */
export function chromePanelTabs(): PanelTabs | null {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query || !chrome.tabs.update || !chrome.tabs.create) return null;
  return {
    async active() {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return asBrowserTab(tab);
    },
    async all() {
      const tabs = await chrome.tabs.query({});
      return tabs.map(asBrowserTab).filter((tab): tab is BrowserTab => tab !== null);
    },
    async focus(tab) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows?.update?.(tab.windowId, { focused: true });
    },
    async open(url, beside) {
      await chrome.tabs.create(beside ? { url, windowId: beside.windowId, index: beside.index + 1 } : { url });
    },
    watch(onChange) {
      const onUpdated = (_id: number, info: { url?: string; status?: string }) => {
        if (info.url || info.status === 'complete') onChange();
      };
      chrome.tabs.onActivated?.addListener(onChange);
      chrome.tabs.onUpdated?.addListener(onUpdated);
      chrome.windows?.onFocusChanged?.addListener(onChange);
      return () => {
        chrome.tabs.onActivated?.removeListener(onChange);
        chrome.tabs.onUpdated?.removeListener(onUpdated);
        chrome.windows?.onFocusChanged?.removeListener(onChange);
      };
    },
  };
}

export type GoOutcome = 'focused' | 'opened' | 'failed';

/**
 * Go to a platform: its open tab when ThreadStack can see one (this window's first), else a new
 * tab on its start page. Never navigates a tab away from what it shows.
 */
export async function goToPlatform(tabs: PanelTabs | null, platforms: readonly Platform[], platform: Platform): Promise<GoOutcome> {
  if (!tabs) {
    // No extension API: an ordinary link is all there is.
    return typeof window !== 'undefined' && window.open(platform.url, '_blank', 'noopener') ? 'opened' : 'failed';
  }
  try {
    const front = await tabs.active();
    const open = pickPlatformTab(platforms, platform, await tabs.all(), front?.windowId ?? null);
    if (open) {
      await tabs.focus(open);
      return 'focused';
    }
    await tabs.open(platform.url, front);
    return 'opened';
  } catch {
    return 'failed';
  }
}

/**
 * Start a new conversation on a platform: always a new tab, beside the one in front, so the chat
 * the person has open is not lost. Never navigates an existing tab.
 */
export async function openNewChat(tabs: PanelTabs | null, platform: Platform): Promise<'opened' | 'failed'> {
  const url = newChatUrl(platform);
  if (!url) return 'failed';
  if (!tabs) return typeof window !== 'undefined' && window.open(url, '_blank', 'noopener') ? 'opened' : 'failed';
  try {
    await tabs.open(url, await tabs.active());
    return 'opened';
  } catch {
    return 'failed';
  }
}

/**
 * The tab in front, kept current, and a way to read it again (after host access changes, which
 * Chrome does not announce as a tab change). Null until known and where there is no extension API.
 */
export function useFrontTab(tabs: PanelTabs | null): [BrowserTab | null, () => void] {
  const [front, setFront] = useState<BrowserTab | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!tabs) return;
    let alive = true;
    const read = () => {
      void tabs.active().then(
        (tab) => alive && setFront((prev) => (prev?.id === tab?.id && prev?.url === tab?.url && prev?.index === tab?.index ? prev : tab)),
        () => alive && setFront(null)
      );
    };
    read();
    const stop = tabs.watch(read);
    return () => {
      alive = false;
      stop();
    };
  }, [tabs, again]);
  const refresh = useCallback(() => setAgain((n) => n + 1), []);
  return [front, refresh];
}
