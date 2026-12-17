import { useEffect, useState } from 'react';
import { detectProviderFromUrl, extractConversationIdFromUrl } from '../../../core/providers.js';
import { sharedDb } from '../shared.js';

/**
 * The thread key of the conversation open in the browser's active tab, or null when that tab is
 * not a captured conversation. The side panel follows it as the person moves between tabs.
 *
 * The tab's URL is only readable on sites the extension has access to (there is no `tabs`
 * permission), so a site without access reads as "no conversation". `libraryCount` re-runs the
 * lookup after a capture lands a thread for the page that is already open.
 */
export function useActiveTabThread(enabled: boolean, libraryCount: number): string | null {
  const [threadKey, setThreadKey] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || typeof chrome === 'undefined' || !chrome.tabs?.query) return;
    const update = async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        const url = tab?.url ?? '';
        const provider = detectProviderFromUrl(url);
        const conversationId = extractConversationIdFromUrl(url);
        if (!provider || !conversationId) {
          setThreadKey(null);
          return;
        }
        const match = (await sharedDb.conversations.where('sourceConversationId').equals(conversationId).toArray()).find(
          (c) => c.provider === provider && c.branchId === 'main'
        );
        setThreadKey(match?.threadKey ?? null);
      } catch {
        setThreadKey(null);
      }
    };
    void update();
    const onActivated = () => void update();
    const onUpdated = (_id: number, info: { url?: string; status?: string }) => {
      if (info.url || info.status === 'complete') void update();
    };
    chrome.tabs.onActivated?.addListener(onActivated);
    chrome.tabs.onUpdated?.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated?.removeListener(onActivated);
      chrome.tabs.onUpdated?.removeListener(onUpdated);
    };
  }, [enabled, libraryCount]);

  return threadKey;
}
