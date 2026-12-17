// src/Usespotify.js
// Everything Spotify: sign-in (PKCE), tokens and refresh, the Web Playback SDK
// player, and the shared rooms/{roomId}/music/state doc that keeps both readers
// listening to the same thing. ReadPage only renders what useSpotify returns.
import { useState, useEffect, useRef, useCallback, useSyncExternalStore } from "react";
import { saveMusicState, subscribeMusicState } from "./Db";

export const SPOTIFY_CLIENT_ID    = import.meta.env.VITE_SPOTIFY_CLIENT_ID || "";
export const SPOTIFY_REDIRECT_URI = import.meta.env.VITE_SPOTIFY_REDIRECT  || window.location.origin + "/";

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
  [K_TOKEN, K_REFRESH, K_EXPIRES].forEach(ss.remove);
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
// The user's own playlists (/me/playlists, all pages) plus Spotify-curated
// mixes found by name. Since Nov 2024 Spotify can hide its own algorithmic and
// editorial playlists from apps in Development Mode, so some of these searches
// may return nothing; see the Part C report for how to check each one.
const CURATED_TERMS = [
  "Daily Mix 1", "Daily Mix 2", "Daily Mix 3", "Daily Mix 4", "Daily Mix 5", "Daily Mix 6",
  "daylist", "DJ", "Discover Weekly", "Release Radar", "On Repeat", "Repeat Rewind", "Your Top Songs",
];
const CURATED_ORDER = [
  "daily mix", "daylist", " dj", "discover weekly", "release radar",
  "on repeat", "repeat rewind", "your top songs",
];

async function fetchAllPlaylists() {
  const all  = [];
  const seen = new Set();
  const add  = (items) => {
    for (const pl of items || []) {
      if (!pl?.id || seen.has(pl.id)) continue;
      seen.add(pl.id);
      all.push(pl);
    }
  };

  let firstError = null;
  try {
    let url   = "/me/playlists?limit=50";
    let pages = 0;
    while (url && pages < 10) {
      const data = await spotifyFetch(url);
      add(data?.items);
      url = data?.next || null;
      pages++;
    }
  } catch (e) {
    firstError = e;
  }

  await Promise.allSettled(CURATED_TERMS.map(async (term) => {
    // limit max is 10 since Feb 2026; 5 is the default.
    const data = await spotifyFetch(`/search?q=${encodeURIComponent(term)}&type=playlist&limit=5`);
    add((data?.playlists?.items || []).filter(
      pl => pl?.owner?.id === "spotify" || pl?.owner?.display_name?.toLowerCase() === "spotify",
    ));
  }));

  if (all.length === 0 && firstError) throw firstError;

  all.sort((a, b) => {
    const aS = a.owner?.id === "spotify" ? 1 : 0;
    const bS = b.owner?.id === "spotify" ? 1 : 0;
    if (aS !== bS) return bS - aS;
    const aN = (a.name || "").toLowerCase();
    const bN = (b.name || "").toLowerCase();
    const aI = CURATED_ORDER.findIndex(k => aN.includes(k));
    const bI = CURATED_ORDER.findIndex(k => bN.includes(k));
    if (aI !== -1 && bI !== -1) return aI - bI;
    if (aI !== -1) return -1;
    if (bI !== -1) return 1;
    return aN.localeCompare(bN);
  });
  return all;
}

/** Song search (no extra scope needed). */
export async function searchTracks(q) {
  const data = await spotifyFetch(`/search?q=${encodeURIComponent(q)}&type=track&limit=10`);
  return (data?.tracks?.items || []).filter(Boolean);
}

/** Number of tracks in a playlist object. `tracks` was renamed `items` in Feb 2026. */
export const playlistTrackCount = (pl) => (pl?.items ?? pl?.tracks)?.total ?? 0;

// ─── The shared music doc ─────────────────────────────────────────────────────
// rooms/{roomId}/music/state =
//   { contextUri, trackUri, positionMs, isPlaying, controllerId, updatedAt,
//     trackName, artistName, albumArt, albumName, durationMs }
// The last five are display-only, for a reader who isn't connected to Spotify.
// Whoever pressed a control last is the controller. Only the controller writes
// natural changes (next track, end of a song). Everyone else applies the doc.

function docFromState(s, controllerId) {
  const t = s?.track_window?.current_track;
  if (!t?.uri) return null;
  return {
    contextUri:   s.context?.uri || null,
    trackUri:     t.uri,
    positionMs:   Math.round(s.position || 0),
    isPlaying:    !s.paused,
    controllerId,
    trackName:    t.name || "",
    artistName:   t.artists?.map(a => a.name).join(", ") || "",
    albumArt:     t.album?.images?.[0]?.url || "",
    albumName:    t.album?.name || "",
    durationMs:   Math.round(s.duration || 0),
  };
}

const playOn = (device, body) => spotifyFetch(`/me/player/play?device_id=${device}`, {
  method: "PUT", body: JSON.stringify(body),
});

// Same track, allowing for relinking (the SDK may play a regional copy).
const sameTrack = (t, uri) => !!t && (t.uri === uri || t.linked_from?.uri === uri);

function premiumMessage(e) {
  return e?.reason === "PREMIUM_REQUIRED" || (e?.status === 403 && /premium/i.test(e.message || ""))
    ? "Spotify Premium is needed to play music here"
    : null;
}

// ─── useSpotify ───────────────────────────────────────────────────────────────
// Mounted once per room by ReaderPage, so the player keeps playing while the
// music panel is closed. It disconnects only when the reader leaves the room
// (unmount) or disconnects Spotify (logout).
export function useSpotify({ roomId, myUserId, session }) {
  const authState = useSyncExternalStore(subscribeAuth, getAuth);
  const signedIn  = !!authState.token;

  const [sdkReady,     setSdkReady]     = useState(() => !!window.Spotify);
  const [deviceId,     setDeviceId]     = useState(null);
  const [notReady,     setNotReady]     = useState(false);
  const [playerState,  setPlayerState]  = useState(null);
  const [playerError,  setPlayerError]  = useState(null);
  const [musicSync,    setMusicSync]    = useState(null);
  const [lists,        setLists]        = useState({ loaded: false, items: [], error: null });

  const playerRef     = useRef(null);
  const deviceIdRef   = useRef(null);
  const controllerRef = useRef(null); // controllerId of the latest music doc (or me, right after a press)
  const latestDocRef  = useRef(null);
  const lastSentRef   = useRef(null); // { doc, at }
  const applySeq      = useRef(0);

  const write = useCallback((doc) => {
    if (!doc || !roomId) return;
    lastSentRef.current = { doc, at: Date.now() };
    saveMusicState(roomId, doc).catch(e => console.warn("Music sync write:", e));
  }, [roomId]);

  // ── Apply the other reader's doc to my player ──────────────────────────────
  const applyRemote = useCallback(async (d, { initial = false } = {}) => {
    const device = deviceIdRef.current;
    const player = playerRef.current;
    if (!device || !player || !d?.trackUri || !d.controllerId) return;
    if (initial && !d.isPlaying) return; // don't load a paused song just because I connected
    const seq     = ++applySeq.current;
    const elapsed = d.isPlaying && d.updatedAtMs ? Math.max(0, Date.now() - d.updatedAtMs) : 0;
    const target  = Math.max(0, (d.positionMs || 0) + elapsed);
    const stale   = () => seq !== applySeq.current; // a newer doc arrived meanwhile

    try {
      const local = await player.getCurrentState();
      if (stale()) return;
      if (sameTrack(local?.track_window?.current_track, d.trackUri)) {
        if (Math.abs((local.position || 0) - target) > DRIFT_MS) await player.seek(target);
        if (local.paused && d.isPlaying) await player.resume();
        if (!local.paused && !d.isPlaying) await player.pause();
        return;
      }

      const play = (body) => playOn(device, body);
      if (d.contextUri) {
        try {
          await play({ context_uri: d.contextUri, offset: { uri: d.trackUri }, position_ms: target });
        } catch (e) {
          if (premiumMessage(e)) throw e;
          // The track isn't in that context for me (e.g. a regional copy): play it alone.
          await play({ uris: [d.trackUri], position_ms: target });
        }
      } else {
        await play({ uris: [d.trackUri], position_ms: target });
      }
      if (stale()) return;
      // Shuffle off, so my player's natural next track matches the controller's.
      await spotifyFetch(`/me/player/shuffle?state=false&device_id=${device}`, { method: "PUT" });
      if (!d.isPlaying) await player.pause();
    } catch (e) {
      setPlayerError(premiumMessage(e) || "Couldn't follow your partner's music: " + e.message);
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
      // Join in: follow what my partner is playing right now.
      if (latestDocRef.current?.controllerId !== myUserId) applyRemote(latestDocRef.current, { initial: true });
    });
    p.addListener("not_ready", () => {
      deviceIdRef.current = null;
      setDeviceId(null);
      setNotReady(true);
    });
    p.addListener("player_state_changed", (s) => {
      setPlayerState(s || null);
      if (!s || controllerRef.current !== myUserId) return;
      // I'm the controller: publish natural changes (next song, pause from the OS, …).
      const next = docFromState(s, myUserId);
      const last = lastSentRef.current;
      if (!next) return;
      const expected = last
        ? last.doc.positionMs + (last.doc.isPlaying ? Date.now() - last.at : 0)
        : 0;
      const changed = !last
        || last.doc.trackUri   !== next.trackUri
        || last.doc.isPlaying  !== next.isPlaying
        || last.doc.contextUri !== next.contextUri
        || Math.abs(expected - next.positionMs) > DRIFT_MS;
      if (changed) write(next);
    });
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
    };
  }, [sdkReady, signedIn, myUserId, applyRemote, write]);

  // ── Playlists, loaded once per sign-in ─────────────────────────────────────
  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    fetchAllPlaylists()
      .then(items => { if (alive) setLists({ loaded: true, items, error: null }); })
      .catch(e   => { if (alive) setLists({ loaded: true, items: [], error: "Couldn't load your playlists: " + e.message }); });
    return () => { alive = false; };
  }, [signedIn]);

  // ── The shared music doc ───────────────────────────────────────────────────
  useEffect(() => {
    if (!roomId) return;
    return subscribeMusicState(roomId, (d) => {
      latestDocRef.current  = d;
      controllerRef.current = d.controllerId || null;
      setMusicSync(d);
      if (d.controllerId && d.controllerId !== myUserId) applyRemote(d); // ignore my own writes
    });
  }, [roomId, myUserId, applyRemote]);

  // ── Controls: pressing one makes me the controller and writes the doc ──────
  const runControl = useCallback(async (action) => {
    const player = playerRef.current;
    const device = deviceIdRef.current;
    if (!player || !device) {
      setPlayerError("Spotify isn't ready in this tab yet. Wait a moment and try again.");
      return;
    }
    controllerRef.current = myUserId;
    applySeq.current++; // cancel any half-applied remote change
    try {
      await action(player, device);
    } catch (e) {
      setPlayerError(premiumMessage(e) || "Spotify: " + e.message);
      return;
    }
    // Give the player a moment to reach the new state, then publish it.
    await new Promise(r => setTimeout(r, 500));
    const s = await playerRef.current?.getCurrentState();
    write(docFromState(s, myUserId));
  }, [myUserId, write]);

  const playPlaylist = useCallback((contextUri) => runControl((_, dev) => playOn(dev, { context_uri: contextUri })), [runControl]);
  const playTrack    = useCallback((trackUri)   => runControl((_, dev) => playOn(dev, { uris: [trackUri] })), [runControl]);
  const togglePlay   = useCallback(() => runControl(p => p.togglePlay()),    [runControl]);
  const nextTrack    = useCallback(() => runControl(p => p.nextTrack()),     [runControl]);
  const prevTrack    = useCallback(() => runControl(p => p.previousTrack()), [runControl]);
  const seek         = useCallback((ms) => runControl(p => p.seek(ms)),      [runControl]);
  const setVolume    = useCallback((v) => { playerRef.current?.setVolume(v); }, []);

  const login  = useCallback(() => loginToSpotify(session), [session]);
  const logout = useCallback(() => {
    endSession({ expired: false }); // the player effect disconnects
    setDeviceId(null);
    setPlayerState(null);
    setPlayerError(null);
    setLists({ loaded: false, items: [], error: null });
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
    musicSync,
    playlists:        lists.items,
    playlistsError:   lists.error,
    loadingPlaylists: signedIn && !lists.loaded,
    login, logout,
    playPlaylist, playTrack, togglePlay, nextTrack, prevTrack, seek, setVolume,
  };
}
