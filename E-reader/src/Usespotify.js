// src/Usespotify.js
// Everything Spotify: sign-in (PKCE), tokens and refresh, the Web Playback SDK
// player, and the shared rooms/{roomId}/music/state doc that keeps both readers
// listening to the same thing. ReadPage only renders what useSpotify returns.
import { useState, useEffect, useRef, useCallback, useMemo, useSyncExternalStore } from "react";
import { updateMusicState, subscribeMusicState, jamFrom, hasServerClock, serverNow } from "./Db";
import { spotifyClientId, spotifyRedirectUri } from "./env";

export const SPOTIFY_CLIENT_ID    = spotifyClientId;
export const SPOTIFY_REDIRECT_URI = spotifyRedirectUri;

const API       = "https://api.spotify.com/v1";
const TOKEN_URL = "https://accounts.spotify.com/api/token";

const REFRESH_EARLY_MS = 60_000;      // refresh the access token 60 s before it expires
const RETURN_MAX_AGE   = 30 * 60_000; // a sign-in round trip older than this is ignored
const DRIFT_MS         = 3_000;       // position difference worth a seek

// No new scopes: anything added here means every existing user must reconnect.
const SCOPES = [
  "streaming",
  "user-read-email",
  "user-read-private",
  "user-read-playback-state",
  "user-modify-playback-state",
  "playlist-read-private",
  "playlist-read-collaborative",
  "user-library-read",
].join(" ");

// sessionStorage (this tab): the signed-in token pair.
const K_TOKEN = "sp_token", K_REFRESH = "sp_refresh", K_EXPIRES = "sp_expires";
// localStorage: the sign-in round trip. On phones Spotify can send the user
// back in a new tab, which has an empty sessionStorage.
const K_VERIFIER = "sp_verifier", K_STATE = "sp_state", K_RETURN = "sp_return";
// sessionStorage: "open the music panel in this room" after a sign-in.
const K_OPEN_MUSIC = "sp_open_music";

function storage(kind) {
  return {
    get(k)    { try { return window[kind].getItem(k); } catch { return null; /* storage blocked */ } },
    set(k, v) { try { window[kind].setItem(k, v); } catch { /* storage blocked: works for this page load only */ } },
    remove(k) { try { window[kind].removeItem(k); } catch { /* storage blocked: nothing to remove */ } },
  };
}
const ss = storage("sessionStorage");
const ls = storage("localStorage");

// ─── PKCE helpers ─────────────────────────────────────────────────────────────
function base64urlencode(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}
async function generateCodeChallenge(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64urlencode(digest);
}
function randomString(length) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(length)))
    .map(b => chars[b % chars.length]).join("");
}

// ─── Token store (shared by every component, outside React) ───────────────────
let auth = {
  token:          ss.get(K_TOKEN),
  refresh:        ss.get(K_REFRESH),
  expiresAt:      Number(ss.get(K_EXPIRES)) || 0, // 0 for sessions from older builds: refreshed on first use
  connecting:     false, // exchanging a ?code= for tokens
  needsReconnect: false, // the session ended (refresh failed): show "Reconnect Spotify"
  error:          null,
};
const authListeners = new Set();
let refreshTimer   = null;
let refreshPromise = null;

function setAuth(patch) {
  auth = { ...auth, ...patch };
  authListeners.forEach(l => l());
}
function subscribeAuth(listener) {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}
const getAuth = () => auth;

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  if (!auth.token || !auth.refresh) return;
  const delay = Math.max(0, auth.expiresAt - REFRESH_EARLY_MS - Date.now());
  refreshTimer = setTimeout(() => {
    refreshToken().catch(e => console.warn("Spotify token refresh:", e));
  }, delay);
}

function storeTokens(data) {
  const token     = data.access_token;
  const refresh   = data.refresh_token || auth.refresh; // a new refresh token replaces the old one
  const expiresAt = Date.now() + (Number(data.expires_in) || 3600) * 1000;
  ss.set(K_TOKEN, token);
  if (refresh) ss.set(K_REFRESH, refresh);
  ss.set(K_EXPIRES, String(expiresAt));
  setAuth({ token, refresh, expiresAt, needsReconnect: false, error: null });
  scheduleRefresh();
}

function endSession({ expired }) {
  clearTimeout(refreshTimer);
  [K_TOKEN, K_REFRESH, K_EXPIRES, K_CURATED].forEach(ss.remove);
  setAuth({
    token: null, refresh: null, expiresAt: 0, connecting: false,
    needsReconnect: expired,
    error: expired ? "Your Spotify session ended. Reconnect to keep listening." : null,
  });
}

/** Get a new access token. Concurrent callers share one request. */
function refreshToken() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    if (!auth.refresh) {
      endSession({ expired: true });
      throw new Error("No Spotify refresh token");
    }
    let res;
    try {
      res = await fetch(TOKEN_URL, {
        method:  "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token", refresh_token: auth.refresh, client_id: SPOTIFY_CLIENT_ID,
        }),
      });
    } catch (e) {
      // Offline or network hiccup: keep the session, try again in 30 s.
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => refreshToken().catch(() => { /* reported by the next caller */ }), 30_000);
      throw e;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      // Revoked, expired (180 days) or already replaced: only a new sign-in helps.
      endSession({ expired: true });
      throw new Error(data.error_description || data.error || `Spotify ${res.status}`);
    }
    storeTokens(data);
    return data.access_token;
  })().finally(() => { refreshPromise = null; });
  return refreshPromise;
}

/** A token that is valid for at least another minute. */
function getValidToken() {
  if (!auth.token) return Promise.reject(new Error("Not connected to Spotify"));
  if (auth.refresh && Date.now() > auth.expiresAt - REFRESH_EARLY_MS) return refreshToken();
  return Promise.resolve(auth.token);
}

scheduleRefresh(); // a session restored from sessionStorage keeps refreshing

/**
 * Call the Web API. On 401 the token is refreshed and the call retried once.
 * Errors carry .status and .reason (e.g. "PREMIUM_REQUIRED").
 */
export async function spotifyFetch(path, options = {}) {
  const url  = path.startsWith("http") ? path : API + path;
  const call = (token) => fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  let res = await call(await getValidToken());
  if (res.status === 401 && auth.refresh) res = await call(await refreshToken());
  if (res.status === 204 || res.status === 202) return null;
  const data = await res.json().catch(() => null); // some player calls answer 200 with no body
  if (!res.ok) {
    const err  = new Error(data?.error?.message || `Spotify ${res.status}`);
    err.status = res.status;
    err.reason = data?.error?.reason;
    throw err;
  }
  return data;
}

// ─── Sign-in round trip ───────────────────────────────────────────────────────
/** Leave for Spotify. returnSession is the reader session to come back to. */
export async function loginToSpotify(returnSession) {
  const verifier  = randomString(64);
  const state     = randomString(16);
  const challenge = await generateCodeChallenge(verifier);
  ls.set(K_VERIFIER, verifier);
  ls.set(K_STATE, state);
  ls.set(K_RETURN, JSON.stringify({ session: returnSession || null, at: Date.now() }));
  const params = new URLSearchParams({
    client_id: SPOTIFY_CLIENT_ID, response_type: "code", redirect_uri: SPOTIFY_REDIRECT_URI,
    scope: SCOPES, state, code_challenge_method: "S256", code_challenge: challenge,
  });
  window.location.href = `https://accounts.spotify.com/authorize?${params}`;
}

async function exchangeCode(code, verifier) {
  setAuth({ connecting: true, error: null });
  try {
    const res = await fetch(TOKEN_URL, {
      method:  "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: SPOTIFY_CLIENT_ID, grant_type: "authorization_code",
        code, redirect_uri: SPOTIFY_REDIRECT_URI, code_verifier: verifier,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || `Spotify ${res.status}`);
    }
    storeTokens(data);
    setAuth({ connecting: false });
  } catch (e) {
    setAuth({ connecting: false, error: "Spotify sign-in failed: " + e.message });
  }
}

/**
 * Run once when the app loads, wherever the user lands. If the URL is a
 * Spotify sign-in return (?code= or ?error=), it removes those parameters from
 * the address bar, starts the token exchange and returns the reader session the
 * user left from (or null), so the app can reopen that room. The music panel is
 * opened there by shouldOpenMusic().
 */
export function handleSpotifyRedirect() {
  const url   = new URL(window.location.href);
  const code  = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  const state = url.searchParams.get("state");
  if (!code && !error) return null;

  const verifier = ls.get(K_VERIFIER);
  const expected = ls.get(K_STATE);
  let ret = null;
  try { ret = JSON.parse(ls.get(K_RETURN) || "null"); } catch { ret = null; /* corrupt: no room to return to */ }
  if (!verifier && !ret) return null; // not a sign-in we started

  ["code", "state", "error"].forEach(k => url.searchParams.delete(k));
  window.history.replaceState({}, "", url.pathname + url.search + url.hash);
  [K_VERIFIER, K_STATE, K_RETURN].forEach(ls.remove);

  const returnTo = ret && Date.now() - (ret.at || 0) < RETURN_MAX_AGE ? ret.session : null;
  if (returnTo?.roomId) ss.set(K_OPEN_MUSIC, returnTo.roomId);

  if (error) {
    setAuth({ error: error === "access_denied" ? "Spotify sign-in was cancelled." : `Spotify sign-in failed (${error}).` });
  } else if (!verifier || !expected || state !== expected) {
    setAuth({ error: "Spotify sign-in could not be completed. Try again." });
  } else {
    exchangeCode(code, verifier);
  }
  return returnTo;
}

/** True right after a Spotify sign-in that started in this room. */
export const shouldOpenMusic = (roomId) => !!roomId && ss.get(K_OPEN_MUSIC) === roomId;
export const clearOpenMusic  = () => ss.remove(K_OPEN_MUSIC);

// ─── Playlists and search ─────────────────────────────────────────────────────
// Two sections: Spotify-curated mixes found by name ("Made for you") and the
// user's own playlists (/me/playlists, all pages). Since Nov 2024 Spotify can
// hide its own algorithmic and editorial playlists from apps in Development
// Mode; remove any term here that returns nothing or won't play.
const CURATED_TERMS = [
  "Daily Mix 1", "Daily Mix 2", "Daily Mix 3",
  "daylist", "DJ", "Discover Weekly", "Release Radar", "On Repeat", "Repeat Rewind", "Your Top Songs",
];
const CURATED_ORDER = [
  "daily mix", "daylist", " dj", "discover weekly", "release radar",
  "on repeat", "repeat rewind", "your top songs",
];
// sessionStorage: curated search results, so the searches run once per session.
const K_CURATED = "sp_curated";

const isSpotifyOwned = (pl) =>
  pl?.owner?.id === "spotify" || pl?.owner?.display_name?.toLowerCase() === "spotify";

function curatedRank(pl) {
  const i = CURATED_ORDER.findIndex(k => (pl.name || "").toLowerCase().includes(k));
  return i === -1 ? CURATED_ORDER.length : i;
}

/** The user's own playlists, all pages. Null entries are dropped. */
async function fetchOwnPlaylists() {
  const all = [];
  let url   = "/me/playlists?limit=50";
  let pages = 0;
  while (url && pages < 10) {
    const data = await spotifyFetch(url);
    all.push(...(data?.items || []).filter(pl => pl?.id));
    url = data?.next || null;
    pages++;
  }
  return all;
}

/**
 * Spotify-owned playlists for each curated term, one search at a time. A 429
 * (rate limited) stops the remaining searches; what loaded so far is kept but
 * not cached, so the next session tries again. A complete run is cached in
 * sessionStorage and reused, also when the music panel is reopened.
 */
async function fetchCuratedPlaylists() {
  try {
    const cached = JSON.parse(ss.get(K_CURATED) || "null");
    if (Array.isArray(cached)) return cached;
  } catch { /* corrupt cache: search again */ }

  const found = [];
  const seen  = new Set();
  for (const term of CURATED_TERMS) {
    let data;
    try {
      // limit max is 10 since Feb 2026; 5 is the default.
      data = await spotifyFetch(`/search?q=${encodeURIComponent(term)}&type=playlist&limit=5`);
    } catch (e) {
      if (e.status === 429) return found; // rate limited: stop, show what we have
      console.warn(`Curated search "${term}":`, e);
      continue;
    }
    for (const pl of (data?.playlists?.items || [])) {
      if (!pl?.id || !isSpotifyOwned(pl) || seen.has(pl.id)) continue; // drops null entries
      seen.add(pl.id);
      found.push(pl);
    }
  }
  found.sort((a, b) => curatedRank(a) - curatedRank(b) || (a.name || "").localeCompare(b.name || ""));
  ss.set(K_CURATED, JSON.stringify(found));
  return found;
}

/** Song search (no extra scope needed). */
export async function searchTracks(q) {
  const data = await spotifyFetch(`/search?q=${encodeURIComponent(q)}&type=track&limit=10`);
  return (data?.tracks?.items || []).filter(Boolean);
}

/** Number of tracks in a playlist object. `tracks` was renamed `items` in Feb 2026. */
export const playlistTrackCount = (pl) => (pl?.items ?? pl?.tracks)?.total ?? 0;

/**
 * Up to `max` songs of a playlist, in order (GET /playlists/{id}/items, which
 * replaced /tracks in Feb 2026; each entry's song is in `item`, older
 * responses used `track`). Episodes and local files are skipped.
 */
export async function fetchPlaylistTracks(playlistId, max = QUEUE_MAX) {
  const tracks = [];
  let url = `/playlists/${encodeURIComponent(playlistId)}/items?limit=100`;
  try {
    while (url && tracks.length < max) {
      const data = await spotifyFetch(url);
      for (const entry of (data?.items || [])) {
        const t = entry?.item ?? entry?.track;
        if (t?.type === "track" && t.uri && !entry.is_local && !t.is_local) tracks.push(t);
      }
      url = data?.next || null;
    }
  } catch (e) {
    if (e.status === 403 || e.status === 404) {
      const err = new Error("Spotify doesn't let apps read the songs in this playlist.");
      err.status = e.status;
      throw err;
    }
    throw e;
  }
  return tracks.slice(0, max);
}

// ─── The Jam: one shared queue ────────────────────────────────────────────────
// rooms/{roomId}/music/state (written only through updateMusicState, in a
// transaction):
//   queue        up to 100 songs { id, uri, name, artist, albumArt, durationMs, addedBy }
//   currentId    the queue entry playing now (null: nothing, or the queue ran out)
//   positionMs   its position at updatedAt (server time)
//   isPlaying, controllerId, updatedAt
//   ambience     the shared reading sound ("rain", "cafe", "fireplace" or null)
// Songs before the current one are the history ("previous" goes back into it);
// songs after it are "Up next". Every device plays only the current song, with
// uris: [uri], at the synced position: never Spotify's own queue or a playlist
// context. The controller (whoever pressed a control last) moves on when a song
// ends; if it doesn't within 3 s, another reader takes over.

export const QUEUE_MAX = 100;
const RESTART_MS   = 3_000; // "previous" past this point restarts the song
const END_GRACE_MS = 1_500; // the controller moves on this long after a song's end
const TAKEOVER_MS  = 3_000; // ...anyone else this long after it, if nothing changed
const ENDING_MS    = 800;   // closer than this to the end: don't start the song

export const currentEntry = (jam) => jam?.queue?.find(e => e.id === jam.currentId) || null;

/** Songs after the current one. Empty when nothing is current. */
export function upNext(jam) {
  const q = jam?.queue || [];
  const i = q.findIndex(e => e.id === jam?.currentId);
  return i === -1 ? [] : q.slice(i + 1);
}

/** A queue entry from a Spotify track object. */
function entryFor(t, addedBy) {
  const images = t.album?.images || [];
  return {
    id:         randomString(12),
    uri:        t.uri,
    name:       t.name || "",
    artist:     t.artists?.map(a => a.name).join(", ") || "",
    albumArt:   (images[1] || images[0])?.url || "", // ~300 px
    durationMs: Math.round(t.duration_ms || 0),
    addedBy,
  };
}

/**
 * Time passed since the doc's position was taken, in ms (not clamped).
 * Never compares the server's updatedAt with this device's raw clock:
 * - with a server clock estimate (see Db.js): serverNow() - updatedAt;
 * - without one, for a position that arrived live: the time since it arrived;
 * - without one, for the position that was already there when I subscribed:
 *   unknown (null).
 */
function rawElapsed(d) {
  if (!d.isPlaying) return 0;
  if (hasServerClock() && d.updatedAtMs) return Math.max(0, serverNow() - d.updatedAtMs);
  if (d.live) return Math.max(0, Date.now() - d.receivedAt);
  return null;
}

/** Where the current song is now, in ms (clamped to its length), or null if unknown. */
function positionOrNull(d) {
  const cur = currentEntry(d);
  if (!cur) return 0;
  const el = rawElapsed(d);
  if (el === null) return null;
  return Math.min((d.positionMs || 0) + el, cur.durationMs || Infinity);
}

/** The current song's position now, in ms, for display. */
export const jamPosition = (d) => positionOrNull(d) ?? (d?.positionMs || 0);

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Same track, allowing for relinking (the SDK may play a regional copy).
const sameTrack = (t, uri) => !!t && (t.uri === uri || t.linked_from?.uri === uri);

const playOn = (device, body) => spotifyFetch(`/me/player/play?device_id=${device}`, {
  method: "PUT", body: JSON.stringify(body),
});

function premiumMessage(e) {
  return e?.reason === "PREMIUM_REQUIRED" || (e?.status === 403 && /premium/i.test(e.message || ""))
    ? "Spotify Premium is needed to play music here"
    : null;
}

// Pure changes to a Jam (j: the doc read in the transaction; me: my user id).
// Each returns the fields to write, or null for no change.
function indexOfCurrent(j) { return j.queue.findIndex(e => e.id === j.currentId); }

function nextPatch(j, me) {
  const next = j.queue[indexOfCurrent(j) + 1];
  if (indexOfCurrent(j) === -1 || !next) {
    return { currentId: null, positionMs: 0, isPlaying: false, controllerId: me };
  }
  return { currentId: next.id, positionMs: 0, isPlaying: true, controllerId: me };
}

/** Make room for `count` songs by dropping played ones (history) from the front. */
function withRoomFor(j, count) {
  const queue = [...j.queue];
  let history = indexOfCurrent(j) === -1 ? queue.length : indexOfCurrent(j);
  while (queue.length + count > QUEUE_MAX && history > 0) { queue.shift(); history--; }
  return queue;
}

// ─── useSpotify ───────────────────────────────────────────────────────────────
// Mounted once per room by ReaderPage, so the player keeps playing while the
// Jam panel is closed. It disconnects only when the reader leaves the room
// (unmount) or disconnects Spotify (logout). The Jam doc is followed by every
// reader, with or without Spotify.
export function useSpotify({ roomId, myUserId, session }) {
  const authState = useSyncExternalStore(subscribeAuth, getAuth);
  const signedIn  = !!authState.token;

  const [sdkReady,     setSdkReady]     = useState(() => !!window.Spotify);
  const [deviceId,     setDeviceId]     = useState(null);
  const [notReady,     setNotReady]     = useState(false);
  const [playerState,  setPlayerState]  = useState(null);
  const [playerError,  setPlayerError]  = useState(null);
  const [jam,          setJam]          = useState(null);
  const [own,          setOwn]          = useState({ loaded: false, items: [], error: null });
  const [curated,      setCurated]      = useState([]);

  const playerRef    = useRef(null);
  const deviceIdRef  = useRef(null);
  const latestDocRef = useRef(null);
  const applySeq     = useRef(0);
  const modesSetRef  = useRef(null); // the device shuffle/repeat were turned off on

  // ── Make my player match the Jam doc ───────────────────────────────────────
  const applyJam = useCallback(async (d) => {
    const device = deviceIdRef.current;
    const player = playerRef.current;
    if (!device || !player || !d) return;
    const seq   = ++applySeq.current;
    const stale = () => seq !== applySeq.current; // a newer doc arrived meanwhile
    const cur   = currentEntry(d);

    try {
      if (!cur || !d.isPlaying) {
        const local = await player.getCurrentState();
        if (!stale() && local && !local.paused) await player.pause();
        return;
      }
      // A position written before this page opened needs the server clock
      // estimate; the room-open stamp usually gives one within a second. Wait
      // up to 5 s, then follow from the written position rather than not at all.
      for (let i = 0; i < 20 && positionOrNull(d) === null; i++) {
        await sleep(250);
        if (stale()) return;
      }
      // Recomputed just before each use, so time spent in API calls is included.
      const target = () => Math.round(jamPosition(d));
      if (cur.durationMs && target() > cur.durationMs - ENDING_MS) return; // ending: the next song follows

      const local = await player.getCurrentState();
      if (stale()) return;
      if (sameTrack(local?.track_window?.current_track, cur.uri)) {
        if (Math.abs((local.position || 0) - target()) > DRIFT_MS) await player.seek(target());
        if (local.paused) await player.resume();
        return;
      }
      await playOn(device, { uris: [cur.uri], position_ms: target() });
      if (stale() || modesSetRef.current === device) return;
      // Only one song is ever handed to Spotify, but make sure it neither
      // repeats nor shuffles into something else.
      modesSetRef.current = device;
      await spotifyFetch(`/me/player/shuffle?state=false&device_id=${device}`, { method: "PUT" });
      await spotifyFetch(`/me/player/repeat?state=off&device_id=${device}`, { method: "PUT" });
    } catch (e) {
      setPlayerError(premiumMessage(e) || "Couldn't play the Jam: " + e.message);
    }
  }, []);

  // ── Load the Web Playback SDK ──────────────────────────────────────────────
  useEffect(() => {
    if (!signedIn || sdkReady) return;
    const onReady = () => setSdkReady(true);
    window.onSpotifyWebPlaybackSDKReady = onReady;
    if (window.Spotify) { Promise.resolve().then(onReady); return; }
    if (!document.getElementById("spotify-sdk")) {
      const s = document.createElement("script");
      s.id = "spotify-sdk"; s.src = "https://sdk.scdn.co/spotify-player.js";
      document.head.appendChild(s);
    }
  }, [signedIn, sdkReady]);

  // ── The player: one per room visit ─────────────────────────────────────────
  // Depends on signedIn, not on the token, so a token refresh never restarts it.
  useEffect(() => {
    if (!sdkReady || !signedIn) return;

    const p = new window.Spotify.Player({
      name: "PageTurn 📚",
      // Called on connect and whenever the SDK needs a fresh token.
      getOAuthToken: cb => {
        getValidToken().then(cb).catch(e => console.warn("Spotify token:", e));
      },
      volume: 0.6,
    });

    p.addListener("ready", ({ device_id }) => {
      deviceIdRef.current = device_id;
      setDeviceId(device_id);
      setNotReady(false);
      setPlayerError(null);
      applyJam(latestDocRef.current); // join in with whatever the Jam is playing
    });
    p.addListener("not_ready", () => {
      deviceIdRef.current = null;
      setDeviceId(null);
      setNotReady(true);
    });
    p.addListener("player_state_changed", (s) => setPlayerState(s || null));
    p.addListener("initialization_error", ({ message }) => setPlayerError("This browser can't play Spotify here: " + message));
    p.addListener("authentication_error", () => {
      // The token was refused: refresh once and reconnect. If that fails the
      // session is cleared and the panel shows "Reconnect Spotify".
      refreshToken().then(() => p.connect()).catch(e => console.warn("Spotify auth:", e));
    });
    p.addListener("account_error", () => setPlayerError("Spotify Premium is needed to play music here"));
    p.addListener("playback_error", ({ message }) => console.warn("Spotify playback:", message));

    p.connect();
    playerRef.current = p;
    return () => {
      p.disconnect();
      if (playerRef.current === p) playerRef.current = null;
      deviceIdRef.current = null;
      modesSetRef.current = null;
    };
  }, [sdkReady, signedIn, applyJam]);

  // ── Playlists: own ones each room visit, curated ones once per session ─────
  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    fetchOwnPlaylists()
      .then(items => { if (alive) setOwn({ loaded: true, items, error: null }); })
      .catch(e   => { if (alive) setOwn({ loaded: true, items: [], error: "Couldn't load your playlists: " + e.message }); });
    fetchCuratedPlaylists()
      .then(items => { if (alive) setCurated(items); })
      .catch(e   => console.warn("Curated playlists:", e));
    return () => { alive = false; };
  }, [signedIn]);

  // Spotify-owned playlists the user follows join "Made for you". Empty
  // sections are left out.
  const playlistSections = useMemo(() => {
    const curatedIds = new Set(curated.map(pl => pl.id));
    const madeForYou = [...curated, ...own.items.filter(pl => isSpotifyOwned(pl) && !curatedIds.has(pl.id))];
    const yours      = own.items.filter(pl => !isSpotifyOwned(pl));
    return [
      { title: "Made for you",   items: madeForYou },
      { title: "Your playlists", items: yours },
    ].filter(sec => sec.items.length > 0);
  }, [curated, own.items]);

  // ── The Jam doc ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!roomId) return;
    return subscribeMusicState(roomId, (data, isFirst) => {
      const prev = latestDocRef.current;
      // live / receivedAt belong to the position: a change that keeps
      // updatedAt (a song added, ambience) keeps them too.
      const samePosition = !!prev && prev.updatedAtMs === data.updatedAtMs;
      const d = {
        ...jamFrom(data),
        updatedAtMs: data.updatedAtMs,
        live:        samePosition ? prev.live : !isFirst,
        receivedAt:  samePosition ? prev.receivedAt : Date.now(),
        version:     (prev?.version ?? 0) + 1,
      };
      latestDocRef.current = d;
      setJam(d);
      applyJam(d);
    });
  }, [roomId, applyJam]);

  // ── Changes, each in a transaction ─────────────────────────────────────────
  const change = useCallback(async (fn) => {
    if (!roomId) return false;
    try {
      return await updateMusicState(roomId, fn);
    } catch (e) {
      setPlayerError("Couldn't update the Jam: " + e.message);
      return false;
    }
  }, [roomId]);

  // The current position of the doc read in a transaction. If it is the doc
  // this page already has, use that (it knows when the position arrived).
  const positionIn = useCallback((j) => {
    const latest = latestDocRef.current;
    if (latest && latest.updatedAtMs === j.updatedAtMs && latest.currentId === j.currentId) return Math.round(jamPosition(latest));
    const cur = currentEntry(j);
    const el  = j.isPlaying && hasServerClock() && j.updatedAtMs ? Math.max(0, serverNow() - j.updatedAtMs) : 0;
    return Math.round(Math.min((j.positionMs || 0) + el, cur?.durationMs || Infinity));
  }, []);

  // ── The end of a song ──────────────────────────────────────────────────────
  // Timed from the doc, so every reader agrees on when the song ends. Moving on
  // only happens if the doc is still the one the timer was set for, so two
  // readers never skip two songs.
  useEffect(() => {
    const d = jam;
    const cur = currentEntry(d);
    if (!roomId || !d?.isPlaying || !cur?.durationMs) return;
    const amController = d.controllerId === myUserId;
    if (!amController && !signedIn) return; // a reader without Spotify never takes over
    const wait = amController ? END_GRACE_MS : TAKEOVER_MS;
    let timer;
    const check = () => {
      const el = rawElapsed(d);
      const remaining = el === null ? 1000 : cur.durationMs - ((d.positionMs || 0) + el) + wait;
      if (el === null || remaining > 0) { timer = setTimeout(check, Math.min(Math.max(remaining, 250), 30_000)); return; }
      if (latestDocRef.current?.version !== d.version) return;
      updateMusicState(roomId, (j) =>
        j.currentId === d.currentId && j.updatedAtMs === d.updatedAtMs && j.isPlaying ? nextPatch(j, myUserId) : null,
      ).catch(e => console.warn("Jam: moving to the next song:", e));
    };
    check();
    return () => clearTimeout(timer);
  }, [jam, roomId, myUserId, signedIn]);

  // ── Controls (any reader with Spotify) ─────────────────────────────────────
  /** Add songs to the end. Resolves to how many were added (fewer when the queue is full). */
  const addTracks = useCallback(async (tracks) => {
    let added = 0;
    await change((j) => {
      const queue = withRoomFor(j, tracks.length);
      const entries = tracks.slice(0, Math.max(0, QUEUE_MAX - queue.length)).map(t => entryFor(t, myUserId));
      added = entries.length;
      if (!added) return null;
      const patch = { queue: [...queue, ...entries] };
      // Nothing playing: the first new song starts the Jam.
      if (!currentEntry({ ...j, queue: patch.queue })) {
        Object.assign(patch, { currentId: entries[0].id, positionMs: 0, isPlaying: true, controllerId: myUserId });
      }
      return patch;
    });
    return added;
  }, [change, myUserId]);

  /** Play a song now: it goes right after the current one and starts. */
  const playNow = useCallback((track) => change((j) => {
    const queue = withRoomFor(j, 1);
    const at = queue.findIndex(e => e.id === j.currentId);
    let pos = at === -1 ? queue.length : at + 1;
    if (queue.length >= QUEUE_MAX) {
      // Full of songs still to come: the new one takes the current song's place.
      if (at === -1) return null;
      queue.splice(at, 1);
      pos = at;
    }
    const entry = entryFor(track, myUserId);
    queue.splice(pos, 0, entry);
    return { queue, currentId: entry.id, positionMs: 0, isPlaying: true, controllerId: myUserId };
  }), [change, myUserId]);

  const togglePlay = useCallback(() => change((j) => {
    if (!currentEntry(j)) return null;
    return { isPlaying: !j.isPlaying, positionMs: positionIn(j), controllerId: myUserId };
  }), [change, myUserId, positionIn]);

  const nextTrack = useCallback(() => change((j) => (currentEntry(j) ? nextPatch(j, myUserId) : null)), [change, myUserId]);

  const prevTrack = useCallback(() => change((j) => {
    const i = indexOfCurrent(j);
    if (i === -1) {
      // The queue ran out: go back to its last song.
      const last = j.queue[j.queue.length - 1];
      return last ? { currentId: last.id, positionMs: 0, isPlaying: true, controllerId: myUserId } : null;
    }
    if (positionIn(j) > RESTART_MS || i === 0) return { positionMs: 0, controllerId: myUserId };
    return { currentId: j.queue[i - 1].id, positionMs: 0, isPlaying: true, controllerId: myUserId };
  }), [change, myUserId, positionIn]);

  const seek = useCallback((ms) => change((j) => {
    const cur = currentEntry(j);
    if (!cur) return null;
    return { positionMs: Math.round(Math.min(Math.max(0, ms), cur.durationMs || ms)), controllerId: myUserId };
  }), [change, myUserId]);

  /** Move a song in Up next one place up (-1) or down (+1). */
  const moveSong = useCallback((id, dir) => change((j) => {
    const cur = indexOfCurrent(j);
    const i = j.queue.findIndex(e => e.id === id);
    const k = i + dir;
    if (cur === -1 || i <= cur || k <= cur || k >= j.queue.length) return null;
    const queue = [...j.queue];
    [queue[i], queue[k]] = [queue[k], queue[i]];
    return { queue };
  }), [change]);

  /** Remove a song. Removing the current song moves on to the next. */
  const removeSong = useCallback((id) => change((j) => {
    const i = j.queue.findIndex(e => e.id === id);
    if (i === -1) return null;
    const queue = j.queue.filter(e => e.id !== id);
    if (id !== j.currentId) return { queue };
    return { ...nextPatch(j, myUserId), queue };
  }), [change, myUserId]);

  /** Clear Up next and the history; the song playing now stays. */
  const clearQueue = useCallback(() => change((j) => {
    const cur = currentEntry(j);
    const queue = cur ? [cur] : [];
    return queue.length === j.queue.length ? null : { queue };
  }), [change]);

  /** The shared reading sound; choosing the one already on turns it off. */
  const setAmbience = useCallback((name) => change((j) => ({ ambience: j.ambience === name ? null : name })), [change]);

  const setVolume = useCallback((v) => { playerRef.current?.setVolume(v); }, []);

  const login  = useCallback(() => loginToSpotify(session), [session]);
  const logout = useCallback(() => {
    endSession({ expired: false }); // the player effect disconnects
    setDeviceId(null);
    setPlayerState(null);
    setPlayerError(null);
    setOwn({ loaded: false, items: [], error: null });
    setCurated([]);
  }, []);
  const clearError = useCallback(() => {
    setPlayerError(null);
    if (authState.error) setAuth({ error: null });
  }, [authState.error]);

  const activeDevice = signedIn ? deviceId : null;
  return {
    clientIdSet:      !!SPOTIFY_CLIENT_ID,
    signedIn,
    needsReconnect:   authState.needsReconnect,
    connecting:       authState.connecting || (signedIn && !activeDevice && !notReady && !playerError),
    error:            authState.error || playerError,
    clearError,
    deviceId:         activeDevice,
    playerState:      signedIn ? playerState : null,
    jam,
    playlistSections,
    playlistsError:   own.error,
    loadingPlaylists: signedIn && !own.loaded,
    login, logout,
    addTracks, playNow, togglePlay, nextTrack, prevTrack, seek, moveSong, removeSong, clearQueue,
    setAmbience, setVolume,
  };
}
