// src/screens/Homepage.jsx
import { useState, useRef, useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { useApp } from "../AppContext";
import { createRoom, joinRoom, leaveRoom, listMyRooms, getRoom, uploadPdfChunked, setRoomBookUploaded, deleteRoom, chunkCountFor, MAX_PDF_MB } from "../Db";
import { saveCachedBook, pruneCachedBooks } from "../BookCache";
import { CODE_LENGTH, inviteLink, inviteText } from "../invite";
import ConfirmDialog, { EndRoomDialog } from "./ConfirmDialog";

const CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
// Always exactly CODE_LENGTH characters.
const randomId    = () => Array.from(crypto.getRandomValues(new Uint8Array(CODE_LENGTH)))
  .map(b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
const MAX_CODE_ATTEMPTS = 5;

// Browser online/offline state, for the upload screen only.
const subscribeOnline = (onChange) => {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
};
const subscribeNothing = () => () => {};
const getOnline = () => navigator.onLine;
const randomColor = () => ["#c2783a","#6b8f71","#7a6fa0","#b5804a","#4f7fa3","#a05a6b"][Math.floor(Math.random()*6)];

// ─── Shared UI ────────────────────────────────────────────────────────────────
function Label({ children, style }) {
  return (
    <p style={{ fontSize: "0.68rem", fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--ink-faint)", marginBottom: "0.45rem", fontFamily: "'Lora', serif", ...style }}>{children}</p>
  );
}

function Card({ children, style, className }) {
  return (
    <div className={className} style={{ background: "#fff", border: "1px solid var(--paper-deep)", borderRadius: "var(--radius-lg)", boxShadow: "var(--shadow-md)", ...style }}>
      {children}
    </div>
  );
}

function PrimaryButton({ children, onClick, disabled, loading, style }) {
  return (
    <button onClick={onClick} disabled={disabled || loading} style={{
      padding: "0.85rem 2rem",
      background: disabled || loading ? "var(--paper-deep)" : "linear-gradient(135deg, #c2783a 0%, #e8a060 100%)",
      color: disabled || loading ? "var(--ink-faint)" : "#fff",
      borderRadius: "var(--radius-md)", fontSize: "0.95rem", fontWeight: 600, letterSpacing: "0.02em",
      boxShadow: disabled || loading ? "none" : "0 4px 20px rgba(194,120,58,0.35)",
      transition: "var(--transition)", display: "flex", alignItems: "center", justifyContent: "center", gap: "0.5rem",
      cursor: disabled || loading ? "not-allowed" : "pointer", width: "100%", border: "none", ...style,
    }}>
      {loading && <span style={{ width: 16, height: 16, border: "2px solid rgba(255,255,255,0.4)", borderTopColor: "#fff", borderRadius: "50%", animation: "spin 0.7s linear infinite", display: "inline-block" }} />}
      {children}
    </button>
  );
}

function GhostButton({ children, onClick, style }) {
  return (
    <button onClick={onClick} style={{
      padding: "0.75rem 1.5rem", border: "1.5px solid var(--paper-deep)",
      borderRadius: "var(--radius-md)", color: "var(--ink-soft)", fontSize: "0.9rem", fontWeight: 500,
      transition: "var(--transition)", display: "flex", alignItems: "center", justifyContent: "center", gap: "0.4rem",
      width: "100%", background: "none", ...style,
    }}
    onMouseOver={e => { e.currentTarget.style.borderColor = "var(--amber)"; e.currentTarget.style.color = "var(--amber)"; }}
    onMouseOut={e => { e.currentTarget.style.borderColor = "var(--paper-deep)"; e.currentTarget.style.color = "var(--ink-soft)"; }}>
      {children}
    </button>
  );
}

function StyledInput({ value, onChange, placeholder, onKeyDown, autoFocus, style, type = "text" }) {
  return (
    <input type={type} value={value} onChange={onChange} placeholder={placeholder}
      onKeyDown={onKeyDown} autoFocus={autoFocus}
      style={{ width: "100%", padding: "0.75rem 1rem", background: "var(--paper)", border: "1.5px solid var(--paper-deep)", borderRadius: "var(--radius-sm)", fontSize: "0.95rem", color: "var(--ink)", transition: "var(--transition)", outline: "none", ...style }}
      onFocus={e => e.target.style.borderColor = "var(--amber)"}
      onBlur={e => e.target.style.borderColor = "var(--paper-deep)"}
    />
  );
}

function StepDots({ current, total = 3 }) {
  return (
    <div style={{ display: "flex", gap: "0.35rem", marginBottom: "2rem" }}>
      {Array.from({ length: total }, (_, i) => (
        <div key={i} style={{ height: 3, flex: 1, borderRadius: 3, background: i < current ? "var(--amber)" : "var(--paper-deep)", transition: "background 0.3s" }} />
      ))}
    </div>
  );
}

// ─── Invite sharing ───────────────────────────────────────────────────────────
// "Share invite" uses the system share sheet where there is one; otherwise it
// shows "Copy link" and "WhatsApp". Also used if the share sheet fails.
const canSystemShare = () => typeof navigator !== "undefined" && typeof navigator.share === "function";

const outlineBtn = {
  padding: "0.7rem 1rem", border: "1.5px solid var(--paper-deep)", borderRadius: "var(--radius-sm)",
  background: "var(--paper)", color: "var(--ink-soft)", fontSize: "0.85rem", cursor: "pointer",
  display: "flex", alignItems: "center", justifyContent: "center", gap: "0.5rem", transition: "var(--transition)",
};
const hoverAmber = {
  onMouseOver: e => { e.currentTarget.style.borderColor = "var(--amber)"; },
  onMouseOut:  e => { e.currentTarget.style.borderColor = "var(--paper-deep)"; },
};

function ShareIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" /><line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
    </svg>
  );
}
function LinkIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}
function MoreIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="5" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="12" cy="19" r="1.8" />
    </svg>
  );
}

function ShareInvite({ roomId, bookTitle, compact = false }) {
  const [fallback, setFallback] = useState(() => !canSystemShare());
  const [copied,   setCopied]   = useState(false);
  const [error,    setError]    = useState("");
  const link = inviteLink(roomId);
  const text = inviteText(bookTitle || "this book", roomId);
  const size = compact ? { padding: "0.45rem 0.8rem", fontSize: "0.78rem" } : {};

  const share = async () => {
    setError("");
    try {
      await navigator.share({ text });
    } catch (e) {
      if (e?.name === "AbortError") return; // the reader closed the share sheet
      setFallback(true);
    }
  };

  const copyLink = async () => {
    setError("");
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError(`Couldn't copy. The link is: ${link}`);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }} onClick={e => e.stopPropagation()}>
      {fallback ? (
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button onClick={copyLink} style={{ ...outlineBtn, ...size, flex: 1 }} {...hoverAmber}>
            <LinkIcon size={compact ? 13 : 15} />
            <span style={{ color: copied ? "var(--sage)" : undefined, fontWeight: copied ? 700 : undefined }}>{copied ? "Copied!" : "Copy link"}</span>
          </button>
          <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer"
            style={{ ...outlineBtn, ...size, flex: 1, textDecoration: "none" }} {...hoverAmber}>
            WhatsApp
          </a>
        </div>
      ) : (
        <button onClick={share} style={{ ...outlineBtn, ...size, color: "var(--amber)", fontWeight: 700 }} {...hoverAmber}>
          <ShareIcon size={compact ? 13 : 15} />
          Share invite
        </button>
      )}
      {error && (
        <div role="alert" style={{ background: "#fdf0ee", border: "1px solid #e8a090", borderRadius: 8, padding: "0.6rem 0.9rem", color: "#c0392b", fontSize: "0.82rem", wordBreak: "break-all" }}>
          ⚠️ {error}
        </div>
      )}
    </div>
  );
}

// ─── My books ─────────────────────────────────────────────────────────────────
const DAY_MS = 24 * 60 * 60 * 1000;
function openedLabel(ms, now) {
  if (!ms) return "Not opened yet";
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  if (ms >= startOfToday) return "Opened today";
  if (ms >= startOfToday - DAY_MS) return "Opened yesterday";
  const days = Math.ceil((startOfToday - ms) / DAY_MS);
  if (days < 7) return `Opened ${days} days ago`;
  return `Opened ${new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: new Date(ms).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric" })}`;
}

function MyBooks({ userId, refreshKey, onRetry, onOpen, onEnd, onLeave }) {
  const requestKey = `${userId}:${refreshKey}`;
  const [result,   setResult]   = useState({ key: null, rooms: [], error: false });
  const [menuFor,  setMenuFor]  = useState(null);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    listMyRooms(userId)
      .then(({ rooms, allIds }) => {
        if (!alive) return;
        const now = Date.now();
        setResult({ key: requestKey, rooms: rooms.map(r => ({ ...r, opened: openedLabel(r.lastOpenedMs, now) })), error: false });
        pruneCachedBooks(allIds); // copies of rooms that are gone
      })
      .catch(err => {
        console.error("My books:", err);
        if (alive) setResult({ key: requestKey, rooms: [], error: true });
      });
    return () => { alive = false; };
  }, [userId, requestKey]);

  const loading = result.key !== requestKey;

  return (
    <div className="fade-up-3" style={{ width: "100%", maxWidth: 460, margin: "0 auto 1.75rem", textAlign: "left" }}>
      <Label>My books</Label>
      {loading && result.rooms.length === 0 ? (
        <p style={{ fontFamily: "'Crimson Pro', serif", fontStyle: "italic", color: "var(--ink-faint)", fontSize: "1rem" }}>Loading your books…</p>
      ) : result.error ? (
        <div role="alert" style={{ background: "#fdf0ee", border: "1px solid #e8a090", borderRadius: 8, padding: "0.6rem 0.9rem", color: "#c0392b", fontSize: "0.82rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span style={{ flex: 1 }}>⚠️ Couldn't load your books. Check your connection.</span>
          <button onClick={onRetry} style={{ color: "var(--amber)", fontWeight: 700, fontSize: "0.82rem", whiteSpace: "nowrap", cursor: "pointer" }}>Try again</button>
        </div>
      ) : result.rooms.length === 0 ? (
        <p style={{ fontFamily: "'Crimson Pro', serif", fontStyle: "italic", color: "var(--ink-faint)", fontSize: "1rem" }}>No books yet. Upload one or join with a code.</p>
      ) : (
        <Card style={{ overflow: "visible", borderRadius: "var(--radius-md)", boxShadow: "var(--shadow-sm)" }}>
          {result.rooms.map((room, i) => {
            const amHost  = room.hostId === userId;
            const other   = amHost ? room.partnerName : room.hostName;
            const waiting = amHost && !room.partnerId;
            return (
              <div key={room.roomId} style={{ position: "relative", padding: "0.85rem 0.9rem 0.85rem 1.1rem", borderTop: i === 0 ? "none" : "1px solid var(--paper-deep)", display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem" }}>
                  <button onClick={() => onOpen(room)} style={{ flex: 1, minWidth: 0, textAlign: "left", cursor: "pointer", background: "none", border: "none", padding: 0 }}>
                    <p style={{ fontFamily: "'Lora', serif", fontWeight: 700, color: "var(--ink)", fontSize: "0.98rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{room.bookTitle || "Untitled book"}</p>
                    <p style={{ color: "var(--ink-soft)", fontSize: "0.8rem", marginTop: 2 }}>
                      {waiting
                        ? <>Waiting for a partner · Code <strong style={{ letterSpacing: "0.08em" }}>{room.roomId}</strong></>
                        : <>with {other || "your partner"}</>}
                    </p>
                    <p style={{ color: "var(--ink-faint)", fontSize: "0.74rem", marginTop: 2 }}>Page {room.myPage + 1} · {room.opened}</p>
                  </button>
                  <button onClick={() => setMenuFor(m => (m === room.roomId ? null : room.roomId))} aria-label="Book options" aria-haspopup="menu" aria-expanded={menuFor === room.roomId}
                    style={{ width: 32, height: 32, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink-faint)", cursor: "pointer", flexShrink: 0 }}
                    onMouseOver={e => e.currentTarget.style.color = "var(--amber)"}
                    onMouseOut={e => e.currentTarget.style.color = "var(--ink-faint)"}>
                    <MoreIcon />
                  </button>
                </div>
                {waiting && <ShareInvite roomId={room.roomId} bookTitle={room.bookTitle} compact />}
                {menuFor === room.roomId && (
                  <>
                    <div onClick={() => setMenuFor(null)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
                    <div role="menu" className="pop-in" style={{ position: "absolute", top: 44, right: 10, zIndex: 41, background: "#fff", border: "1px solid var(--paper-deep)", borderRadius: "var(--radius-sm)", boxShadow: "var(--shadow-md)", padding: "0.3rem", minWidth: 150 }}>
                      <button role="menuitem" onClick={() => { setMenuFor(null); (amHost ? onEnd : onLeave)(room); }}
                        style={{ width: "100%", textAlign: "left", padding: "0.55rem 0.75rem", borderRadius: 6, color: "#c0392b", fontSize: "0.85rem", fontWeight: 600, cursor: "pointer" }}
                        onMouseOver={e => e.currentTarget.style.background = "var(--paper)"}
                        onMouseOut={e => e.currentTarget.style.background = "none"}>
                        {amHost ? "End room" : "Leave room"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}

// ─── Welcome screen ───────────────────────────────────────────────────────────
function WelcomeStep({ onStartReading, onJoinRoom, myBooks, user, profile, onNavigateProfile }) {
  const books = [
    { color: "#c2783a", top: "12%", left: "8%",  w: 36, h: 52, delay: "0s",   rot: "-8deg" },
    { color: "#6b8f71", top: "20%", right: "10%", w: 28, h: 42, delay: "0.8s", rot: "6deg" },
    { color: "#7a6fa0", top: "65%", left: "6%",  w: 32, h: 48, delay: "1.4s", rot: "4deg" },
    { color: "#4f7fa3", top: "70%", right: "8%",  w: 40, h: 58, delay: "0.4s", rot: "-5deg" },
    { color: "#b5804a", top: "42%", left: "3%",  w: 22, h: 34, delay: "1.1s", rot: "10deg" },
    { color: "#a05a6b", top: "38%", right: "4%", w: 26, h: 38, delay: "0.6s", rot: "-12deg" },
  ];

  return (
    <div style={{ position: "relative", minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", overflow: "hidden", padding: "2rem" }}>
      {/* Floating books */}
      {books.map((b, i) => (
        <div key={i} style={{ position: "fixed", top: b.top, left: b.left, right: b.right, width: b.w, height: b.h, background: b.color, borderRadius: "2px 4px 4px 2px", opacity: 0.18, transform: `rotate(${b.rot})`, animation: `floatY ${5 + i * 0.7}s ${b.delay} ease-in-out infinite`, zIndex: 0 }}>
          <div style={{ position: "absolute", left: 4, top: 0, bottom: 0, width: 3, background: "rgba(0,0,0,0.12)" }} />
        </div>
      ))}

      {/* Profile button top-right */}
      <button onClick={onNavigateProfile} style={{
        position: "fixed", top: 20, right: 20, zIndex: 10,
        display: "flex", alignItems: "center", gap: "0.5rem",
        background: "#fff", border: "1px solid var(--paper-deep)",
        borderRadius: 100, padding: "0.4rem 0.9rem 0.4rem 0.5rem",
        boxShadow: "var(--shadow-sm)", cursor: "pointer",
        transition: "var(--transition)",
      }}
        onMouseOver={e => e.currentTarget.style.boxShadow = "var(--shadow-md)"}
        onMouseOut={e => e.currentTarget.style.boxShadow = "var(--shadow-sm)"}
      >
        <div style={{ width: 28, height: 28, borderRadius: "50%", background: profile?.color || "#c2783a", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: "0.75rem", color: "#fff" }}>
          {(profile?.displayName || user?.displayName || "?")[0]?.toUpperCase()}
        </div>
        <span style={{ fontSize: "0.82rem", fontWeight: 600, color: "var(--ink-soft)" }}>{profile?.displayName || user?.displayName || "Profile"}</span>
      </button>

      <div style={{ position: "relative", zIndex: 1, textAlign: "center", maxWidth: 560 }}>
        <div className="fade-up" style={{ marginBottom: "2rem" }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: "0.75rem", color: "var(--amber)", fontSize: "0.75rem", letterSpacing: "0.2em", textTransform: "uppercase", fontWeight: 600 }}>
            <span style={{ width: 40, height: 1, background: "var(--amber)", display: "inline-block", opacity: 0.6 }} />
            A place for shared stories
            <span style={{ width: 40, height: 1, background: "var(--amber)", display: "inline-block", opacity: 0.6 }} />
          </div>
        </div>

        <h1 className="fade-up-1" style={{ fontFamily: "'Lora', serif", fontSize: "clamp(3.2rem, 8vw, 5.5rem)", fontWeight: 700, lineHeight: 1.05, color: "var(--ink)", letterSpacing: "-0.02em", marginBottom: "1.5rem" }}>
          Page<em style={{ fontStyle: "italic", color: "var(--amber)" }}>Turn</em>
        </h1>

        <p className="fade-up-2" style={{ fontFamily: "'Crimson Pro', serif", fontSize: "clamp(1.1rem, 2.5vw, 1.35rem)", color: "var(--ink-soft)", lineHeight: 1.7, marginBottom: "2.5rem", fontStyle: "italic", maxWidth: 400, margin: "0 auto 2.5rem" }}>
          Upload a book, invite a friend,<br />and read together — live.
        </p>

        {myBooks}

        <div className="fade-up-3" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.75rem", maxWidth: 300, margin: "0 auto" }}>
          <PrimaryButton onClick={onStartReading} style={{ fontSize: "1.05rem", padding: "1rem 2.5rem" }}>
            <span>Start a New Room</span>
            <span style={{ fontSize: "1.1rem" }}>→</span>
          </PrimaryButton>
          <GhostButton onClick={() => onJoinRoom(null)}>
            Join with a Room Code
          </GhostButton>
          <p style={{ color: "var(--ink-faint)", fontSize: "0.8rem", lineHeight: 1.5 }}>
            No setup needed · Just you and one friend
          </p>
        </div>

        <div className="fade-up-4" style={{ marginTop: "4rem", display: "flex", justifyContent: "center", gap: "0.5rem", color: "var(--paper-deep)" }}>
          {["◆","◇","◆"].map((s,i) => <span key={i} style={{ fontSize: "0.6rem" }}>{s}</span>)}
        </div>
      </div>
    </div>
  );
}

// ─── Join by code screen ──────────────────────────────────────────────────────
function JoinStep({ prefillCode, onJoin, onBack, loading, error, errorAction }) {
  const [code, setCode] = useState(prefillCode || "");

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "2rem", background: "var(--paper)" }}>
      <Card className="pop-in" style={{ width: "100%", maxWidth: 420, padding: "2.5rem" }}>
        <button onClick={onBack} style={{ color: "var(--ink-faint)", fontSize: "0.82rem", marginBottom: "1.75rem", display: "flex", alignItems: "center", gap: "0.3rem" }}
          onMouseOver={e => e.currentTarget.style.color = "var(--amber)"}
          onMouseOut={e => e.currentTarget.style.color = "var(--ink-faint)"}
        >← Back</button>

        <Label>Join a Room</Label>
        <h2 style={{ fontFamily: "'Lora', serif", fontSize: "1.65rem", fontWeight: 700, color: "var(--ink)", marginBottom: "0.5rem" }}>Enter room code</h2>
        <p style={{ fontFamily: "'Crimson Pro', serif", color: "var(--ink-faint)", fontSize: "1rem", marginBottom: "1.75rem", fontStyle: "italic" }}>
          Your friend should have shared a 6-character code with you.
        </p>

        <StyledInput
          value={code}
          onChange={e => setCode(e.target.value.toUpperCase().slice(0, 6))}
          placeholder="e.g. AB12CD"
          autoFocus
          onKeyDown={e => e.key === "Enter" && code.length === CODE_LENGTH && !loading && onJoin(code)}
          style={{ letterSpacing: "0.2em", fontSize: "1.3rem", fontWeight: 700, textAlign: "center" }}
        />

        {error && (
          <div role="alert" style={{ marginTop: "0.75rem", background: "#fdf0ee", border: "1px solid #e8a090", borderRadius: 8, padding: "0.6rem 0.9rem", color: "#c0392b", fontSize: "0.82rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={{ flex: 1 }}>⚠️ {error}</span>
            {errorAction && (
              <button onClick={errorAction.onClick} style={{ color: "var(--amber)", fontWeight: 700, fontSize: "0.82rem", whiteSpace: "nowrap", cursor: "pointer" }}>
                {errorAction.label}
              </button>
            )}
          </div>
        )}

        <PrimaryButton
          onClick={() => onJoin(code)}
          disabled={code.length !== CODE_LENGTH}
          loading={loading}
          style={{ marginTop: "1.25rem" }}
        >
          Join Room →
        </PrimaryButton>
      </Card>
    </div>
  );
}

// ─── Upload screen ────────────────────────────────────────────────────────────
function UploadStep({ onNext, onBack, initialBook, uploadError, onRetry }) {
  const [dragging, setDragging] = useState(false);
  const [book, setBook]         = useState(initialBook || null); // { title, file }
  const [error, setError]       = useState("");
  const fileRef                 = useRef();

  const handleFile = (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError("Please upload a PDF file."); return;
    }
    // Checked before the file is read into memory.
    if (file.size > MAX_PDF_MB * 1024 * 1024) {
      setError(`This PDF is larger than ${MAX_PDF_MB} MB. Choose a smaller file.`); return;
    }
    setError("");
    const title = file.name.replace(/\.pdf$/i, "");
    setBook({ title, file });
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "2rem", background: "var(--paper)" }}>
      <Card className="pop-in" style={{ width: "100%", maxWidth: 460, padding: "2.5rem" }}>
        <button onClick={onBack} style={{ color: "var(--ink-faint)", fontSize: "0.82rem", marginBottom: "1.75rem", display: "flex", alignItems: "center", gap: "0.3rem" }}
          onMouseOver={e => e.currentTarget.style.color = "var(--amber)"}
          onMouseOut={e => e.currentTarget.style.color = "var(--ink-faint)"}
        >← Back</button>

        <StepDots current={1} />
        <Label>Step 1 of 2</Label>
        <h2 style={{ fontFamily: "'Lora', serif", fontSize: "1.65rem", fontWeight: 700, color: "var(--ink)", marginBottom: "0.5rem" }}>Upload your book</h2>
        <p style={{ fontFamily: "'Crimson Pro', serif", color: "var(--ink-faint)", fontSize: "1rem", marginBottom: "1.75rem", fontStyle: "italic" }}>
          Upload any PDF up to {MAX_PDF_MB} MB — renders exactly as-is.
        </p>

        <div
          onClick={() => !book && fileRef.current?.click()}
          onDragOver={e => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={e => { e.preventDefault(); setDragging(false); handleFile(e.dataTransfer.files[0]); }}
          style={{
            border: `2px dashed ${dragging ? "var(--amber)" : book ? "var(--sage)" : "var(--paper-deep)"}`,
            borderRadius: "var(--radius-md)", padding: "2.5rem 1.5rem",
            textAlign: "center", cursor: book ? "default" : "pointer",
            background: dragging ? "rgba(194,120,58,0.04)" : book ? "rgba(107,143,113,0.04)" : "var(--paper)",
            transition: "var(--transition)", marginBottom: "1.25rem",
          }}>
          <input ref={fileRef} type="file" accept=".pdf" onChange={e => handleFile(e.target.files[0])} style={{ display: "none" }} />
          {book ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.5rem" }}>
              <div style={{ fontSize: "1.8rem" }}>📗</div>
              <p style={{ fontWeight: 700, color: "var(--ink)", fontSize: "1rem" }}>{book.title}</p>
              <p style={{ color: "var(--ink-faint)", fontSize: "0.78rem" }}>{(book.file.size / 1024 / 1024).toFixed(1)} MB</p>
              <p style={{ color: "var(--sage)", fontSize: "0.8rem" }}>✓ Ready to upload</p>
              <button onClick={e => { e.stopPropagation(); setBook(null); }} style={{ marginTop: "0.25rem", color: "var(--ink-faint)", fontSize: "0.75rem", textDecoration: "underline", cursor: "pointer", background: "none", border: "none" }}>
                Choose a different file
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.5rem" }}>
              <div style={{ fontSize: "2rem", opacity: 0.5 }}>📁</div>
              <p style={{ fontWeight: 600, color: "var(--ink-soft)", fontSize: "0.95rem" }}>Drop your PDF here</p>
              <p style={{ color: "var(--ink-faint)", fontSize: "0.8rem" }}>or click to browse · up to {MAX_PDF_MB} MB</p>
            </div>
          )}
        </div>

        {error && (
          <div role="alert" style={{ background: "#fdf0ee", border: "1px solid #e8a090", borderRadius: 8, padding: "0.6rem 0.9rem", color: "#c0392b", fontSize: "0.82rem", marginBottom: "1rem" }}>
            ⚠️ {error}
          </div>
        )}

        {uploadError && !error && (
          <div role="alert" style={{ background: "#fdf0ee", border: "1px solid #e8a090", borderRadius: 8, padding: "0.6rem 0.9rem", color: "#c0392b", fontSize: "0.82rem", marginBottom: "1rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={{ flex: 1 }}>⚠️ {uploadError}</span>
            {book && (
              <button onClick={() => onRetry(book)} style={{ color: "var(--amber)", fontWeight: 700, fontSize: "0.82rem", whiteSpace: "nowrap", cursor: "pointer" }}>
                Try again
              </button>
            )}
          </div>
        )}

        <PrimaryButton onClick={() => onNext(book)} disabled={!book}>
          Continue →
        </PrimaryButton>
      </Card>
    </div>
  );
}

// ─── Share room code screen ───────────────────────────────────────────────────
function ShareStep({ roomId, bookTitle, onEnterReader, onBack, backBusy, backError }) {
  const [codeCopied, setCodeCopied] = useState(false);

  const copyCode = () => {
    navigator.clipboard?.writeText(roomId).then(() => {
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 2500);
    }).catch(() => { /* the code is shown in large type above */ });
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "2rem", background: "var(--paper)" }}>
      <Card className="pop-in" style={{ width: "100%", maxWidth: 420, padding: "2.5rem" }}>
        <button onClick={onBack} disabled={backBusy} style={{ color: "var(--ink-faint)", fontSize: "0.82rem", marginBottom: "1.75rem", display: "flex", alignItems: "center", gap: "0.3rem", cursor: backBusy ? "wait" : "pointer" }}
          onMouseOver={e => e.currentTarget.style.color = "var(--amber)"}
          onMouseOut={e => e.currentTarget.style.color = "var(--ink-faint)"}
        >{backBusy ? "Removing room…" : "← Back"}</button>

        {backError && (
          <div role="alert" style={{ background: "#fdf0ee", border: "1px solid #e8a090", borderRadius: 8, padding: "0.6rem 0.9rem", color: "#c0392b", fontSize: "0.82rem", marginBottom: "1rem" }}>
            ⚠️ {backError}
          </div>
        )}

        <StepDots current={2} />
        <Label>Step 2 of 2</Label>
        <h2 style={{ fontFamily: "'Lora', serif", fontSize: "1.65rem", fontWeight: 700, color: "var(--ink)", marginBottom: "0.5rem" }}>Invite your friend</h2>
        <p style={{ fontFamily: "'Crimson Pro', serif", color: "var(--ink-faint)", fontSize: "1rem", marginBottom: "1.75rem", fontStyle: "italic" }}>
          Share the link or room code below.
        </p>

        {/* Room code big display */}
        <div style={{ background: "var(--paper)", border: "1.5px solid var(--paper-deep)", borderRadius: "var(--radius-md)", padding: "1.25rem", textAlign: "center", marginBottom: "1rem" }}>
          <p style={{ fontSize: "0.68rem", fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--ink-faint)", marginBottom: "0.5rem" }}>Room Code</p>
          <p style={{ fontFamily: "'Lora', serif", fontSize: "2.5rem", fontWeight: 700, letterSpacing: "0.25em", color: "var(--amber)" }}>{roomId}</p>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem", marginBottom: "1.5rem" }}>
          <ShareInvite roomId={roomId} bookTitle={bookTitle} />

          <button onClick={copyCode} style={{
            padding: "0.6rem 1rem", border: "1.5px solid var(--paper-deep)", borderRadius: "var(--radius-sm)",
            background: "var(--paper)", color: "var(--ink-faint)", fontSize: "0.8rem", cursor: "pointer",
            transition: "var(--transition)",
          }}
            onMouseOver={e => e.currentTarget.style.borderColor = "var(--amber)"}
            onMouseOut={e => e.currentTarget.style.borderColor = "var(--paper-deep)"}
          >
            {codeCopied ? <strong style={{ color: "var(--sage)" }}>Code copied!</strong> : <>Or copy just the code: <strong style={{ color: "var(--ink)" }}>{roomId}</strong></>}
          </button>
        </div>

        <PrimaryButton onClick={onEnterReader}>
          Start Reading →
        </PrimaryButton>
      </Card>
    </div>
  );
}

// ─── Main HomePage ────────────────────────────────────────────────────────────
export default function HomePage({ pendingJoinCode, onPendingJoinUsed }) {
  const { navigate, user, profile } = useApp();
  // An invite link opens the join screen, already joining (see below).
  const [inviteCode] = useState(pendingJoinCode || "");
  const [step,       setStep]       = useState(pendingJoinCode ? "join" : "welcome");
  const [book,       setBook]       = useState(null);
  const [roomId,     setRoomId]     = useState(null);
  const [loading,    setLoading]    = useState(!!pendingJoinCode);
  const [uploadPct,  setUploadPct]  = useState(0);
  const [joinError,  setJoinError]  = useState("");
  const [joinErrorAction, setJoinErrorAction] = useState(null);
  const [uploadError, setUploadError] = useState("");
  const [shareBackBusy, setShareBackBusy] = useState(false);
  const [shareBackError, setShareBackError] = useState("");
  // "My books": reloaded by bumping booksVersion; confirm = { kind: "end" | "leave", room }.
  const [booksVersion, setBooksVersion] = useState(0);
  const [confirm, setConfirm] = useState(null);
  const [bookActionError, setBookActionError] = useState("");

  // Listen to online/offline only while an upload runs. When the upload ends
  // (or this screen unmounts) React swaps in the no-op subscription, which
  // removes the listeners. Firestore keeps queued writes, so the upload
  // simply resumes once the connection is back.
  const uploading = loading && step === "upload";
  const isOnline = useSyncExternalStore(uploading ? subscribeOnline : subscribeNothing, getOnline);

  // ── Upload PDF as chunks into Firestore, then create room ──
  const handleBookUploaded = async (uploadedBook) => {
    setBook(uploadedBook);
    setLoading(true);
    setUploadPct(0);
    setUploadError("");
    let newRoomId = null;
    try {
      // 1. Create the room doc first: the rules only let the room's host write
      //    pdfChunks. If the code is taken, try a fresh one (up to 5 times).
      for (let attempt = 1; !newRoomId; attempt++) {
        const candidate = randomId();
        try {
          await createRoom({
            roomId:    candidate,
            hostId:    user.uid,
            hostName:  profile?.displayName || user.displayName || "Reader",
            bookTitle: uploadedBook.title,
          });
          newRoomId = candidate;
        } catch (err) {
          const taken = err.code === "room/code-taken" || err.code === "permission-denied";
          if (!taken || attempt >= MAX_CODE_ATTEMPTS) throw err;
        }
      }

      // 2. Split the PDF into base64 chunks → write each as a Firestore doc
      const totalChunks = await uploadPdfChunked(
        uploadedBook.file,
        newRoomId,
        setUploadPct
      );

      // 3. Mark the book as ready (partners can open it from now on)
      await setRoomBookUploaded(newRoomId, totalChunks);

      // 4. Keep the book on this device, so opening the room needs no download.
      //    In the background; any failure just means a download later.
      getRoom(newRoomId)
        .then(room => saveCachedBook(newRoomId, uploadedBook.file, {
          createdAtMs: room?.createdAt?.toMillis?.() ?? null, totalChunks,
        }))
        .catch(err => console.warn("Could not keep the book on this device:", err));

      setBook(b => ({ ...b, totalChunks, roomId: newRoomId }));
      setRoomId(newRoomId);
      setStep("share");
    } catch (err) {
      console.error("Upload failed:", err);
      // Remove the half-created room and any chunks already written.
      if (newRoomId) {
        try {
          await deleteRoom(newRoomId, { chunkCount: chunkCountFor(uploadedBook.file.size) });
        } catch (cleanupErr) {
          console.error("Could not clean up the failed room:", cleanupErr);
        }
      }
      setUploadError("The upload didn't finish. Check your connection and try again.");
    } finally {
      setLoading(false);
      setUploadPct(0);
    }
  };

  // ── "Back" on the share screen ──
  // Before a partner joins: delete the room so a new upload doesn't leave it
  // behind. After a partner joined: keep it and open it instead.
  const handleShareBack = async () => {
    setShareBackBusy(true);
    setShareBackError("");
    try {
      const room = await getRoom(roomId);
      if (room?.partnerId) {
        openOwnRoom(room);
        return;
      }
      if (room) await deleteRoom(roomId);
      setRoomId(null);
      setStep("upload");
    } catch (err) {
      console.error("Could not leave the share screen:", err);
      setShareBackError("Couldn't remove this room. Check your connection and try again.");
    } finally {
      setShareBackBusy(false);
    }
  };

  // ── Enter reader as host ──
  const handleEnterReader = () => {
    navigate("reader", {
      session: {
        roomId,
        hostId: user.uid,
        partner: { name: "Waiting…", color: randomColor(), userId: "pending" },
        book: { title: book.title, totalChunks: book.totalChunks },
      },
    });
  };

  // ── Join a room by code ──
  // ── Open a room you host (e.g. you entered your own code) ──
  const openOwnRoom = (room) => {
    navigate("reader", {
      session: {
        roomId: room.roomId,
        hostId: user.uid,
        partner: room.partnerId
          ? { name: room.partnerName || "Partner", color: randomColor(), userId: room.partnerId }
          : { name: "Waiting…", color: randomColor(), userId: "pending" },
        book: { title: room.bookTitle, totalChunks: room.totalChunks },
      },
    });
  };

  // ── Open a room from "My books" ──
  const openRoom = (room) => {
    if (room.hostId === user.uid) { openOwnRoom(room); return; }
    navigate("reader", {
      session: {
        roomId: room.roomId,
        hostId: room.hostId,
        partner: { name: room.hostName || "Host", color: randomColor(), userId: room.hostId },
        book: { title: room.bookTitle, totalChunks: room.totalChunks },
      },
    });
  };

  // ── End (host) or leave (partner) a room from "My books" ──
  const confirmBookAction = async () => {
    const { kind, room } = confirm;
    setConfirm(null);
    setBookActionError("");
    try {
      if (kind === "end") await deleteRoom(room.roomId);
      else await leaveRoom({ roomId: room.roomId, userId: user.uid });
    } catch (err) {
      console.error(`${kind} room failed:`, err);
      setBookActionError(kind === "end"
        ? "Couldn't end the room. Check your connection and try again."
        : "Couldn't leave the room. Check your connection and try again.");
    }
    setBooksVersion(v => v + 1);
  };

  const showJoinError = (message, action = null) => {
    setJoinError(message);
    setJoinErrorAction(action);
    setStep("join"); // the Welcome step has no error area
    setLoading(false);
  };

  // ── Join a room by code ──
  const handleJoinRoom = async (code) => {
    if (!code) return;
    code = code.trim().toUpperCase();
    if (code.length !== CODE_LENGTH) {
      showJoinError(`Room codes are ${CODE_LENGTH} characters long.`);
      return;
    }
    setLoading(true);
    setJoinError("");
    setJoinErrorAction(null);
    try {
      const roomData = await joinRoom({
        roomId:   code,
        userId:   user.uid,
        userName: profile?.displayName || user.displayName || "Reader",
      });

      navigate("reader", {
        session: {
          roomId: code,
          hostId: roomData.hostId,
          partner: {
            name:   roomData.hostName || "Host",
            color:  randomColor(),
            userId: roomData.hostId,
          },
          book: {
            title:       roomData.bookTitle,
            totalChunks: roomData.totalChunks,
          },
        },
      });
    } catch (err) {
      console.error("Join failed:", err);
      if (err.code === "room/not-found") {
        showJoinError(`No room found with code ${code}. Check the code and try again.`);
      } else if (err.code === "room/is-host") {
        showJoinError("You're the host of this room.", { label: "Open it →", onClick: () => openOwnRoom(err.room) });
      } else if (err.code === "room/uploading") {
        showJoinError("This book is still uploading. Try again in a moment.");
      } else if (err.code === "permission-denied") {
        showJoinError("This room already has two readers.");
      } else {
        showJoinError("Couldn't join the room. Check your connection and try again.");
      }
    }
  };

  // ── Invite link: join straight away (once), with the usual join errors ──
  const autoJoinedRef = useRef(null);
  const autoJoin = useEffectEvent((code) => {
    onPendingJoinUsed?.();
    handleJoinRoom(code);
  });
  useEffect(() => {
    if (!pendingJoinCode || autoJoinedRef.current === pendingJoinCode) return;
    autoJoinedRef.current = pendingJoinCode;
    autoJoin(pendingJoinCode);
  }, [pendingJoinCode]);

  // Show upload progress overlay
  if (loading && step === "upload") return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--paper)", padding: "2rem" }}>
      <div style={{ background: "#fff", border: "1px solid var(--paper-deep)", borderRadius: 20, padding: "2.5rem", width: "100%", maxWidth: 400, textAlign: "center", boxShadow: "var(--shadow-md)" }}>
        <div style={{ fontSize: "2rem", marginBottom: "1rem" }}>📤</div>
        <h3 style={{ fontFamily: "'Lora', serif", fontSize: "1.2rem", fontWeight: 700, color: "var(--ink)", marginBottom: "0.5rem" }}>Uploading your book…</h3>
        <p style={{ color: "var(--ink-faint)", fontSize: "0.85rem", marginBottom: "1.5rem", fontStyle: "italic" }}>This may take a moment for large files.</p>
        <div style={{ height: 8, background: "var(--paper-deep)", borderRadius: 8, overflow: "hidden", marginBottom: "0.5rem" }}>
          <div style={{ height: "100%", width: `${uploadPct}%`, background: "linear-gradient(90deg, var(--amber), var(--amber-glow))", borderRadius: 8, transition: "width 0.3s ease" }} />
        </div>
        <p style={{ color: "var(--amber)", fontSize: "0.85rem", fontWeight: 700 }}>{uploadPct}%</p>
        {!isOnline && (
          <div role="status" style={{ marginTop: "1rem", background: "#fdf0ee", border: "1px solid #e8a090", borderRadius: 8, padding: "0.6rem 0.9rem", color: "#c0392b", fontSize: "0.82rem" }}>
            ⚠️ Connection lost. The upload will continue when you're back online.
          </div>
        )}
      </div>
    </div>
  );

  if (step === "welcome") return (
    <>
    <WelcomeStep
      onStartReading={() => setStep("upload")}
      onJoinRoom={(code) => {
        if (code) {
          handleJoinRoom(code);
        } else {
          setStep("join");
        }
      }}
      myBooks={
        <>
          {bookActionError && (
            <div role="alert" style={{ maxWidth: 460, margin: "0 auto 0.75rem", textAlign: "left", background: "#fdf0ee", border: "1px solid #e8a090", borderRadius: 8, padding: "0.6rem 0.9rem", color: "#c0392b", fontSize: "0.82rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <span style={{ flex: 1 }}>⚠️ {bookActionError}</span>
              <button onClick={() => setBookActionError("")} aria-label="Dismiss" style={{ color: "#c0392b", fontWeight: 700, cursor: "pointer" }}>✕</button>
            </div>
          )}
          <MyBooks
            userId={user?.uid}
            refreshKey={booksVersion}
            onRetry={() => setBooksVersion(v => v + 1)}
            onOpen={openRoom}
            onEnd={room => setConfirm({ kind: "end", room })}
            onLeave={room => setConfirm({ kind: "leave", room })}
          />
        </>
      }
      user={user}
      profile={profile}
      onNavigateProfile={() => navigate("profile")}
    />
    {confirm?.kind === "end" && (
      <EndRoomDialog onConfirm={confirmBookAction} onCancel={() => setConfirm(null)} />
    )}
    {confirm?.kind === "leave" && (
      <ConfirmDialog
        title="Leave this book?"
        body={`You'll stop reading "${confirm.room.bookTitle || "this book"}" with ${confirm.room.hostName || "the host"}, and your page is removed. Someone else can then join with the code.`}
        confirmLabel="Leave room"
        onConfirm={confirmBookAction}
        onCancel={() => setConfirm(null)}
      />
    )}
    </>
  );

  if (step === "join") return (
    <JoinStep
      prefillCode={inviteCode}
      onJoin={handleJoinRoom}
      onBack={() => setStep("welcome")}
      loading={loading}
      error={joinError}
      errorAction={joinErrorAction}
    />
  );

  if (step === "upload") return (
    <UploadStep
      onNext={handleBookUploaded}
      onBack={() => { setUploadError(""); setStep("welcome"); }}
      initialBook={uploadError ? book : null}
      uploadError={uploadError}
      onRetry={handleBookUploaded}
    />
  );

  if (step === "share") return (
    <ShareStep
      roomId={roomId}
      bookTitle={book?.title}
      onEnterReader={handleEnterReader}
      onBack={handleShareBack}
      backBusy={shareBackBusy}
      backError={shareBackError}
    />
  );

  return null;
}