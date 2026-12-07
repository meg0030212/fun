/* A link (shown as a QR code on the computer) that opens Lumen on a phone and offers to join the same Google Drive sync. */

const HASH = /^#sync=([^&#]+)/;

/**
 * openExternalBrowser=1 makes LINE open the link in Safari / Chrome instead of its own browser,
 * where Google does not allow signing in. The client ID is not a secret: every page that signs in with it shows it.
 */
export function joinLink(clientId: string): string {
  return `${window.location.origin}${window.location.pathname}?openExternalBrowser=1#sync=${encodeURIComponent(clientId)}`;
}

/** read a join link from the address bar and tidy the address, so a reload or a bookmark does not ask again */
export function takeJoinLink(): string | null {
  const m = HASH.exec(window.location.hash);
  if (!m) return null;
  try { window.history.replaceState(null, '', window.location.pathname); } catch { /* ignore */ }
  try { return decodeURIComponent(m[1]).trim() || null; } catch { return null; }
}

/** a client ID typed or pasted in the settings; the whole phone link works too */
export function clientIdFrom(text: string): string {
  const m = /[#&]sync=([^&#\s]+)/.exec(text);
  if (m) { try { return decodeURIComponent(m[1]).trim(); } catch { /* use the text as it is */ } }
  return text.trim();
}

/** apps whose built-in browser Google refuses to sign in from */
export function inAppBrowser(ua = navigator.userAgent): string | null {
  if (/\bLine\//i.test(ua)) return 'LINE';
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) return 'Facebook';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/MicroMessenger/i.test(ua)) return '微信';
  if (/KAKAOTALK/i.test(ua)) return 'KakaoTalk';
  if (/; wv\)/.test(ua)) return 'App';
  return null;
}
