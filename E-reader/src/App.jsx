// src/App.jsx
import { useState, useCallback, useMemo, lazy, Suspense } from "react";
import { useAuth } from "./UseAuth";
import AuthScreen  from "./screens/AuthScreen";
import HomePage    from "./screens/Homepage";
import ProfilePage from "./screens/ProfilePage";
import { handleSpotifyRedirect } from "./Usespotify";
import { AppContext } from "./AppContext";
import { takeInviteFromUrl, getPendingInvite, clearPendingInvite } from "./invite";

// The reader (and pdf.js, which it loads itself) is a separate chunk, fetched
// when a room is opened. If that fetch fails, show a Reload screen instead of
// a blank page.
const ReaderPage = lazy(() => import("./screens/ReadPage").catch(() => ({ default: ReaderLoadError })));

function ReaderLoadError() {
  return (
    <div role="alert" style={{ minHeight:"100vh", display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:"1rem", padding:"2rem", textAlign:"center" }}>
      <h1 style={{ fontSize:"1.4rem", fontWeight:700, color:"var(--ink)" }}>Couldn't open the reader</h1>
      <p style={{ color:"var(--ink-faint)", fontSize:"0.9rem" }}>Check your connection and try again.</p>
      <button onClick={() => window.location.reload()} style={{ color:"#fff", background:"var(--amber)", fontWeight:600, borderRadius:100, padding:"0.6rem 1.5rem", cursor:"pointer" }}>
        Reload
      </button>
    </div>
  );
}

function Splash() {
  return (
    <div style={{ minHeight:"100vh", background:"var(--paper)", display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:"1rem" }}>
      <h1 style={{ fontFamily:"'Lora', serif", fontSize:"2rem", fontWeight:700, color:"var(--ink)" }}>
        Page<em style={{ fontStyle:"italic", color:"var(--amber)" }}>Turn</em>
      </h1>
      <div style={{ width:28, height:28, border:"3px solid var(--paper-deep)", borderTopColor:"var(--amber)", borderRadius:"50%", animation:"spin 0.8s linear infinite" }} />
    </div>
  );
}

const SESSION_KEY = "pageturn_session";
const PAGE_KEY    = "pageturn_page";

// Back from Spotify sign-in (?code=…): handled once on load, wherever the user
// lands. The exchange runs in the background; the user goes back to the room
// they left (even if Spotify opened a new tab), where the music panel opens.
const spotifyReturn = handleSpotifyRedirect();
if (spotifyReturn?.roomId) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(spotifyReturn));
    sessionStorage.setItem(PAGE_KEY, "reader");
  } catch { /* storage blocked: the app starts on the home screen instead */ }
}

// Invite link (?join=CODE): taken out of the address bar on load and kept until
// used. A fresh invite opens on the home screen, which joins the room (right
// away when signed in, otherwise just after sign-in or sign-up).
const inviteFromUrl = takeInviteFromUrl();

export default function App() {
  const { user, profile, loading, error: authError, retry } = useAuth();

  const [page, setPage] = useState(() => {
    if (inviteFromUrl) return "home";
    try { return sessionStorage.getItem(PAGE_KEY) || "home"; } catch { return "home"; }
  });
  const [session, setSessionState] = useState(() => {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  });

  const [pendingJoin, setPendingJoin] = useState(() => inviteFromUrl || getPendingInvite());
  const consumePendingJoin = useCallback(() => {
    clearPendingInvite();
    setPendingJoin(null);
  }, []);

  // Stable, so screens can list them as effect dependencies.
  const setSession = useCallback((updater) => {
    setSessionState(prev => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(next)); }
      catch { /* storage blocked: the session lasts until this page is closed */ }
      return next;
    });
  }, []);

  const savePage = useCallback((p) => {
    setPage(p);
    try { sessionStorage.setItem(PAGE_KEY, p); }
    catch { /* storage blocked: a reload starts on the home screen */ }
  }, []);

  const navigate = useCallback((to, data = {}) => {
    if (data.session) setSession(s => ({ ...s, ...data.session }));
    savePage(to);
  }, [setSession, savePage]);

  // In the reader, the session always carries the signed-in user's current id,
  // name and colour (derived here, so a profile change shows at once without
  // an effect copying it into state).
  const readerSession = useMemo(() => {
    if (page !== "reader" || !session || !user) return session;
    return {
      ...session,
      userId: user.uid,
      name:   profile?.displayName || user.displayName || session.name || "Reader",
      color:  profile?.color       || session.color    || "#c2783a",
    };
  }, [page, session, user, profile?.displayName, profile?.color]);

  if (loading) return <Splash />;

  if (authError) {
    return (
      <div style={{ minHeight:"100vh", background:"var(--paper)", display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:"1rem", padding:"2rem", textAlign:"center", fontFamily:"'Lora', Georgia, serif" }}>
        <h1 style={{ fontSize:"1.4rem", fontWeight:700, color:"var(--ink)" }}>Couldn't load your profile</h1>
        <p style={{ color:"var(--ink-faint)", fontSize:"0.9rem" }}>Check your connection and try again.</p>
        <button onClick={retry} style={{ color:"#fff", background:"var(--amber)", fontWeight:600, borderRadius:100, padding:"0.6rem 1.5rem", cursor:"pointer" }}>
          Retry
        </button>
      </div>
    );
  }

  if (!user) return <AuthScreen pendingRoomCode={pendingJoin} />;

  const authedNavigate = (to, data = {}) => {
    if (data.session) {
      data.session.userId = user.uid;
      data.session.name   = profile?.displayName || user.displayName || "Reader";
      data.session.color  = profile?.color       || "#c2783a";
    }
    if (to === "home") {
      try { sessionStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(PAGE_KEY); }
      catch { /* storage blocked: nothing stored to clear */ }
      setSessionState(null);
      savePage("home");
      return;
    }
    navigate(to, data);
  };

  return (
    <AppContext.Provider value={{ page, session: readerSession, setSession, navigate: authedNavigate, user, profile }}>
      <div style={{ fontFamily: "'Lora', Georgia, serif", minHeight: "100vh" }}>
        {page === "home"    && <HomePage pendingJoinCode={pendingJoin} onPendingJoinUsed={consumePendingJoin} />}
        {page === "reader"  && <Suspense fallback={<Splash />}><ReaderPage /></Suspense>}
        {page === "profile" && <ProfilePage />}
      </div>
    </AppContext.Provider>
  );
}