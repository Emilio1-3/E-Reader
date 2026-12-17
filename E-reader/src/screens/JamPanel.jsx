// src/screens/JamPanel.jsx
// The "Jam" panel: the room's shared song queue (Jam tab) and its reading
// ambience (Ambience tab). A view only: playback, the shared doc and the
// ambience audio live in useSpotify / useAmbience, owned by ReaderPage, so they
// keep going while the panel is closed.
import { useState, useEffect, useRef } from 'react';
import {
	searchTracks, playlistTrackCount, fetchPlaylistTracks,
	currentEntry, upNext, jamPosition, QUEUE_MAX,
} from '../Usespotify';
import { AMBIENCE_SOUNDS, useAvailableAmbience } from '../Ambience';

const GREEN = '#1DB954';

const haptic = (ms = 8) => {
	try { navigator.vibrate?.(ms); }
	catch { /* vibration blocked or unsupported: haptics are optional */ }
};

const fmtTime = (ms) => {
	if (!ms || ms < 0) return '0:00';
	const s = Math.floor(ms / 1000);
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const pillBtn = { background: 'rgba(29,185,84,0.15)', color: GREEN, border: '1px solid rgba(29,185,84,0.3)', borderRadius: 100, padding: '0.45rem 1.1rem', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer', transition: 'all 0.18s', whiteSpace: 'nowrap' };
const smallBtn = { fontSize: '0.61rem', color: '#888', background: 'transparent', border: '1px solid #2e2e2e', borderRadius: 6, padding: '2px 9px', cursor: 'pointer', transition: 'all 0.15s', whiteSpace: 'nowrap' };
const sectionLabel = { color: '#888', fontSize: '0.62rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' };
const hoverRow = {
	onMouseOver: (e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.05)'; },
	onMouseOut: (e) => { e.currentTarget.style.background = 'none'; },
};

// ─── Icons (SVG, no emoji) ────────────────────────────────────────────────────
function SpotifyLogo({ size = 24, color = 'currentColor' }) {
	return (
		<svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
			<path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" />
		</svg>
	);
}
const NoteIcon = ({ size = 18, color = '#555' }) => (
	<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
);
const ArrowIcon = ({ up }) => (
	<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ transform: up ? 'none' : 'rotate(180deg)' }}><polyline points="18 15 12 9 6 15" /></svg>
);
const CloseIcon = ({ size = 13 }) => (
	<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></svg>
);
const BackIcon = () => (
	<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
);
const PlusIcon = () => (
	<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
);
function SpeakerIcon({ volume, muted }) {
	const off = muted || volume === 0;
	return (
		<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={off ? '#666' : '#a0a0a0'} strokeWidth="2" strokeLinecap="round">
			<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
			{off ? <><line x1="16" y1="9" x2="22" y2="15" /><line x1="22" y1="9" x2="16" y2="15" /></> : <>
				{volume > 0 && <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />}
				{volume > 0.5 && <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />}
			</>}
		</svg>
	);
}
const SOUND_ICONS = {
	rain: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 16.6A5 5 0 0 0 18 7h-1.3A8 8 0 1 0 4 15.3" /><line x1="8" y1="19" x2="8" y2="21" /><line x1="8" y1="13" x2="8" y2="15" /><line x1="16" y1="19" x2="16" y2="21" /><line x1="16" y1="13" x2="16" y2="15" /><line x1="12" y1="21" x2="12" y2="23" /><line x1="12" y1="15" x2="12" y2="17" /></svg>,
	cafe: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8h1a4 4 0 0 1 0 8h-1" /><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z" /><line x1="6" y1="1" x2="6" y2="4" /><line x1="10" y1="1" x2="10" y2="4" /><line x1="14" y1="1" x2="14" y2="4" /></svg>,
	fireplace: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z" /></svg>,
};

function Avatar({ name, color, size = 32, title }) {
	return (
		<div title={title} style={{ width: size, height: size, borderRadius: '50%', background: color || '#999', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: size * 0.4, color: '#fff', flexShrink: 0, border: '2px solid #0d0d0d' }}>
			{(name || '?')[0]?.toUpperCase()}
		</div>
	);
}

function Art({ src, size, radius = 4 }) {
	return (
		<div style={{ width: size, height: size, borderRadius: radius, overflow: 'hidden', background: '#1f1f1f', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
			{src ? <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <NoteIcon size={size * 0.4} />}
		</div>
	);
}

function ErrorBanner({ text, onDismiss }) {
	return (
		<div role="alert" style={{ position: 'relative', zIndex: 2, background: '#fdf0ee', borderBottom: '1px solid #e8a090', color: '#c0392b', padding: '6px 1rem', fontSize: '0.78rem', fontWeight: 600, flexShrink: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
			<span style={{ flex: 1 }}>⚠️ {text}</span>
			<button onClick={onDismiss} aria-label="Dismiss" style={{ color: '#c0392b', fontWeight: 700, cursor: 'pointer' }}>✕</button>
		</div>
	);
}

function Spinner({ label }) {
	return (
		<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem', gap: '0.75rem', flexDirection: 'column' }}>
			<div style={{ width: 24, height: 24, border: '2.5px solid rgba(29,185,84,0.3)', borderTopColor: GREEN, borderRadius: '50%', animation: 'spSpin 0.8s linear infinite' }} />
			<p style={{ color: '#555', fontSize: '0.78rem' }}>{label}</p>
		</div>
	);
}

// ─── Now Playing ──────────────────────────────────────────────────────────────
function NowPlaying({ sp, canControl }) {
	const jam = sp.jam;
	const cur = currentEntry(jam);
	const [pos, setPos] = useState(0);
	const [seekVal, setSeekVal] = useState(null); // while dragging

	// The position ticks from the shared doc, the same for every reader.
	useEffect(() => {
		const tick = () => setPos(jam ? jamPosition(jam) : 0);
		const first = setTimeout(tick, 0);
		const id = setInterval(tick, 500);
		return () => { clearTimeout(first); clearInterval(id); };
	}, [jam]);

	if (!cur) {
		const hasHistory = (jam?.queue?.length || 0) > 0;
		return (
			<div style={{ margin: '0 1rem', background: '#181818', border: '1px solid #2a2a2a', borderRadius: 14, padding: '1rem', display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
				<Art size={56} radius={8} />
				<p style={{ flex: 1, color: '#a0a0a0', fontSize: '0.8rem', lineHeight: 1.6 }}>
					{hasHistory ? 'The queue has finished.' : 'Nothing queued yet. Add a song to start the Jam.'}
				</p>
				{hasHistory && canControl && (
					<button onClick={() => { sp.prevTrack(); haptic(8); }} className="sp-btn" aria-label="Previous" style={{ width: 36, height: 36, color: '#fff' }}>
						<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" /></svg>
					</button>
				)}
			</div>
		);
	}

	const duration = cur.durationMs || 0;
	const shown = seekVal ?? pos;
	const pct = duration ? Math.min(100, (shown / duration) * 100) : 0;
	const commitSeek = (v) => { setSeekVal(null); if (canControl) sp.seek(v); };

	return (
		<div style={{ margin: '0 1rem', background: '#181818', border: '1px solid #2a2a2a', borderRadius: 14, padding: '0.9rem', position: 'relative', overflow: 'hidden' }}>
			{cur.albumArt && (
				<div style={{ position: 'absolute', inset: 0, backgroundImage: `url(${cur.albumArt})`, backgroundSize: 'cover', backgroundPosition: 'center', filter: 'blur(40px) brightness(0.25) saturate(1.6)', transform: 'scale(1.2)', pointerEvents: 'none' }} />
			)}
			<div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
				<div style={{ position: 'relative' }}>
					<Art src={cur.albumArt} size={64} radius={10} />
					{jam.isPlaying && (
						<div style={{ position: 'absolute', bottom: 4, right: 4, background: 'rgba(0,0,0,0.7)', borderRadius: 10, padding: '2px 5px', display: 'flex', alignItems: 'flex-end', gap: 2 }}>
							{[1, 2, 3].map(i => <span key={i} className="eq-bar" style={{ height: `${3 + i * 2}px`, animationDelay: `${i * 0.14}s` }} />)}
						</div>
					)}
				</div>
				<div style={{ flex: 1, minWidth: 0 }}>
					<p style={{ ...sectionLabel, color: GREEN, marginBottom: 3 }}>Now playing</p>
					<p style={{ color: '#fff', fontWeight: 800, fontSize: '0.92rem', ...ellipsis }}>{cur.name}</p>
					<p style={{ color: '#a0a0a0', fontSize: '0.75rem', ...ellipsis }}>{cur.artist}</p>
				</div>
			</div>

			<div style={{ position: 'relative', marginTop: '0.8rem' }}>
				<div style={{ position: 'relative', height: 4, borderRadius: 4, background: 'rgba(255,255,255,0.12)', marginBottom: '0.3rem' }}>
					<div style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: `${pct}%`, background: GREEN, borderRadius: 4, transition: seekVal !== null ? 'none' : 'width 0.5s linear', pointerEvents: 'none' }} />
					<input
						type="range" min={0} max={duration || 100} value={shown}
						aria-label="Song position"
						onChange={e => { if (canControl) setSeekVal(Number(e.target.value)); }}
						onMouseUp={e => commitSeek(Number(e.target.value))}
						onTouchEnd={e => commitSeek(Number(e.target.value))}
						onKeyUp={e => commitSeek(Number(e.target.value))}
						disabled={!canControl}
						className="sp-track-range"
						style={{ position: 'absolute', inset: '-6px 0', width: '100%', margin: 0, opacity: 0, cursor: canControl ? 'pointer' : 'default' }} />
				</div>
				<div style={{ display: 'flex', justifyContent: 'space-between' }}>
					<span style={{ color: '#666', fontSize: '0.63rem' }}>{fmtTime(shown)}</span>
					<span style={{ color: '#666', fontSize: '0.63rem' }}>{fmtTime(duration)}</span>
				</div>
			</div>

			<div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.65rem', marginTop: '0.35rem' }}>
				<button onClick={() => { sp.prevTrack(); haptic(8); }} disabled={!canControl} aria-label="Previous" className="sp-btn" style={{ width: 40, height: 40, color: canControl ? '#fff' : '#3a3a3a' }}>
					<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" /></svg>
				</button>
				<button onClick={() => { sp.togglePlay(); haptic(8); }} disabled={!canControl} aria-label={jam.isPlaying ? 'Pause' : 'Play'} className="sp-btn" style={{ width: 52, height: 52, borderRadius: '50%', background: canControl ? GREEN : '#2a2a2a', color: '#fff', boxShadow: canControl ? '0 4px 28px rgba(29,185,84,0.55)' : 'none' }}>
					{jam.isPlaying
						? <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>
						: <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: 3 }}><polygon points="5 3 19 12 5 21 5 3" /></svg>}
				</button>
				<button onClick={() => { sp.nextTrack(); haptic(8); }} disabled={!canControl} aria-label="Next" className="sp-btn" style={{ width: 40, height: 40, color: canControl ? '#fff' : '#3a3a3a' }}>
					<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" /></svg>
				</button>
			</div>
		</div>
	);
}

// ─── Up next ──────────────────────────────────────────────────────────────────
function UpNext({ sp, canControl, colorFor, nameFor }) {
	const list = upNext(sp.jam);
	if (list.length === 0) return null;
	const iconBtn = (enabled) => ({ width: 26, height: 26, color: enabled ? '#a0a0a0' : '#333', borderRadius: 6 });
	return (
		<div style={{ marginTop: '1rem' }}>
			<div style={{ display: 'flex', alignItems: 'center', padding: '0 1rem 0.35rem' }}>
				<p style={{ ...sectionLabel, flex: 1 }}>Up next · {list.length}</p>
				{canControl && <button onClick={sp.clearQueue} style={smallBtn}>Clear</button>}
			</div>
			{list.map((e, i) => (
				<div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', padding: '0.4rem 1rem' }}>
					<Art src={e.albumArt} size={36} />
					<div style={{ flex: 1, minWidth: 0 }}>
						<p style={{ color: '#fff', fontSize: '0.8rem', fontWeight: 600, ...ellipsis }}>{e.name}</p>
						<p style={{ color: '#666', fontSize: '0.68rem', ...ellipsis }}>{e.artist}</p>
					</div>
					<span title={`Added by ${nameFor(e.addedBy)}`} aria-label={`Added by ${nameFor(e.addedBy)}`} style={{ width: 10, height: 10, borderRadius: '50%', background: colorFor(e.addedBy), flexShrink: 0 }} />
					{canControl && (
						<div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
							<button onClick={() => sp.moveSong(e.id, -1)} disabled={i === 0} aria-label="Move up" className="sp-btn" style={iconBtn(i > 0)}><ArrowIcon up /></button>
							<button onClick={() => sp.moveSong(e.id, 1)} disabled={i === list.length - 1} aria-label="Move down" className="sp-btn" style={iconBtn(i < list.length - 1)}><ArrowIcon /></button>
							<button onClick={() => sp.removeSong(e.id)} aria-label="Remove" className="sp-btn" style={iconBtn(true)}><CloseIcon /></button>
						</div>
					)}
				</div>
			))}
		</div>
	);
}

// ─── Add songs ────────────────────────────────────────────────────────────────
function AddSongs({ sp, onBack }) {
	const [query, setQuery] = useState('');
	const [results, setResults] = useState({ q: '', items: [], error: null });
	const [picked, setPicked] = useState(null); // search result showing its two actions
	const [playlist, setPlaylist] = useState(null); // { pl, tracks, error, loading }
	const [notice, setNotice] = useState(null);
	const [added, setAdded] = useState(() => new Set()); // track ids added from here
	const searchTimer = useRef(null);
	const noticeTimer = useRef(null);
	useEffect(() => () => { clearTimeout(searchTimer.current); clearTimeout(noticeTimer.current); }, []);

	const queueLength = sp.jam?.queue?.length || 0;
	const showNotice = (text) => {
		setNotice(text);
		clearTimeout(noticeTimer.current);
		noticeTimer.current = setTimeout(() => setNotice(null), 3000);
	};

	// Song search, 400 ms after the last keystroke. Results for an older query are dropped.
	const onQuery = (q) => {
		setQuery(q);
		setPicked(null);
		clearTimeout(searchTimer.current);
		const term = q.trim();
		if (!term) { setResults({ q: '', items: [], error: null }); return; }
		searchTimer.current = setTimeout(() => {
			searchTracks(term)
				.then(items => setResults(r => (term === q.trim() ? { q: term, items, error: null } : r)))
				.catch(e => setResults({ q: term, items: [], error: "Couldn't search Spotify: " + e.message }));
		}, 400);
	};

	const add = async (tracks) => {
		haptic(8);
		const n = await sp.addTracks(tracks);
		if (n > 0) setAdded(s => new Set([...s, ...tracks.slice(0, n).map(t => t.id)]));
		if (n < tracks.length) showNotice(n === 0 ? `The queue is full (${QUEUE_MAX} songs).` : `Added ${n} songs. The queue is full (${QUEUE_MAX} songs).`);
		else if (tracks.length > 1) showNotice(`Added ${n} songs.`);
	};

	const openPlaylist = (pl) => {
		setPlaylist({ pl, tracks: [], error: null, loading: true });
		fetchPlaylistTracks(pl.id)
			.then(tracks => setPlaylist(p => (p?.pl.id === pl.id ? { ...p, tracks, loading: false } : p)))
			.catch(e => setPlaylist(p => (p?.pl.id === pl.id ? { ...p, error: e.message, loading: false } : p)));
	};

	const header = (title, back) => (
		<div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 1rem 0.4rem' }}>
			<button onClick={back} aria-label="Back" className="sp-btn" style={{ width: 28, height: 28, color: '#a0a0a0', background: 'rgba(255,255,255,0.07)' }}><BackIcon /></button>
			<p style={{ flex: 1, color: '#fff', fontFamily: "'Lora',serif", fontWeight: 700, fontSize: '0.88rem', ...ellipsis }}>{title}</p>
			<span style={{ color: '#555', fontSize: '0.65rem', flexShrink: 0 }}>{queueLength}/{QUEUE_MAX}</span>
		</div>
	);
	const noticeLine = notice && <p role="status" style={{ color: GREEN, fontSize: '0.72rem', fontWeight: 600, padding: '0 1rem 0.4rem' }}>{notice}</p>;
	const addBtn = (t) => (
		added.has(t.id)
			? <span style={{ color: GREEN, fontSize: '0.68rem', fontWeight: 700, flexShrink: 0 }}>Added</span>
			: <button onClick={() => add([t])} style={{ ...smallBtn, color: GREEN, borderColor: 'rgba(29,185,84,0.35)', display: 'flex', alignItems: 'center', gap: 3 }}><PlusIcon />Add</button>
	);

	if (playlist) {
		const { pl, tracks, error, loading } = playlist;
		return (
			<div style={{ flex: 1, overflowY: 'auto', paddingBottom: '1rem' }}>
				{header(pl.name, () => setPlaylist(null))}
				{noticeLine}
				{loading ? <Spinner label="Loading songs…" />
					: error ? <p role="alert" style={{ color: '#e05c4a', fontSize: '0.75rem', padding: '0.5rem 1rem' }}>⚠️ {error}</p>
					: tracks.length === 0 ? <p style={{ color: '#555', fontSize: '0.78rem', padding: '1.5rem 1rem', textAlign: 'center' }}>No songs in this playlist.</p>
					: <>
						<div style={{ padding: '0.2rem 1rem 0.5rem' }}>
							<button onClick={() => add(tracks)} style={pillBtn}>Add all{tracks.length >= QUEUE_MAX ? ` (first ${QUEUE_MAX})` : ` (${tracks.length})`}</button>
						</div>
						{tracks.map((t, i) => (
							<div key={`${t.id}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', padding: '0.4rem 1rem' }}>
								<Art src={t.album?.images?.[t.album.images.length - 1]?.url} size={36} />
								<div style={{ flex: 1, minWidth: 0 }}>
									<p style={{ color: '#fff', fontSize: '0.8rem', fontWeight: 600, ...ellipsis }}>{t.name}</p>
									<p style={{ color: '#666', fontSize: '0.68rem', ...ellipsis }}>{t.artists?.map(a => a.name).join(', ')}</p>
								</div>
								{addBtn(t)}
							</div>
						))}
					</>}
			</div>
		);
	}

	return (
		<div style={{ flex: 1, overflowY: 'auto', paddingBottom: '1rem' }}>
			{header('Add songs', onBack)}
			<div style={{ padding: '0.25rem 1rem 0.5rem' }}>
				<input
					type="search" value={query} onChange={e => onQuery(e.target.value)}
					placeholder="Search songs" aria-label="Search songs" autoFocus
					style={{ width: '100%', background: '#1f1f1f', color: '#fff', border: '1px solid #2e2e2e', borderRadius: 100, padding: '0.5rem 0.9rem', fontSize: '0.8rem' }} />
			</div>
			{noticeLine}
			{query.trim() && (
				<div style={{ paddingBottom: '0.5rem', borderBottom: '1px solid rgba(255,255,255,0.06)', marginBottom: '0.5rem' }}>
					{results.error ? (
						<p role="alert" style={{ color: '#e05c4a', fontSize: '0.75rem', padding: '0.5rem 1rem' }}>⚠️ {results.error}</p>
					) : results.q !== query.trim() ? (
						<p style={{ color: '#555', fontSize: '0.75rem', padding: '0.5rem 1rem' }}>Searching…</p>
					) : results.items.length === 0 ? (
						<p style={{ color: '#555', fontSize: '0.75rem', padding: '0.5rem 1rem' }}>No songs found.</p>
					) : results.items.map(t => (
						<div key={t.id}>
							<button
								onClick={() => setPicked(p => (p === t.id ? null : t.id))}
								aria-expanded={picked === t.id}
								style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.45rem 1rem', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}
								{...hoverRow}>
								<Art src={t.album?.images?.[t.album.images.length - 1]?.url} size={36} />
								<div style={{ flex: 1, minWidth: 0 }}>
									<p style={{ color: '#fff', fontSize: '0.8rem', fontWeight: 600, ...ellipsis }}>{t.name}</p>
									<p style={{ color: '#555', fontSize: '0.68rem', ...ellipsis }}>{t.artists?.map(a => a.name).join(', ')}</p>
								</div>
								{added.has(t.id) && <span style={{ color: GREEN, fontSize: '0.68rem', fontWeight: 700 }}>Added</span>}
							</button>
							{picked === t.id && (
								<div style={{ display: 'flex', gap: '0.5rem', padding: '0.1rem 1rem 0.5rem 3.65rem' }}>
									<button onClick={() => { add([t]); setPicked(null); }} style={pillBtn}>Add to queue</button>
									<button onClick={() => { sp.playNow(t); setPicked(null); haptic(8); onBack(); }} style={{ ...pillBtn, background: GREEN, color: '#fff', border: `1px solid ${GREEN}` }}>Play now</button>
								</div>
							)}
						</div>
					))}
				</div>
			)}
			{sp.playlistsError && <p role="alert" style={{ color: '#e05c4a', fontSize: '0.75rem', padding: '0.5rem 1rem' }}>⚠️ {sp.playlistsError}</p>}
			{sp.loadingPlaylists ? <Spinner label="Loading playlists…" />
				: sp.playlistSections.length === 0 ? <p style={{ color: '#555', textAlign: 'center', padding: '2rem', fontSize: '0.82rem' }}>No playlists found.</p>
				: sp.playlistSections.map(sec => (
					<section key={sec.title}>
						<p style={{ ...sectionLabel, padding: '0.6rem 1rem 0.3rem' }}>{sec.title}</p>
						{sec.items.map(pl => (
							<button
								key={pl.id}
								onClick={() => openPlaylist(pl)}
								style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.5rem 1rem', background: 'none', border: 'none', cursor: 'pointer', transition: 'background 0.15s', textAlign: 'left' }}
								{...hoverRow}>
								<Art src={pl.images?.[0]?.url} size={44} radius={6} />
								<div style={{ flex: 1, minWidth: 0 }}>
									<p style={{ color: '#fff', fontSize: '0.82rem', fontWeight: 600, ...ellipsis }}>{pl.name}</p>
									<p style={{ color: '#555', fontSize: '0.68rem', ...ellipsis }}>
										{pl.owner?.id === 'spotify' ? 'Spotify' : pl.owner?.display_name || ''}
										{playlistTrackCount(pl) ? ` · ${playlistTrackCount(pl)} tracks` : ''}
									</p>
								</div>
							</button>
						))}
					</section>
				))}
		</div>
	);
}

// ─── Ambience tab ─────────────────────────────────────────────────────────────
function AmbienceTab({ sp, amb }) {
	const available = useAvailableAmbience();
	const sounds = AMBIENCE_SOUNDS.filter(s => available?.includes(s.id));
	const current = amb.sound;

	if (available === null) return <Spinner label="Loading sounds…" />;
	return (
		<div style={{ flex: 1, overflowY: 'auto', padding: '0.9rem 1rem 1.25rem' }}>
			<p style={{ color: '#a0a0a0', fontSize: '0.78rem', lineHeight: 1.65, marginBottom: '0.9rem' }}>
				A background sound for both of you. It plays with or without Spotify, and alongside the Jam.
			</p>
			{sounds.length === 0 ? (
				<p style={{ color: '#555', fontSize: '0.78rem', textAlign: 'center', padding: '1.5rem 0' }}>No ambience sounds are available.</p>
			) : (
				<>
					<div style={{ display: 'grid', gridTemplateColumns: `repeat(${sounds.length}, 1fr)`, gap: '0.5rem' }}>
						{sounds.map(s => {
							const on = current === s.id;
							return (
								<button key={s.id} onClick={() => { sp.setAmbience(s.id); haptic(8); }} aria-pressed={on}
									style={{ background: on ? 'rgba(29,185,84,0.15)' : '#181818', color: on ? GREEN : '#a0a0a0', border: `1px solid ${on ? 'rgba(29,185,84,0.45)' : '#2a2a2a'}`, borderRadius: 12, padding: '0.85rem 0.4rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 700, transition: 'all 0.18s' }}>
									{SOUND_ICONS[s.id]}
									{s.label}
								</button>
							);
						})}
					</div>
					{current && (
						<button onClick={() => sp.setAmbience(current)} style={{ ...smallBtn, marginTop: '0.6rem' }}>Turn off</button>
					)}
				</>
			)}

			{amb.blocked && (
				<button onClick={amb.resume} style={{ ...pillBtn, marginTop: '0.9rem', display: 'block' }}>
					Tap to hear {AMBIENCE_SOUNDS.find(s => s.id === amb.blocked)?.label}
				</button>
			)}

			<div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', marginTop: '1.1rem' }}>
				<button onClick={amb.toggleMute} aria-label={amb.muted ? 'Unmute ambience' : 'Mute ambience'} aria-pressed={amb.muted} className="sp-btn" style={{ width: 26, height: 26 }}>
					<SpeakerIcon volume={amb.volume} muted={amb.muted} />
				</button>
				<div style={{ flex: 1, position: 'relative', height: 3, borderRadius: 3, background: 'rgba(255,255,255,0.1)' }}>
					<div style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: `${(amb.muted ? 0 : amb.volume) * 100}%`, background: '#a0a0a0', borderRadius: 3, pointerEvents: 'none' }} />
					<input type="range" min={0} max={1} step={0.01} value={amb.muted ? 0 : amb.volume} aria-label="Ambience volume"
						onChange={e => amb.setVolume(parseFloat(e.target.value))}
						className="sp-vol-range" style={{ position: 'absolute', inset: '-6px 0', width: '100%', margin: 0, opacity: 0, cursor: 'pointer' }} />
				</div>
			</div>
			<p style={{ color: '#555', fontSize: '0.66rem', marginTop: '0.4rem' }}>Volume is just for this device.</p>
		</div>
	);
}

// ─── The panel ────────────────────────────────────────────────────────────────
export default function JamPanel({ sp, amb, me, partner, onClose, isMobile }) {
	const [tab, setTab] = useState('jam');
	const [adding, setAdding] = useState(false);
	const [volume, setVolumeLocal] = useState(0.6);

	const canControl = sp.signedIn;
	const people = {
		[me.userId]: me,
		...(partner?.userId && partner.userId !== 'pending' ? { [partner.userId]: partner } : {}),
	};
	const colorFor = (uid) => people[uid]?.color || '#999';
	const nameFor = (uid) => (uid === me.userId ? 'you' : people[uid]?.name || 'a reader');
	const cur = currentEntry(sp.jam);

	const wrapStyle = { background: '#0d0d0d', display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' };
	const tabBtn = (id, label) => (
		<button onClick={() => setTab(id)} aria-pressed={tab === id}
			style={{ flex: 1, padding: '0.4rem 0', borderRadius: 8, fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer', border: 'none', background: tab === id ? '#2a2a2a' : 'transparent', color: tab === id ? '#fff' : '#777', transition: 'all 0.15s' }}>
			{label}
		</button>
	);

	const connectBlock = (
		<div style={{ margin: '0 1rem 0.9rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem' }}>
			{!sp.clientIdSet && (
				<p style={{ width: '100%', color: '#e05c4a', fontSize: '0.73rem', fontWeight: 600, background: 'rgba(224,92,74,0.1)', border: '1px solid rgba(224,92,74,0.25)', borderRadius: 10, padding: '0.55rem 0.9rem' }}>VITE_SPOTIFY_CLIENT_ID not set in .env</p>
			)}
			<button onClick={sp.login} disabled={!sp.clientIdSet || sp.connecting}
				style={{ background: sp.clientIdSet ? GREEN : '#2a2a2a', color: '#fff', border: 'none', borderRadius: 100, padding: '0.7rem 1.8rem', fontWeight: 800, fontSize: '0.85rem', cursor: sp.clientIdSet ? 'pointer' : 'not-allowed', boxShadow: sp.clientIdSet ? '0 4px 24px rgba(29,185,84,0.45)' : 'none', fontFamily: "'Lora',serif", letterSpacing: '0.03em', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
				<SpotifyLogo size={16} color="#fff" />
				{sp.connecting ? 'Connecting…' : sp.needsReconnect ? 'Reconnect Spotify' : 'Connect Spotify to listen'}
			</button>
			<p style={{ color: '#555', fontSize: '0.68rem', textAlign: 'center' }}>Spotify Premium is needed to listen and to change the queue.</p>
		</div>
	);

	const jamTab = adding && canControl ? (
		<AddSongs sp={sp} onBack={() => setAdding(false)} />
	) : (
		<div style={{ flex: 1, overflowY: 'auto', paddingBottom: '1.25rem' }}>
			{/* Both readers */}
			<div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.8rem 1rem 0.9rem' }}>
				<div style={{ display: 'flex' }}>
					<Avatar name={me.name} color={me.color} title={`${me.name || 'You'} (you)`} />
					{people[partner?.userId] && <div style={{ marginLeft: -8 }}><Avatar name={partner.name} color={partner.color} title={partner.name} /></div>}
				</div>
				<p style={{ flex: 1, color: '#a0a0a0', fontSize: '0.75rem', ...ellipsis }}>
					{people[partner?.userId] ? `You and ${partner.name || 'your partner'}` : 'Waiting for your partner'}
				</p>
				{canControl && !sp.deviceId && <span style={{ color: '#555', fontSize: '0.65rem', flexShrink: 0 }}>{sp.connecting ? 'Connecting…' : 'Player offline'}</span>}
			</div>

			{!canControl && connectBlock}

			<NowPlaying sp={sp} canControl={canControl} />

			{canControl && cur && (
				<div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', padding: '0.7rem 1.25rem 0' }}>
					<SpeakerIcon volume={volume} />
					<div style={{ flex: 1, position: 'relative', height: 3, borderRadius: 3, background: 'rgba(255,255,255,0.1)' }}>
						<div style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: `${volume * 100}%`, background: '#a0a0a0', borderRadius: 3, pointerEvents: 'none' }} />
						<input type="range" min={0} max={1} step={0.01} value={volume} aria-label="Music volume"
							onChange={e => { const v = parseFloat(e.target.value); setVolumeLocal(v); sp.setVolume(v); }}
							className="sp-vol-range" style={{ position: 'absolute', inset: '-6px 0', width: '100%', margin: 0, opacity: 0, cursor: 'pointer' }} />
					</div>
				</div>
			)}

			<UpNext sp={sp} canControl={canControl} colorFor={colorFor} nameFor={nameFor} />

			{canControl && (
				<div style={{ display: 'flex', justifyContent: 'center', marginTop: '1.1rem' }}>
					<button onClick={() => setAdding(true)} style={{ ...pillBtn, display: 'flex', alignItems: 'center', gap: '0.4rem', padding: '0.6rem 1.4rem', fontSize: '0.8rem' }}>
						<PlusIcon /> Add songs
					</button>
				</div>
			)}
		</div>
	);

	const inner = (
		<>
			{isMobile && <div className="sheet-handle" style={{ background: '#333' }} />}

			<div style={{ position: 'relative', zIndex: 2, padding: '0.9rem 1rem 0.6rem', display: 'flex', flexDirection: 'column', gap: '0.6rem', borderBottom: '1px solid rgba(255,255,255,0.06)', flexShrink: 0 }}>
				<div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
					<SpotifyLogo size="18" color={GREEN} />
					<span style={{ flex: 1, color: '#fff', fontFamily: "'Lora',serif", fontWeight: 700, fontSize: '0.92rem' }}>Jam</span>
					{sp.signedIn && (
						<button onClick={sp.logout} style={{ ...smallBtn, color: '#666' }}
							onMouseOver={e => { e.currentTarget.style.color = '#fff'; e.currentTarget.style.borderColor = '#555'; }}
							onMouseOut={e => { e.currentTarget.style.color = '#666'; e.currentTarget.style.borderColor = '#2e2e2e'; }}>
							Disconnect
						</button>
					)}
					<button onClick={onClose} aria-label="Close" className="sp-btn" style={{ width: 30, height: 30, color: '#777', background: 'rgba(255,255,255,0.07)', borderRadius: '50%' }}><CloseIcon /></button>
				</div>
				<div style={{ display: 'flex', gap: 4, background: '#181818', borderRadius: 10, padding: 3 }}>
					{tabBtn('jam', 'Jam')}
					{tabBtn('ambience', 'Ambience')}
				</div>
			</div>

			{sp.error && <ErrorBanner text={sp.error} onDismiss={sp.clearError} />}

			{tab === 'jam' ? jamTab : <AmbienceTab sp={sp} amb={amb} />}
		</>
	);

	if (isMobile) {
		return (
			<>
				<div className="sheet-backdrop" onClick={onClose} />
				<div className="side-sheet music-sheet bottom-sheet" style={{ maxHeight: '90vh' }}>
					<div style={{ ...wrapStyle, height: '100%' }}>{inner}</div>
				</div>
			</>
		);
	}

	return (
		<div className="music-sidebar sidebar-desktop" style={{ ...wrapStyle, width: 360, flexShrink: 0, borderLeft: '1px solid #1f1f1f', height: '100%' }}>
			{inner}
		</div>
	);
}
