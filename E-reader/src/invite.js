// src/invite.js
// Invite links: <site origin>/?join=<ROOM CODE>. Older links used ?room=.
export const CODE_LENGTH = 6;
const CODE_PATTERN = /^[A-Z0-9]{6}$/;
const JOIN_KEY = "pageturn_join"; // sessionStorage: a code waiting for sign-in

export const inviteLink = (code) => `${window.location.origin}/?join=${code}`;
export const inviteText = (bookTitle, code) =>
  `Read "${bookTitle}" with me on PageTurn: ${inviteLink(code)}`;

/**
 * Run once on load (after the Spotify ?code= handling, which it leaves alone).
 * Takes ?join= (or the older ?room=) out of the address bar and remembers a
 * valid code until it has been used. Returns the code or null.
 */
export function takeInviteFromUrl() {
  const url = new URL(window.location.href);
  const raw = url.searchParams.get("join") ?? url.searchParams.get("room");
  if (raw === null) return null;
  url.searchParams.delete("join");
  url.searchParams.delete("room");
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  const code = raw.trim().toUpperCase();
  if (!CODE_PATTERN.test(code)) return null;
  try { sessionStorage.setItem(JOIN_KEY, code); }
  catch { /* storage blocked: the code is kept for this page load only */ }
  return code;
}

export function getPendingInvite() {
  try { return sessionStorage.getItem(JOIN_KEY); }
  catch { return null; /* storage blocked */ }
}

export function clearPendingInvite() {
  try { sessionStorage.removeItem(JOIN_KEY); }
  catch { /* storage blocked: nothing stored */ }
}
