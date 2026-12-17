import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { readStoredAccounts } from '../../src/core/accounts/service.js';
import { ThreadStackDB } from '../../src/core/db.js';
import { detectProviderFromUrl } from '../../src/core/providers.js';
import { normalizeSettings } from '../../src/core/schema.js';
import { primaryAccountId, realmById } from '../../src/core/workspace/realms.js';
import { KV_KEYS, type AccountRecord, type RealmAccounts, type SessionTab } from '../../src/core/workspace/types.js';
import {
  buildPlatforms,
  defaultPins,
  newChatUrl,
  pickPlatformTab,
  pinnedPlatforms,
  platformOfUrl,
  platformSections,
  togglePin,
  type BrowserTab,
} from '../../src/entrypoints/manager/platforms/catalog.js';
import { OPEN_REQUEST_MAX_AGE_MS, parseOpenRequest, planOpenRequest } from '../../src/entrypoints/manager/platforms/handoff.js';
import { goToPlatform, openNewChat, type PanelTabs } from '../../src/entrypoints/manager/platforms/tabs.js';

const SITE = { origin: 'https://bot.example.com', label: 'Example Bot', addedAt: '2026-12-01T00:00:00.000Z', enabled: true };
const OFF_SITE = { origin: 'https://off.example.com', label: 'Off', addedAt: '2026-12-01T00:00:00.000Z', enabled: false };
const platforms = buildPlatforms([SITE, OFF_SITE]);
const byProvider = (provider: string) => platforms.find((p) => p.provider === provider)!;

const tab = (id: number, url: string, extra: Partial<BrowserTab> = {}): BrowserTab => ({ id, windowId: 1, url, index: id, ...extra });

describe('platform catalog', () => {
  it('lists a provider only when its start page is recognisably its own', () => {
    for (const platform of platforms) {
      if (platform.provider) expect(detectProviderFromUrl(platform.url), platform.id).toBe(platform.provider);
      expect(platformOfUrl(platforms, platform.url)?.id, platform.id).toBe(platform.id);
    }
    expect(new Set(platforms.map((p) => p.id)).size).toBe(platforms.length);
  });

  it('puts bots first, then chats, coding agents and the sites that are switched on', () => {
    expect(platformSections(platforms).map((s) => s.label)).toEqual(['Bots', 'Chats', 'Coding agents', 'Your sites']);
    expect(platforms.slice(0, 4).map((p) => p.provider)).toEqual(['grok_bot', 'chatgpt_dots', 'muse', 'claude_duet']);
    expect(platforms.filter((p) => p.group === 'sites').map((p) => p.label)).toEqual(['Example Bot']);
  });

  it('tells products on one host apart, and knows nothing about a page it cannot read', () => {
    expect(platformOfUrl(platforms, 'https://chatgpt.com/dots/abc')?.provider).toBe('chatgpt_dots');
    expect(platformOfUrl(platforms, 'https://chatgpt.com/c/abc')?.provider).toBe('chatgpt');
    expect(platformOfUrl(platforms, 'https://x.com/i/chat/123')?.provider).toBe('grok_bot');
    expect(platformOfUrl(platforms, 'https://bot.example.com/chat/7')?.label).toBe('Example Bot');
    expect(platformOfUrl(platforms, 'https://off.example.com/')).toBeNull();
    expect(platformOfUrl(platforms, '')).toBeNull();
    expect(platformOfUrl(platforms, 'https://example.org/')).toBeNull();
  });

  it('starts the bar with four bots, the added sites and three chats', () => {
    expect(defaultPins(platforms)).toEqual([
      'provider:grok_bot',
      'provider:chatgpt_dots',
      'provider:muse',
      'provider:claude_duet',
      'site:https://bot.example.com',
      'provider:chatgpt',
      'provider:claude',
      'provider:gemini',
    ]);
    expect(pinnedPlatforms(platforms, undefined).map((p) => p.id)).toEqual(defaultPins(platforms));
  });

  it('pins to the end, unpins, and drops a pin whose platform is gone', () => {
    const unpinned = togglePin(platforms, undefined, 'provider:muse');
    expect(unpinned).not.toContain('provider:muse');
    expect(unpinned).toHaveLength(7);
    expect(togglePin(platforms, unpinned, 'provider:perplexity').at(-1)).toBe('provider:perplexity');
    expect(togglePin(platforms, unpinned, 'provider:nope')).toEqual(unpinned);
    expect(pinnedPlatforms(platforms, ['site:https://gone.example.com', 'provider:claude', 'provider:claude']).map((p) => p.id)).toEqual(['provider:claude']);
  });

  it('keeps a saved pin list that is a list of strings and drops anything else', () => {
    expect(normalizeSettings({ panelPins: ['provider:claude', 7, '', 'provider:claude'] as unknown as string[] }).panelPins).toEqual(['provider:claude']);
    expect(normalizeSettings({}).panelPins).toBeUndefined();
  });
});

describe('going to a platform', () => {
  it('prefers a tab in the panel window, then the most recently used', () => {
    const claude = byProvider('claude');
    const tabs = [
      tab(1, 'https://claude.ai/chat/a', { windowId: 2, lastAccessed: 900 }),
      tab(2, 'https://claude.ai/chat/b', { lastAccessed: 100 }),
      tab(3, 'https://claude.ai/chat/c', { lastAccessed: 300 }),
      tab(4, 'https://claude.ai/code/x', { lastAccessed: 999 }),
      tab(5, ''),
    ];
    expect(pickPlatformTab(platforms, claude, tabs, 1)?.id).toBe(3);
    expect(pickPlatformTab(platforms, claude, tabs, 9)?.id).toBe(1);
    expect(pickPlatformTab(platforms, byProvider('muse'), tabs, 1)).toBeNull();
  });

  it('goes back to the open tab, and opens one beside the tab in front when there is none', async () => {
    const calls: string[] = [];
    const front = tab(7, 'https://example.org/');
    const open = [front, tab(8, 'https://x.com/i/chat/1')];
    const api: PanelTabs = {
      active: async () => front,
      all: async () => open,
      focus: async (t) => void calls.push(`focus ${t.id}`),
      open: async (url, beside) => void calls.push(`open ${url} beside ${beside?.id}`),
      watch: () => () => undefined,
    };
    expect(await goToPlatform(api, platforms, byProvider('grok_bot'))).toBe('focused');
    expect(await goToPlatform(api, platforms, byProvider('claude_duet'))).toBe('opened');
    expect(calls).toEqual(['focus 8', 'open https://claude.ai/duet beside 7']);
    expect(await goToPlatform({ ...api, all: async () => Promise.reject(new Error('no tabs')) }, platforms, byProvider('claude'))).toBe('failed');
  });
});

describe('starting a new chat', () => {
  it('has an address for ChatGPT, Claude and Gemini that belongs to that same platform, and for no one else', () => {
    expect(newChatUrl(byProvider('chatgpt'))).toBe('https://chatgpt.com/');
    expect(newChatUrl(byProvider('claude'))).toBe('https://claude.ai/new');
    expect(newChatUrl(byProvider('gemini'))).toBe('https://gemini.google.com/app');
    for (const provider of ['chatgpt', 'claude', 'gemini']) {
      expect(detectProviderFromUrl(newChatUrl(byProvider(provider))!)).toBe(provider);
    }
    // The other products on those hosts have their own start pages, not a fresh chat.
    for (const provider of ['claude_code', 'codex', 'claude_duet', 'chatgpt_dots', 'grok_bot', 'muse', 'perplexity']) {
      expect(newChatUrl(byProvider(provider))).toBeNull();
    }
    expect(newChatUrl(platforms.find((p) => p.provider === null)!)).toBeNull();
  });

  it('opens a new tab beside the tab in front, and never navigates an open one', async () => {
    const calls: string[] = [];
    const front = tab(7, 'https://claude.ai/chat/abc');
    const api: PanelTabs = {
      active: async () => front,
      all: async () => [front],
      focus: async (t) => void calls.push(`focus ${t.id}`),
      open: async (url, beside) => void calls.push(`open ${url} beside ${beside?.id}`),
      watch: () => () => undefined,
    };
    expect(await openNewChat(api, byProvider('claude'))).toBe('opened');
    expect(calls).toEqual(['open https://claude.ai/new beside 7']);
    expect(await openNewChat(api, byProvider('muse'))).toBe('failed');
    expect(await openNewChat({ ...api, open: async () => Promise.reject(new Error('blocked')) }, byProvider('gemini'))).toBe('failed');
    expect(calls).toHaveLength(1);
  });
});

const account = (id: string, realm: string, extra: Partial<AccountRecord> = {}): AccountRecord => ({
  id,
  realm,
  label: id,
  color: 'teal' as AccountRecord['color'],
  mode: 'embedded',
  primary: id.startsWith('primary~'),
  identity: null,
  signedIn: 'yes',
  hasJar: false,
  order: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  lastActiveAt: null,
  ...extra,
});

describe('opening a platform as another account', () => {
  const anthropic = realmById('anthropic')!;
  const realms: RealmAccounts[] = [
    { realm: anthropic, accounts: [account('primary~anthropic', 'anthropic'), account('acct_work', 'anthropic', { order: 1 })], activeAccountId: 'primary~anthropic' },
  ];
  const sessionTab = (id: string, extra: Partial<SessionTab>): SessionTab => ({
    id,
    provider: 'claude_duet',
    realm: 'anthropic',
    accountId: 'acct_work',
    url: 'https://claude.ai/duet',
    title: 'Duet',
    threadKey: null,
    createdAt: 1,
    lastActiveAt: 1,
    ...extra,
  });
  const request = (url: string, accountId: string) => ({ url, accountId, at: 1_000 });

  it('reads a fresh, well-formed note and nothing else', () => {
    const note = request('https://claude.ai/duet', 'acct_work');
    expect(parseOpenRequest(note, 1_500)).toEqual(note);
    expect(parseOpenRequest(note, 1_000 + OPEN_REQUEST_MAX_AGE_MS + 1)).toBeNull();
    expect(parseOpenRequest({ ...note, at: 9_999 }, 1_500)).toBeNull();
    expect(parseOpenRequest({ url: 'https://claude.ai/duet', at: 1_000 }, 1_500)).toBeNull();
    expect(parseOpenRequest('https://claude.ai/duet', 1_500)).toBeNull();
  });

  it('opens the platform under the account, or brings its open tab forward', () => {
    expect(planOpenRequest(request('https://claude.ai/duet', 'acct_work'), [], realms)).toEqual({ kind: 'open', url: 'https://claude.ai/duet', accountId: 'acct_work' });
    const tabs = [sessionTab('tab_old', { lastActiveAt: 5 }), sessionTab('tab_new', { lastActiveAt: 9 }), sessionTab('tab_chat', { provider: 'claude', lastActiveAt: 20 })];
    expect(planOpenRequest(request('https://claude.ai/duet', 'acct_work'), tabs, realms)).toEqual({ kind: 'activate', tabId: 'tab_new' });
  });

  it('refuses an address it does not embed and an account of another sign-in', () => {
    expect(planOpenRequest(request('https://example.org/', 'acct_work'), [], realms)).toBeNull();
    expect(planOpenRequest(request('http://claude.ai/duet', 'acct_work'), [], realms)).toBeNull();
    expect(planOpenRequest(request('https://chatgpt.com/dots', 'acct_work'), [], realms)).toBeNull();
    expect(planOpenRequest(request('https://claude.ai/duet', 'acct_unknown'), [], realms)).toBeNull();
  });
});

describe('readStoredAccounts', () => {
  it('reports the stored accounts by sign-in and writes nothing', async () => {
    const db = new ThreadStackDB(`PlatformAccounts_${Date.now()}`);
    expect(await readStoredAccounts(db)).toEqual([]);
    expect(await db.accounts.count()).toBe(0);

    await db.accounts.bulkPut([
      account('acct_work', 'anthropic', { order: 1, hasJar: true }),
      account(primaryAccountId('anthropic'), 'anthropic'),
      account('acct_old', 'openai', { mode: 'isolated' as AccountRecord['mode'], order: 1 }),
      account('acct_lost', 'no-such-realm'),
    ]);
    await db.kv.put({ key: KV_KEYS.activeAccounts, value: { anthropic: 'acct_work', openai: 'acct_old' }, updatedAt: '2026-12-01T00:00:00.000Z' });

    const realms = await readStoredAccounts(db);
    expect(realms.map((r) => r.realm.id).sort()).toEqual(['anthropic', 'openai']);
    const claude = realms.find((r) => r.realm.id === 'anthropic')!;
    expect(claude.accounts.map((a) => a.id)).toEqual([primaryAccountId('anthropic'), 'acct_work']);
    expect(claude.activeAccountId).toBe('acct_work');
    const openai = realms.find((r) => r.realm.id === 'openai')!;
    expect(openai.accounts[0].mode).toBe('embedded');
    expect(openai.activeAccountId).toBe('acct_old');
    // The account that used to open in its own window is reported as a profile, not rewritten.
    expect((await db.accounts.get('acct_old'))?.mode).toBe('isolated');
    expect(await db.accounts.count()).toBe(4);
  });
});
