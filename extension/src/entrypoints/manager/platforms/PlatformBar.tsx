// The side panel's platform bar: one button per pinned bot, chat or added site, a menu of every
// platform, and a line about the platform the browser tab in front is on.
//
// The panel sits beside the page, so a button does not load anything inside the panel. It goes to
// the platform's open tab, or opens one, and the line under the strip then offers what the panel
// can do for that tab: save its conversation now, turn saving on, allow its site, show only its
// threads, and open it as another account in the ThreadStack workspace.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { ThreadStackDB } from '../../../core/db.js';
import { PROVIDERS, type ProviderId } from '../../../core/providers.js';
import type { SettingsRecord } from '../../../core/schema.js';
import { realmForProvider } from '../../../core/workspace/realms.js';
import type { AccountRecord, RealmAccounts } from '../../../core/workspace/types.js';
import { captureTab, type CaptureOutcome } from '../captureTab.js';
import { Icon } from '../shell/icons.js';
import { AccountChip, accountSubtitle, onMenuKeyDown, usePopover } from '../shell/primitives.js';
import { useEmbedAccess, type HostAccess } from '../workspace/access.js';
import { needsSignIn } from '../workspace/state.js';
import {
  buildPlatforms,
  newChatUrl,
  pinnedPlatforms,
  platformOfUrl,
  platformSections,
  togglePin,
  type Platform,
} from './catalog.js';
import { requestWorkspaceOpen } from './handoff.js';
import { useCustomSites, useStoredAccounts } from './panelData.js';
import { PlatformLogo } from './PlatformLogo.js';
import { chromePanelTabs, goToPlatform, openNewChat, useFrontTab, type PanelTabs } from './tabs.js';

export interface PlatformBarProps {
  db: ThreadStackDB;
  settings: SettingsRecord | null;
  patchSettings: (patch: Partial<SettingsRecord>) => Promise<void>;
  /** Saved threads per provider. */
  threadCounts: Partial<Record<ProviderId, number>> | undefined;
  providerFilter: ProviderId | 'all';
  onProviderFilter: (next: ProviderId | 'all') => void;
  /** Opens Settings → Capture, where a site or bot is added. */
  onAddSite: () => void;
  /** Says something to screen readers without moving focus. */
  announce: (message: string) => void;
  handshakeToken?: string;
  /** The browser's tabs. Left out, the extension API is used when there is one. */
  tabs?: PanelTabs | null;
}

/** How a platform's conversations reach the library. */
export type CaptureState = 'as_you_read' | 'when_asked' | 'off' | 'needs_access';

export function captureStateOf(
  platform: Platform,
  authorizedHosts: SettingsRecord['authorizedHosts'] | undefined,
  access: HostAccess
): CaptureState {
  // A site the person added is captured as they read for as long as it is listed.
  if (!platform.provider) return 'as_you_read';
  if (access === 'needed') return 'needs_access';
  if (PROVIDERS[platform.provider].captureMode === 'explicit') return 'when_asked';
  return authorizedHosts?.[platform.provider as keyof SettingsRecord['authorizedHosts']] ? 'as_you_read' : 'off';
}

const CAPTURE_STATE_LABELS: Record<CaptureState, string> = {
  as_you_read: 'Captured as you read',
  when_asked: 'Only when you ask',
  off: 'Capture is off',
  needs_access: 'No access to this site yet',
};

const MENU_EDGE = 8;

/** Where a menu opened from `button` goes: just under it, as tall as the panel allows. */
function placeUnder(button: HTMLElement | null): React.CSSProperties {
  const bottom = button?.getBoundingClientRect().bottom ?? 0;
  return { top: bottom + 6, maxHeight: `calc(100vh - ${Math.round(bottom + 6 + MENU_EDGE)}px)` };
}

export function PlatformBar({
  db,
  settings,
  patchSettings,
  threadCounts,
  providerFilter,
  onProviderFilter,
  onAddSite,
  announce,
  handshakeToken = '',
  tabs: givenTabs,
}: PlatformBarProps) {
  const tabs = useMemo(() => (givenTabs === undefined ? chromePanelTabs() : givenTabs), [givenTabs]);
  const sites = useCustomSites();
  const realms = useStoredAccounts(db);
  const platforms = useMemo(() => buildPlatforms(sites), [sites]);
  const pins = settings?.panelPins;
  const pinned = useMemo(() => pinnedPlatforms(platforms, pins), [platforms, pins]);
  const [front, refreshFront] = useFrontTab(tabs);
  const onTab = useMemo(() => platformOfUrl(platforms, front?.url), [platforms, front?.url]);

  // Chrome hides the address of a tab on a host ThreadStack may not read. After the person
  // chooses such a platform the tab in front is that blank one, so the line stays on what they chose.
  const [chosenId, setChosenId] = useState<string | null>(null);
  const chosen = front && front.url === '' ? platforms.find((platform) => platform.id === chosenId) ?? null : null;
  const shown = onTab ?? chosen;

  const go = useCallback(
    (platform: Platform) => {
      setChosenId(platform.id);
      void goToPlatform(tabs, platforms, platform).then((outcome) => {
        announce(
          outcome === 'focused'
            ? `Went to the ${platform.label} tab.`
            : outcome === 'opened'
              ? `Opened ${platform.label} in a new tab.`
              : `Could not open ${platform.label}.`
        );
      });
    },
    [tabs, platforms, announce]
  );

  const newChat = useCallback(
    (platform: Platform) => {
      void openNewChat(tabs, platform).then((outcome) => {
        announce(outcome === 'opened' ? `Opened a new ${platform.label} chat.` : `Could not open a new ${platform.label} chat.`);
      });
    },
    [tabs, announce]
  );

  const pin = useCallback(
    (platform: Platform) => {
      const next = togglePin(platforms, pins, platform.id);
      void patchSettings({ panelPins: next });
      announce(next.includes(platform.id) ? `${platform.label} is on the bar.` : `${platform.label} is off the bar.`);
    },
    [platforms, pins, patchSettings, announce]
  );

  // A platform in front that is not pinned still needs a button to be highlighted.
  const strip = shown && !pinned.some((platform) => platform.id === shown.id) ? [...pinned, shown] : pinned;

  return (
    <nav className="tk-platbar" aria-label="AI platforms">
      <div className="tk-platbar-row">
        <div className="tk-platbar-strip">
          {strip.map((platform, index) => (
            <React.Fragment key={platform.id}>
              {index > 0 && strip[index - 1].group !== platform.group && <span className="tk-platbar-sep" aria-hidden="true" />}
              <button
                type="button"
                className="tk-icon-btn tk-platbar-item"
                aria-label={platform.label}
                aria-current={shown?.id === platform.id ? 'true' : undefined}
                title={platform.label}
                onClick={() => go(platform)}
              >
                <PlatformLogo platform={platform} />
              </button>
            </React.Fragment>
          ))}
        </div>
        <AllPlatformsMenu
          platforms={platforms}
          pinnedIds={pinned.map((platform) => platform.id)}
          currentId={shown?.id ?? null}
          onGo={go}
          onTogglePin={pin}
          onAddSite={onAddSite}
        />
      </div>
      {shown && (
        <PlatformLine
          key={shown.id}
          platform={shown}
          tabId={onTab && front ? front.id : null}
          settings={settings}
          patchSettings={patchSettings}
          realms={realms}
          threadCount={shown.provider ? threadCounts?.[shown.provider] ?? 0 : 0}
          providerFilter={providerFilter}
          onProviderFilter={onProviderFilter}
          onAccessChanged={refreshFront}
          onNewChat={newChat}
          announce={announce}
          handshakeToken={handshakeToken}
        />
      )}
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------
// Every platform, with a pin beside each
// ---------------------------------------------------------------------------------------------

function AllPlatformsMenu({
  platforms,
  pinnedIds,
  currentId,
  onGo,
  onTogglePin,
  onAddSite,
}: {
  platforms: readonly Platform[];
  pinnedIds: readonly string[];
  currentId: string | null;
  onGo: (platform: Platform) => void;
  onTogglePin: (platform: Platform) => void;
  onAddSite: () => void;
}) {
  const popover = usePopover();
  const [place, setPlace] = useState<React.CSSProperties>({});
  const sections = useMemo(() => platformSections(platforms), [platforms]);
  const { open, setOpen } = popover;

  const closeToButton = () => {
    setOpen(false);
    popover.triggerProps.ref.current?.focus();
  };

  return (
    <>
      <button
        type="button"
        className="tk-icon-btn tk-platbar-all"
        aria-label="All platforms"
        title="All platforms"
        {...popover.triggerProps}
        onClick={() => {
          if (!open) setPlace(placeUnder(popover.triggerProps.ref.current));
          popover.toggle();
        }}
      >
        <Icon name="more" />
      </button>
      {open && (
        <div {...popover.menuProps} className="tk-pop tk-platmenu" aria-label="All platforms" style={place} onKeyDown={onMenuKeyDown}>
          {sections.map((section) => (
            <div key={section.group} role="group" aria-label={section.label}>
              <div className="tk-pop-head">{section.label}</div>
              {section.platforms.map((platform) => {
                const isPinned = pinnedIds.includes(platform.id);
                return (
                  <div key={platform.id} className="tk-platmenu-row" role="none">
                    <button
                      type="button"
                      role="menuitem"
                      className="tk-pop-item"
                      aria-current={platform.id === currentId ? 'true' : undefined}
                      onClick={() => {
                        closeToButton();
                        onGo(platform);
                      }}
                    >
                      <PlatformLogo platform={platform} size={16} />
                      <span className="tk-platmenu-name">{platform.label}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={isPinned}
                      className="tk-icon-btn tk-platmenu-pin"
                      aria-label={`Keep ${platform.label} on the bar`}
                      title={isPinned ? 'On the bar' : 'Keep on the bar'}
                      onClick={() => onTogglePin(platform)}
                    >
                      <Icon name="pin" size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
          <div className="tk-pop-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="tk-pop-item"
            onClick={() => {
              setOpen(false);
              onAddSite();
            }}
          >
            <Icon name="plus" size={16} />
            <span>Add a site or bot</span>
          </button>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// The platform in front: how it is saved, its threads, its accounts
// ---------------------------------------------------------------------------------------------

function PlatformLine({
  platform,
  tabId,
  settings,
  patchSettings,
  realms,
  threadCount,
  providerFilter,
  onProviderFilter,
  onAccessChanged,
  onNewChat,
  announce,
  handshakeToken,
}: {
  platform: Platform;
  /** The tab in front when it is on this platform; null when ThreadStack cannot read that tab. */
  tabId: number | null;
  settings: SettingsRecord | null;
  patchSettings: (patch: Partial<SettingsRecord>) => Promise<void>;
  realms: readonly RealmAccounts[];
  threadCount: number;
  providerFilter: ProviderId | 'all';
  onProviderFilter: (next: ProviderId | 'all') => void;
  onAccessChanged: () => void;
  onNewChat: (platform: Platform) => void;
  announce: (message: string) => void;
  handshakeToken: string;
}) {
  const provider = platform.provider;
  const { access, allow } = useEmbedAccess(provider, settings, patchSettings);
  const state = captureStateOf(platform, settings?.authorizedHosts, access);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CaptureOutcome | null>(null);

  // What was said about one tab does not carry over to the next.
  useEffect(() => setResult(null), [tabId]);

  const capture = () => {
    setBusy(true);
    setResult(null);
    void captureTab(tabId ?? undefined)
      .then(setResult)
      .finally(() => setBusy(false));
  };

  // Chrome shows its permission prompt only in answer to a click, so this runs straight from one.
  const turnOn = () => {
    void allow().then((granted) => {
      setResult(granted ? null : { ok: false, text: `Access to ${platform.label} was not granted.` });
      if (granted) onAccessChanged();
    });
  };

  const entry = provider ? realms.find((r) => r.realm.id === realmForProvider(provider)?.id) ?? null : null;
  const filtered = provider !== null && providerFilter === provider;

  return (
    <div className="tk-platbar-line">
      <div className="tk-platbar-about">
        <span className="tk-platbar-name">{platform.label}</span>
        <span className="tk-chip tk-chip-small" data-state={state}>
          {CAPTURE_STATE_LABELS[state]}
        </span>
      </div>
      <div className="tk-platbar-actions">
        {provider && threadCount > 0 && (
          <button
            type="button"
            className="tk-btn tk-btn-quiet tk-platbar-threads"
            aria-pressed={filtered}
            title={filtered ? 'Show every platform’s threads' : `Show only ${platform.label} threads`}
            onClick={() => onProviderFilter(filtered ? 'all' : provider)}
          >
            {threadCount.toLocaleString()} {threadCount === 1 ? 'thread' : 'threads'}
          </button>
        )}
        {newChatUrl(platform) && (
          <button type="button" className="tk-btn tk-btn-quiet" title={`Start a new chat in a new ${platform.label} tab`} onClick={() => onNewChat(platform)}>
            New chat
          </button>
        )}
        {entry && <PanelAccountMenu platform={platform} entry={entry} announce={announce} handshakeToken={handshakeToken} />}
        {state === 'needs_access' && (
          <button type="button" className="tk-btn tk-btn-primary" onClick={turnOn}>
            Allow access to {platform.label}
          </button>
        )}
        {state === 'off' && (
          <button type="button" className="tk-btn" onClick={turnOn}>
            Turn capture on
          </button>
        )}
        {state !== 'needs_access' && tabId !== null && (
          <button type="button" className={state === 'when_asked' ? 'tk-btn tk-btn-primary' : 'tk-btn'} onClick={capture} disabled={busy}>
            {busy ? 'Capturing…' : 'Capture this tab'}
          </button>
        )}
      </div>
      {result && (
        <p className="tk-platbar-result" data-ok={result.ok ? 'true' : 'false'} role="status">
          {result.text}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The accounts of the platform's sign-in
// ---------------------------------------------------------------------------------------------

/**
 * Shown when the sign-in has more than one account. The browser tab is always on the browser's
 * own account; choosing another opens the platform as that account in the workspace page.
 */
function PanelAccountMenu({
  platform,
  entry,
  announce,
  handshakeToken,
}: {
  platform: Platform;
  entry: RealmAccounts;
  announce: (message: string) => void;
  handshakeToken: string;
}) {
  const popover = usePopover();
  const [place, setPlace] = useState<React.CSSProperties>({});
  const [error, setError] = useState<string | null>(null);
  const { open, setOpen } = popover;
  const { realm, accounts } = entry;

  useEffect(() => {
    if (!open) setError(null);
  }, [open]);

  if (!realm.switchable || accounts.length < 2) return null;
  const browserAccount = accounts.find((account) => account.id === entry.activeAccountId) ?? null;

  const openAs = (account: AccountRecord) => {
    setError(null);
    void requestWorkspaceOpen(platform.url, account.id, handshakeToken).then((sent) => {
      if (!sent) {
        setError('Could not open the ThreadStack workspace. Open it from the toolbar button and choose the account there.');
        return;
      }
      announce(`Opening ${platform.label} as ${account.label} in the ThreadStack workspace.`);
      setOpen(false);
    });
  };

  return (
    <>
      <button
        type="button"
        className="tk-btn tk-btn-quiet tk-acct-menu-btn"
        data-variant="toolbar"
        aria-label={`${realm.label} account: ${browserAccount?.label ?? 'not known yet'}. Open as another account`}
        {...popover.triggerProps}
        onClick={() => {
          if (!open) setPlace(placeUnder(popover.triggerProps.ref.current));
          popover.toggle();
        }}
      >
        <AccountChip account={browserAccount} active={browserAccount !== null} fallbackLabel="No account yet" />
        <Icon name="chevronDown" size={14} className="tk-acct-chev" />
      </button>
      {open && (
        <div
          {...popover.menuProps}
          className="tk-pop tk-acct-menu tk-platbar-accounts"
          aria-label={`${realm.label} accounts`}
          tabIndex={-1}
          style={place}
          onKeyDown={onMenuKeyDown}
        >
          <div className="tk-acct-menu-head">
            <strong>{realm.label} accounts</strong>
            <span>This tab is on the browser’s own sign-in. Another account opens in the ThreadStack workspace.</span>
          </div>
          {accounts.map((account) => {
            const isBrowser = account.id === entry.activeAccountId;
            return (
              <button
                key={account.id}
                type="button"
                role="menuitem"
                className="tk-acct-item"
                aria-current={isBrowser ? 'true' : undefined}
                disabled={isBrowser}
                onClick={() => openAs(account)}
              >
                <span className="tk-acct-swatch" data-color={account.color} aria-hidden="true" />
                <span className="tk-acct-item-text">
                  <span className="tk-acct-item-name">{account.label}</span>
                  <span className="tk-acct-item-sub">{accountSubtitle(account, isBrowser)}</span>
                </span>
                <span className="tk-acct-item-right">{isBrowser ? 'This tab' : needsSignIn(account) ? 'Sign in' : 'Open'}</span>
              </button>
            );
          })}
          {error && (
            <p className="tk-acct-menu-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </>
  );
}
