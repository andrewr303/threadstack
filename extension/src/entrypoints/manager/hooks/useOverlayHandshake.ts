import { useMemo, useRef, useState, type MutableRefObject } from 'react';
import { configureDockClient } from '../dock.js';

export type OverlayHandshakeState = 'pending' | 'authorized' | 'rejected';

export interface OverlayHandshake {
  state: OverlayHandshakeState;
  /** Why the page was refused; null while pending or authorized. */
  error: string | null;
  /** Read by code that must not touch the library before the page is authorized. */
  authorizedRef: MutableRefObject<boolean>;
  /**
   * Run once on mount. Calls `onAuthorized` as soon as the page may read the library: at once for
   * the page and the side panel, after the service worker accepts the token for the overlay.
   */
  redeem: (onAuthorized: () => void) => void;
}

const FRAMED_WITHOUT_OVERLAY = 'Framing manager.html without surface=overlay is forbidden';

/**
 * The overlay is the manager inside an iframe on a web page, so it proves who opened it: the
 * service worker hands the content script a one-time token, and the frame redeems it here before
 * any library data is read. The page and the side panel are extension pages and need no token.
 */
export function useOverlayHandshake({
  surface,
  isFramed,
  isUnauthenticatedFrame,
  handshakeToken,
}: {
  surface: 'overlay' | 'page' | 'sidepanel';
  isFramed: boolean;
  isUnauthenticatedFrame: boolean;
  handshakeToken: string;
}): OverlayHandshake {
  const [state, setState] = useState<OverlayHandshakeState>(
    isUnauthenticatedFrame ? 'rejected' : surface === 'overlay' ? 'pending' : 'authorized'
  );
  const [error, setError] = useState<string | null>(isUnauthenticatedFrame ? FRAMED_WITHOUT_OVERLAY : null);
  const authorizedRef = useRef<boolean>(!isFramed && surface !== 'overlay');
  // The overlay proves its handshake on DOCK_SEND, like the other privileged overlay messages.
  useMemo(() => configureDockClient({ handshakeToken: surface === 'overlay' ? handshakeToken : '' }), [surface, handshakeToken]);

  const authorize = (onAuthorized: () => void) => {
    authorizedRef.current = true;
    setState('authorized');
    onAuthorized();
  };
  const reject = (reason: string) => {
    authorizedRef.current = false;
    setState('rejected');
    setError(reason);
  };

  const redeem = (onAuthorized: () => void) => {
    if (isUnauthenticatedFrame) return reject(FRAMED_WITHOUT_OVERLAY);
    if (surface !== 'overlay') {
      authorizedRef.current = true;
      return onAuthorized();
    }
    // The token is single use; drop it from the address bar so it is not copied or reloaded.
    try {
      const params = new URLSearchParams(window.location.search);
      params.delete('token');
      window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
    } catch {
      // ignore replaceState failure
    }
    if (!handshakeToken || handshakeToken.length < 16) return reject('Missing or invalid overlay handshakeToken');
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return authorize(onAuthorized);
    chrome.runtime.sendMessage(
      { type: 'REDEEM_OVERLAY_HANDSHAKE', handshakeToken },
      (resp: { ok?: boolean; error?: string } | undefined) => {
        if (resp?.ok) authorize(onAuthorized);
        else reject(resp?.error ?? 'Overlay handshake token rejected');
      }
    );
  };

  return { state, error, authorizedRef, redeem };
}
