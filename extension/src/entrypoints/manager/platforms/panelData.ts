// What the platform bar reads that the rest of the side panel does not: the sites the person
// added, and the accounts of each sign-in. Both are read-only here.
import { useEffect, useState } from 'react';
import { readStoredAccounts } from '../../../core/accounts/service.js';
import { CUSTOM_SITES_KEY, normalizeCustomSites, readCustomSites, type CustomSite } from '../../../core/custom-sites.js';
import type { ThreadStackDB } from '../../../core/db.js';
import type { RealmAccounts } from '../../../core/workspace/types.js';

const NO_SITES: CustomSite[] = [];
const NO_ACCOUNTS: RealmAccounts[] = [];

/** The added sites, kept current when Settings → Capture changes them. */
export function useCustomSites(): CustomSite[] {
  const [sites, setSites] = useState<CustomSite[]>(NO_SITES);
  useEffect(() => {
    const area = typeof chrome !== 'undefined' ? chrome.storage?.local : undefined;
    if (!area) return;
    let alive = true;
    void readCustomSites(area).then((state) => alive && setSites(state.sites));
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName === 'local' && CUSTOM_SITES_KEY in changes) setSites(normalizeCustomSites(changes[CUSTOM_SITES_KEY].newValue).sites);
    };
    chrome.storage.onChanged?.addListener(onChanged);
    return () => {
      alive = false;
      chrome.storage.onChanged?.removeListener(onChanged);
    };
  }, []);
  return sites;
}

/**
 * The accounts of each sign-in as stored. The worker announces every change to them
 * (ACCOUNTS_CHANGED), and the list is read again when the panel is shown again.
 */
export function useStoredAccounts(db: ThreadStackDB): RealmAccounts[] {
  const [realms, setRealms] = useState<RealmAccounts[]>(NO_ACCOUNTS);
  useEffect(() => {
    let alive = true;
    const read = () => {
      void readStoredAccounts(db).then(
        (next) => alive && setRealms(next),
        () => undefined
      );
    };
    read();
    const onMessage = (message: { type?: unknown } | undefined) => {
      if (message?.type === 'ACCOUNTS_CHANGED') read();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') read();
    };
    const runtime = typeof chrome !== 'undefined' ? chrome.runtime : undefined;
    runtime?.onMessage?.addListener(onMessage);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      runtime?.onMessage?.removeListener(onMessage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [db]);
  return realms;
}
