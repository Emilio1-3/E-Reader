// src/Ambience.js
// Reading ambience: a looped background sound shared by the room (the
// `ambience` field of the Jam doc), played with or without Spotify. Volume and
// mute are per device, in localStorage. The sound files are supplied by the
// app's owner in public/ambience/; a sound whose file is missing is not offered.
import { useState, useEffect, useRef, useCallback } from 'react';

export const AMBIENCE_SOUNDS = [
	{ id: 'rain', label: 'Rain', src: '/ambience/rain.mp3' },
	{ id: 'cafe', label: 'Café', src: '/ambience/cafe.mp3' },
	{ id: 'fireplace', label: 'Fireplace', src: '/ambience/fireplace.mp3' },
];

export const ambienceLabel = (id) => AMBIENCE_SOUNDS.find((s) => s.id === id)?.label || '';

const K_PREFS = 'pageturn_ambience'; // { volume, muted }

function readPrefs() {
	try {
		const p = JSON.parse(localStorage.getItem(K_PREFS) || 'null');
		return {
			volume: Number.isFinite(p?.volume) ? Math.min(1, Math.max(0, p.volume)) : 0.5,
			muted: !!p?.muted,
		};
	} catch {
		return { volume: 0.5, muted: false }; // storage blocked or corrupt
	}
}

// Which sound files exist, checked once per page load. A dev server or a
// single-page-app host answers a missing file with index.html (200, text/html),
// so the content type must be audio.
let availability = null;
function checkAvailable() {
	if (!availability) {
		availability = Promise.all(
			AMBIENCE_SOUNDS.map((s) =>
				fetch(s.src, { method: 'HEAD' })
					.then((r) => r.ok && /^audio\//i.test(r.headers.get('content-type') || ''))
					.catch(() => false),
			),
		).then((ok) => AMBIENCE_SOUNDS.filter((_, i) => ok[i]).map((s) => s.id));
	}
	return availability;
}

/** The ids of the sounds whose files exist; null while checking. */
export function useAvailableAmbience() {
	const [ids, setIds] = useState(null);
	useEffect(() => {
		let alive = true;
		checkAvailable().then((list) => { if (alive) setIds(list); });
		return () => { alive = false; };
	}, []);
	return ids;
}

/**
 * Plays the room's sound (id or null) on this device. Mounted by ReaderPage,
 * so it keeps playing while the panel is closed.
 * blocked: the sound's id when the browser refused to start it without a tap
 * (autoplay); resume() starts it from a tap.
 */
export function useAmbience(sound) {
	const [prefs, setPrefs] = useState(readPrefs);
	const [blockedFor, setBlockedFor] = useState(null);
	const audioRef = useRef(null);
	const prefsRef = useRef(prefs);
	useEffect(() => { prefsRef.current = prefs; }, [prefs]);

	useEffect(() => {
		const src = AMBIENCE_SOUNDS.find((s) => s.id === sound)?.src;
		if (!src) return;
		const audio = new Audio(src);
		audio.loop = true;
		audio.volume = prefsRef.current.volume;
		audio.muted = prefsRef.current.muted;
		audioRef.current = audio;
		audio.play().then(() => setBlockedFor((b) => (b === sound ? null : b))).catch((e) => {
			if (e?.name === 'NotAllowedError') setBlockedFor(sound);
			else console.warn('Ambience:', e); // missing or unplayable file: stay quiet
		});
		return () => {
			audio.pause();
			audio.removeAttribute('src');
			audio.load();
			if (audioRef.current === audio) audioRef.current = null;
		};
	}, [sound]);

	useEffect(() => {
		const audio = audioRef.current;
		if (audio) { audio.volume = prefs.volume; audio.muted = prefs.muted; }
		try { localStorage.setItem(K_PREFS, JSON.stringify(prefs)); } catch { /* storage blocked: this visit only */ }
	}, [prefs]);

	const resume = useCallback(() => {
		audioRef.current?.play()
			.then(() => setBlockedFor(null))
			.catch((e) => console.warn('Ambience:', e));
	}, []);
	const setVolume = useCallback((volume) => setPrefs((p) => ({ ...p, volume, muted: volume === 0 ? p.muted : false })), []);
	const toggleMute = useCallback(() => setPrefs((p) => ({ ...p, muted: !p.muted })), []);

	return {
		sound: sound || null,
		volume: prefs.volume,
		muted: prefs.muted,
		blocked: sound && blockedFor === sound ? sound : null,
		resume,
		setVolume,
		toggleMute,
	};
}
