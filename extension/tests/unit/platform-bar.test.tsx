// The side panel's platform bar, mounted with a fake set of browser tabs.
import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThreadStackDB } from '../../src/core/db.js';
import { DEFAULT_SETTINGS } from '../../src/core/schema.js';
import { captureTab } from '../../src/entrypoints/manager/captureTab.js';
import { buildPlatforms, pinnedPlatforms, providerPlatformId, type BrowserTab } from '../../src/entrypoints/manager/platforms/catalog.js';
import { PlatformBar, type PlatformBarProps } from '../../src/entrypoints/manager/platforms/PlatformBar.js';
import type { PanelTabs } from '../../src/entrypoints/manager/platforms/tabs.js';

vi.mock('../../src/entrypoints/manager/captureTab.js', () => ({ captureTab: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const platforms = buildPlatforms([]);
const byProvider = (provider: string) => {
  const found = platforms.find((platform) => platform.provider === provider);
  if (!found) throw new Error(`no platform for ${provider}`);
  return found;
};

function fakeTabs(open: BrowserTab[], frontId: number | null) {
  const calls = { focus: [] as BrowserTab[], open: [] as Array<{ url: string; beside: BrowserTab | null }> };
  const tabs: PanelTabs = {
    active: async () => open.find((tab) => tab.id === frontId) ?? null,
    all: async () => open,
    focus: async (tab) => void calls.focus.push(tab),
    open: async (url, beside) => void calls.open.push({ url, beside }),
    watch: () => () => undefined,
  };
  return { tabs, calls };
}

const tabOn = (provider: string, id: number): BrowserTab => ({ id, windowId: 1, url: byProvider(provider).url, index: id });

let host: HTMLDivElement;
let root: Root;
let db: ThreadStackDB;
let dbCounter = 0;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
}

async function mount(overrides: Partial<PlatformBarProps> = {}) {
  const props: PlatformBarProps = {
    db,
    settings: { ...DEFAULT_SETTINGS },
    patchSettings: vi.fn(async () => undefined),
    threadCounts: undefined,
    providerFilter: 'all',
    onProviderFilter: vi.fn(),
    onAddSite: vi.fn(),
    announce: vi.fn(),
    tabs: fakeTabs([], null).tabs,
    ...overrides,
  };
  await act(async () => root.render(<PlatformBar {...props} />));
  await settle();
  return props;
}

const q = <T extends Element>(selector: string) => host.querySelector<T>(selector);
const click = async (element: Element | null) => {
  if (!element) throw new Error('nothing to click');
  await act(async () => (element as HTMLElement).click());
  await settle();
};
const stripLabels = () => Array.from(host.querySelectorAll('.tk-platbar-strip button')).map((button) => button.getAttribute('aria-label'));
const buttonNamed = (text: string) => Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.trim() === text) ?? null;

function allowHosts(granted: boolean) {
  (globalThis as { chrome?: unknown }).chrome = { permissions: { contains: vi.fn(async () => granted) } };
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  db = new ThreadStackDB(`PlatformBar_${Date.now()}_${++dbCounter}`);
  allowHosts(true);
  vi.mocked(captureTab).mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  db.close();
  delete (globalThis as { chrome?: unknown }).chrome;
});

describe('the platform bar', () => {
  it('shows the four bots, then the chats, with no line while no platform is in front', async () => {
    await mount();
    expect(stripLabels().slice(0, 4)).toEqual(['Grok Bot', 'ChatGPT dots', 'Muse', 'Claude Duet']);
    expect(stripLabels()).toEqual(pinnedPlatforms(platforms, undefined).map((platform) => platform.label));
    expect(q('.tk-platbar-line')).toBeNull();
  });

  it('goes to the open tab of a platform, and opens one on its start page when there is none', async () => {
    const claude = tabOn('claude', 7);
    const { tabs, calls } = fakeTabs([claude], null);
    const props = await mount({ tabs });

    await click(q('button[aria-label="Claude"]'));
    expect(calls.focus).toEqual([claude]);
    expect(calls.open).toEqual([]);
    expect(props.announce).toHaveBeenLastCalledWith('Went to the Claude tab.');

    await click(q('button[aria-label="Muse"]'));
    expect(calls.open.map((call) => call.url)).toEqual([byProvider('muse').url]);
    expect(props.announce).toHaveBeenLastCalledWith('Opened Muse in a new tab.');
  });

  it('describes the platform in front, filters its threads and saves its tab', async () => {
    const grok = tabOn('grok_bot', 3);
    vi.mocked(captureTab).mockResolvedValue({ ok: true, text: 'Saved “Plan” (4 messages).' });
    const props = await mount({ tabs: fakeTabs([grok], 3).tabs, threadCounts: { grok_bot: 2 } });

    expect(q('.tk-platbar-name')?.textContent).toBe('Grok Bot');
    expect(q('.tk-platbar-line .tk-chip')?.textContent).toBe('Only when you ask');
    expect(q('button[aria-label="Grok Bot"]')?.getAttribute('aria-current')).toBe('true');

    await click(buttonNamed('2 threads'));
    expect(props.onProviderFilter).toHaveBeenCalledWith('grok_bot');

    await click(buttonNamed('Capture this tab'));
    expect(captureTab).toHaveBeenCalledWith(3);
    expect(q('.tk-platbar-result')?.textContent).toBe('Saved “Plan” (4 messages).');
  });

  it('starts a new chat in a new tab for ChatGPT, Claude and Gemini, and offers none for a bot', async () => {
    const claude = tabOn('claude', 7);
    const { tabs, calls } = fakeTabs([claude], 7);
    const props = await mount({ tabs });

    await click(buttonNamed('New chat'));
    expect(calls.open).toEqual([{ url: 'https://claude.ai/new', beside: claude }]);
    expect(calls.focus).toEqual([]);
    expect(props.announce).toHaveBeenLastCalledWith('Opened a new Claude chat.');

    act(() => root.unmount());
    root = createRoot(host);
    await mount({ tabs: fakeTabs([tabOn('gemini', 2)], 2).tabs });
    expect(buttonNamed('New chat')).not.toBeNull();

    act(() => root.unmount());
    root = createRoot(host);
    await mount({ tabs: fakeTabs([tabOn('grok_bot', 3)], 3).tabs });
    expect(q('.tk-platbar-name')?.textContent).toBe('Grok Bot');
    expect(buttonNamed('New chat')).toBeNull();
  });

  it('asks for access before it offers to save a tab on a host held only on request', async () => {
    // Muse is not among the hosts ThreadStack holds from install; Grok Bot is, so it never asks.
    allowHosts(false);
    const muse = tabOn('muse', 4);
    await mount({ tabs: fakeTabs([muse], 4).tabs });

    expect(q('.tk-platbar-line .tk-chip')?.textContent).toBe('No access to this site yet');
    expect(buttonNamed('Allow access to Muse')).not.toBeNull();
    expect(buttonNamed('Capture this tab')).toBeNull();
  });

  it('lists every platform in a menu, pins and unpins from it, and sends "add a site" to Settings', async () => {
    const props = await mount();
    expect(q('.tk-platmenu')).toBeNull();

    await click(q('button[aria-label="All platforms"]'));
    const menu = q('.tk-platmenu');
    expect(menu).not.toBeNull();
    expect(menu!.querySelectorAll('.tk-platmenu-row').length).toBe(platforms.length);

    await click(q(`button[aria-label="Keep ${byProvider('muse').label} on the bar"]`));
    const patch = vi.mocked(props.patchSettings).mock.calls[0][0];
    expect(patch.panelPins).toContain(providerPlatformId('grok_bot'));
    expect(patch.panelPins).not.toContain(providerPlatformId('muse'));
    expect(props.announce).toHaveBeenLastCalledWith('Muse is off the bar.');

    await click(Array.from(host.querySelectorAll('.tk-platmenu button')).find((button) => button.textContent?.includes('Add a site or bot')) ?? null);
    expect(props.onAddSite).toHaveBeenCalledTimes(1);
  });
});
