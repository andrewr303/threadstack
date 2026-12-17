// The platforms the side panel can switch between: every bot, chat and coding agent ThreadStack
// knows a start page for, plus the sites the person added. Pure data and helpers, no chrome API.
//
// A provider is listed only when ThreadStack can tell its start page apart from every other
// provider's (detectProviderFromUrl(url) is that provider). That is what lets the panel find the
// platform's open tab again and highlight the platform the active tab is on. The rule is checked
// for the whole catalog in tests/unit/platform-catalog.test.ts.
import type { CustomSite } from '../../../core/custom-sites.js';
import { CAPTURE_PROVIDER_IDS, PROVIDERS, detectProviderFromUrl, type ProviderId } from '../../../core/providers.js';
import { LAUNCH_PROVIDERS, launchGroupOf } from '../workspace/launch.js';

export type PlatformGroup = 'bots' | 'chats' | 'coding' | 'sites';

/** Bots first: they are what the panel is used for most. */
export const PLATFORM_GROUP_ORDER: readonly PlatformGroup[] = ['bots', 'chats', 'coding', 'sites'];

export const PLATFORM_GROUP_LABELS: Record<PlatformGroup, string> = {
  bots: 'Bots',
  chats: 'Chats',
  coding: 'Coding agents',
  sites: 'Your sites',
};

export interface Platform {
  /** `provider:<id>` or `site:<origin>`. Stored in settings as a pin, so it never changes. */
  id: string;
  /** Null for a site the person added. */
  provider: ProviderId | null;
  label: string;
  /** Where the platform starts. */
  url: string;
  group: PlatformGroup;
}

export function providerPlatformId(provider: ProviderId): string {
  return `provider:${provider}`;
}

export function sitePlatformId(origin: string): string {
  return `site:${origin}`;
}

function providerPlatform(provider: ProviderId, url: string): Platform {
  return { id: providerPlatformId(provider), provider, label: PROVIDERS[provider].label, url, group: launchGroupOf(provider) };
}

/** The root of the first host a provider is captured on: `https://poe.com/*` gives `https://poe.com/`. */
function homeOf(provider: ProviderId): string | null {
  for (const pattern of PROVIDERS[provider].matchPatterns) {
    const host = pattern.match(/^https:\/\/([^/*]+)\/\*$/)?.[1];
    if (host) return `https://${host}/`;
  }
  return null;
}

/** Providers with a start address chosen by hand, then every other one whose home page is its own. */
function providerPlatforms(): Platform[] {
  const listed = new Set<ProviderId>(LAUNCH_PROVIDERS.map((entry) => entry.provider));
  const platforms = LAUNCH_PROVIDERS.map((entry) => providerPlatform(entry.provider, entry.url));
  for (const provider of CAPTURE_PROVIDER_IDS) {
    if (listed.has(provider)) continue;
    const home = homeOf(provider);
    if (home && detectProviderFromUrl(home) === provider) platforms.push(providerPlatform(provider, home));
  }
  return platforms;
}

const PROVIDER_PLATFORMS: readonly Platform[] = providerPlatforms();

/** Every platform, grouped in PLATFORM_GROUP_ORDER. Sites that are switched off are left out. */
export function buildPlatforms(sites: readonly CustomSite[] = []): Platform[] {
  const added: Platform[] = sites
    .filter((site) => site.enabled)
    .map((site) => ({ id: sitePlatformId(site.origin), provider: null, label: site.label, url: `${site.origin}/`, group: 'sites' }));
  const all = [...PROVIDER_PLATFORMS, ...added];
  return PLATFORM_GROUP_ORDER.flatMap((group) => all.filter((platform) => platform.group === group));
}

export interface PlatformSection {
  group: PlatformGroup;
  label: string;
  platforms: Platform[];
}

export function platformSections(platforms: readonly Platform[]): PlatformSection[] {
  return PLATFORM_GROUP_ORDER.map((group) => ({
    group,
    label: PLATFORM_GROUP_LABELS[group],
    platforms: platforms.filter((platform) => platform.group === group),
  })).filter((section) => section.platforms.length > 0);
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** The platform a page belongs to. Chrome hides a tab's address on hosts ThreadStack has no access to, so "" is common. */
export function platformOfUrl(platforms: readonly Platform[], url: string | null | undefined): Platform | null {
  if (!url) return null;
  const provider = detectProviderFromUrl(url);
  if (provider) return platforms.find((platform) => platform.provider === provider) ?? null;
  const origin = originOf(url);
  return origin ? platforms.find((platform) => platform.provider === null && originOf(platform.url) === origin) ?? null : null;
}

// ---------------------------------------------------------------------------------------------
// A new conversation
// ---------------------------------------------------------------------------------------------

/**
 * Chat products whose start page is an empty conversation (claude.ai/new, chatgpt.com,
 * gemini.google.com/app), so "New chat" has an address to open. Add a provider here only once its
 * start page is checked to open a fresh chat rather than a dashboard.
 */
const NEW_CHAT_PROVIDERS: ReadonlySet<ProviderId> = new Set<ProviderId>(['chatgpt', 'claude', 'gemini']);

/** Where "New chat" goes for a platform, or null when the platform has no such page. */
export function newChatUrl(platform: Platform): string | null {
  return platform.provider !== null && NEW_CHAT_PROVIDERS.has(platform.provider) ? platform.url : null;
}

// ---------------------------------------------------------------------------------------------
// Pins: the platforms on the strip, in order
// ---------------------------------------------------------------------------------------------

const DEFAULT_PINNED_BOTS: readonly ProviderId[] = ['grok_bot', 'chatgpt_dots', 'muse', 'claude_duet'];
const DEFAULT_PINNED_CHATS: readonly ProviderId[] = ['chatgpt', 'claude', 'gemini'];

/** The strip before the person has pinned anything: four bots, their own sites, three chats. */
export function defaultPins(platforms: readonly Platform[]): string[] {
  const ofProviders = (providers: readonly ProviderId[]) =>
    providers.map((provider) => platforms.find((platform) => platform.provider === provider));
  return [...ofProviders(DEFAULT_PINNED_BOTS), ...platforms.filter((platform) => platform.group === 'sites'), ...ofProviders(DEFAULT_PINNED_CHATS)]
    .filter((platform): platform is Platform => platform !== undefined)
    .map((platform) => platform.id);
}

/** Pins that name a platform that still exists, in the saved order. `undefined` means never changed. */
export function pinnedPlatforms(platforms: readonly Platform[], pins: readonly string[] | undefined): Platform[] {
  const byId = new Map(platforms.map((platform) => [platform.id, platform]));
  const ids = pins ? Array.from(new Set(pins)) : defaultPins(platforms);
  return ids.map((id) => byId.get(id)).filter((platform): platform is Platform => platform !== undefined);
}

/** The pin list after pinning or unpinning one platform. A new pin goes to the end of the strip. */
export function togglePin(platforms: readonly Platform[], pins: readonly string[] | undefined, id: string): string[] {
  const current = pinnedPlatforms(platforms, pins).map((platform) => platform.id);
  if (current.includes(id)) return current.filter((pinned) => pinned !== id);
  return platforms.some((platform) => platform.id === id) ? [...current, id] : current;
}

// ---------------------------------------------------------------------------------------------
// Finding a platform's open tab
// ---------------------------------------------------------------------------------------------

/** The fields of a chrome tab the panel reads. */
export interface BrowserTab {
  id: number;
  windowId: number;
  url: string;
  index: number;
  /** Chrome 121 and later; absent on older builds. */
  lastAccessed?: number;
}

/**
 * The tab to go back to for a platform: one in the panel's own window when there is one, and of
 * those the most recently used. Null when the platform has no tab ThreadStack can see.
 */
export function pickPlatformTab(
  platforms: readonly Platform[],
  platform: Platform,
  tabs: readonly BrowserTab[],
  windowId: number | null
): BrowserTab | null {
  let best: BrowserTab | null = null;
  for (const tab of tabs) {
    if (platformOfUrl(platforms, tab.url)?.id !== platform.id) continue;
    if (!best) {
      best = tab;
      continue;
    }
    const tabHere = tab.windowId === windowId;
    const bestHere = best.windowId === windowId;
    if (tabHere !== bestHere ? tabHere : (tab.lastAccessed ?? 0) > (best.lastAccessed ?? 0)) best = tab;
  }
  return best;
}
