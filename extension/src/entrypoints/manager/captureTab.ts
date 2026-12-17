// "Capture this tab": ask the worker to save the conversation open in a tab right now, and say
// what happened in one sentence. Used by Settings → Capture and by the side panel's platform bar.

export interface CaptureOutcome {
  ok: boolean;
  text: string;
}

interface CaptureReply {
  ok?: boolean;
  error?: string;
  status?: string;
  title?: string;
  messages?: number;
}

/** Without `tabId` the worker takes the tab in front of the window last used. */
export async function captureTab(tabId?: number): Promise<CaptureOutcome> {
  let reply: CaptureReply | undefined;
  if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
    reply = await (chrome.runtime.sendMessage({ type: 'CAPTURE_TAB_NOW', ...(typeof tabId === 'number' ? { tabId } : {}) }) as Promise<CaptureReply | undefined>).catch(
      () => undefined
    );
  }
  if (!reply) return { ok: false, text: 'Capture this tab works when ThreadStack runs as an extension.' };
  if (!reply.ok) return { ok: false, text: reply.error ?? 'Nothing was captured.' };
  const what = reply.title ? `“${reply.title}”` : 'The conversation';
  const count = typeof reply.messages === 'number' ? ` (${reply.messages} message${reply.messages === 1 ? '' : 's'})` : '';
  return { ok: true, text: reply.status === 'unchanged' ? `${what} is already up to date${count}.` : `Saved ${what}${count}.` };
}
