import { useEffect, useRef } from 'react';
import type { SettingsRecord } from '../../../core/schema.js';

/** sessionStorage: this browser tab has already landed on the start page once. */
const LANDED_KEY = 'threadkeeper.landed';

/**
 * Opening ThreadStack lands on the person's start page (Claude Code unless changed in Settings;
 * "where I left off" skips this), once per browser tab. A link that names a thread, a view or a
 * search is followed instead, and a reload of the page (which the workspace does to change
 * accounts) stays where it was.
 */
export function useStartPageLanding({
  enabled,
  settings,
  workspaceReady,
  embedding,
  openStartPage,
  urlParams,
  persistSettingPatch,
}: {
  enabled: boolean;
  settings: SettingsRecord | null;
  workspaceReady: boolean;
  embedding: boolean;
  openStartPage: (url: string) => { ok: boolean };
  urlParams: URLSearchParams;
  persistSettingPatch: (patch: Partial<SettingsRecord>) => Promise<void>;
}): void {
  const landed = useRef(false);
  useEffect(() => {
    if (!enabled || landed.current || !settings || !workspaceReady || !embedding) return;
    landed.current = true;
    let seenBefore = false;
    try {
      seenBefore = window.sessionStorage.getItem(LANDED_KEY) === '1';
      window.sessionStorage.setItem(LANDED_KEY, '1');
    } catch {
      // storage blocked: land every time
    }
    const linked = urlParams.has('threadKey') || urlParams.has('view') || urlParams.has('q');
    if (seenBefore || linked || !settings.startPage) return;
    if (openStartPage(settings.startPage).ok) void persistSettingPatch({ activeView: 'browse' });
  }, [enabled, settings, workspaceReady, embedding, openStartPage, urlParams, persistSettingPatch]);
}
