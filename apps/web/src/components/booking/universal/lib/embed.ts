/** Messages the booking pages send to the widget host (public/widget/v1.js). Only non-sensitive data. */
export type EmbedMessage =
  | { type: 'tanco:resize'; height: number }
  | { type: 'tanco:booking'; status: string; reference: string }
  | { type: 'tanco:waitlist'; status: string; reference: string };

/** Target the embedding page's origin (from the referrer) when known; '*' only carries non-sensitive data. */
export function parentOrigin(referrer: string): string {
  try {
    return referrer ? new URL(referrer).origin : '*';
  } catch {
    return '*';
  }
}

export function postToParent(msg: EmbedMessage) {
  if (typeof window === 'undefined' || window.parent === window) return;
  window.parent.postMessage(msg, parentOrigin(document.referrer));
}
