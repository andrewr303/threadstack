// "Open this platform as that account" from the side panel.
//
// A browser tab always shows the account the browser itself is signed in to. Every other account
// of a sign-in lives in the workspace page (its saved sign-in loads into that page's own cookie
// partition), so the panel cannot show one: it asks the workspace page to. The panel may not send
// workspace commands (core/messaging.ts), and this does not send one. It leaves a note in session
// storage and brings the workspace page to the front; the page reads the note, checks it the way
// it checks an address typed into its own bar, and opens the tab itself.
//
// Session storage is readable by ThreadStack's own pages and worker only (no content script: the
// access level is never widened), is cleared when the browser closes, and a note is used once.
import { useEffect, useRef } from 'react';
import type { RealmAccounts, SessionTab } from '../../../core/workspace/types.js';
import { embedTargetFor } from '../workspace/state.js';

export const WORKSPACE_OPEN_KEY = 'tk.workspaceOpenRequest.v1';

/** A note older than this is dropped: the person has moved on. */
export const OPEN_REQUEST_MAX_AGE_MS = 60_000;

export interface WorkspaceOpenRequest {
  url: string;
  accountId: string;
  /** Date.now() when it was written. */
  at: number;
}

export function parseOpenRequest(raw: unknown, now: number): WorkspaceOpenRequest | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { url, accountId, at } = raw as Record<string, unknown>;
  if (typeof url !== 'string' || typeof accountId !== 'string' || typeof at !== 'number') return null;
  if (!Number.isFinite(at) || at > now || now - at > OPEN_REQUEST_MAX_AGE_MS) return null;
  return { url, accountId, at };
}

export type OpenPlan = { kind: 'activate'; tabId: string } | { kind: 'open'; url: string; accountId: string };

/**
 * What the workspace page does with a note: nothing unless the address is a page it embeds and
 * the account is one of that page's own sign-in. A tab of that product already open under the
 * account is brought forward instead of opening a second one.
 */
export function planOpenRequest(
  request: WorkspaceOpenRequest,
  tabs: readonly SessionTab[],
  realms: readonly RealmAccounts[]
): OpenPlan | null {
  const target = embedTargetFor(request.url);
  if (!target) return null;
  const entry = realms.find((r) => r.realm.id === target.realm.id);
  if (!entry?.accounts.some((account) => account.id === request.accountId)) return null;
  const open = tabs
    .filter((tab) => tab.accountId === request.accountId && tab.realm === target.realm.id && tab.provider === target.provider)
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
  return open ? { kind: 'activate', tabId: open.id } : { kind: 'open', url: target.url, accountId: request.accountId };
}

type SessionArea = Pick<chrome.storage.StorageArea, 'get' | 'set' | 'remove'>;

function sessionArea(): SessionArea | null {
  return typeof chrome !== 'undefined' && chrome.storage?.session ? chrome.storage.session : null;
}

/** Panel side: leave the note and bring the workspace page forward. False when it could not be left. */
export async function requestWorkspaceOpen(url: string, accountId: string, handshakeToken = ''): Promise<boolean> {
  const area = sessionArea();
  if (!area || !chrome.runtime?.sendMessage) return false;
  try {
    const request: WorkspaceOpenRequest = { url, accountId, at: Date.now() };
    await area.set({ [WORKSPACE_OPEN_KEY]: request });
    // No thread and no search: the worker then focuses an open workspace page without reloading it.
    await chrome.runtime.sendMessage({ type: 'OPEN_FULL_PAGE_MANAGER', threadKey: null, query: '', handshakeToken });
    return true;
  } catch {
    return false;
  }
}

/**
 * Workspace page side: take a waiting note and hand it to `apply` once. `enabled` is false until
 * the page knows its tabs and accounts. Only the workspace page in front takes a note, so with
 * two of them open the one the worker brought forward answers; it looks on load, when a note is
 * written, and when it comes to the front.
 */
export function useWorkspaceOpenRequests(enabled: boolean, apply: (request: WorkspaceOpenRequest) => void): void {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => {
    const area = sessionArea();
    if (!enabled || !area) return;
    let alive = true;
    const take = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const raw = (await area.get(WORKSPACE_OPEN_KEY))[WORKSPACE_OPEN_KEY];
        if (raw === undefined) return;
        await area.remove(WORKSPACE_OPEN_KEY);
        const request = parseOpenRequest(raw, Date.now());
        if (alive && request) applyRef.current(request);
      } catch {
        // Storage unavailable: the person can still open the account from the workspace itself.
      }
    };
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName === 'session' && changes[WORKSPACE_OPEN_KEY]?.newValue !== undefined) void take();
    };
    const onVisible = () => void take();
    void take();
    chrome.storage.onChanged?.addListener(onChanged);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      chrome.storage.onChanged?.removeListener(onChanged);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled]);
}
