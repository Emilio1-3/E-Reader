// src/Db.js
import {
	doc,
	getDoc,
	getDocFromCache,
	getDocs,
	deleteDoc,
	setDoc,
	updateDoc,
	collection,
	query,
	where,
	orderBy,
	limitToLast,
	onSnapshot,
	serverTimestamp,
	writeBatch,
	runTransaction,
	deleteField,
	arrayUnion,
	arrayRemove,
	FieldPath,
	Timestamp,
} from 'firebase/firestore';
import { removeCachedBook } from './BookCache';
import { db } from './config';

// ─── PDF Chunked Upload ───────────────────────────────────────────────────────
/** Largest PDF a host may upload, in megabytes. */
export const MAX_PDF_MB = 30;

// Each chunk holds CHUNK_BYTES raw bytes, base64-encoded on its own. 450,000 is
// a multiple of 3, so every chunk except the last encodes to exactly 600,000
// characters with no padding. Older rooms used 600,000-character slices of one
// big base64 string; 600,000 is a multiple of 4, so those chunks also decode
// one at a time and need no separate code path.
const CHUNK_BYTES = 450_000;
const DOWNLOAD_CONCURRENCY = 6;

/** How many chunks a file of this size is split into. */
export function chunkCountFor(byteLength) {
	return Math.max(1, Math.ceil(byteLength / CHUNK_BYTES));
}

function bytesToBase64(bytes) {
	let binary = '';
	// String.fromCharCode in slices: spreading 450 KB at once overflows the stack.
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary);
}

function base64ToBytes(base64) {
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

/** Upload the file as base64 chunks. Returns the number of chunks written. */
export async function uploadPdfChunked(file, roomId, onProgress) {
	const bytes = new Uint8Array(await file.arrayBuffer());
	const totalChunks = chunkCountFor(bytes.length);
	onProgress?.(0);

	for (let i = 0; i < totalChunks; i++) {
		const slice = bytes.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES);
		await setDoc(doc(db, 'rooms', roomId, 'pdfChunks', String(i)), {
			index: i,
			data: bytesToBase64(slice),
		});
		onProgress?.(Math.round(((i + 1) / totalChunks) * 100));
	}

	return totalChunks;
}

/**
 * Download the chunks, 6 at a time, decoding each to bytes as it arrives.
 * Returns the whole file as one Uint8Array; the full base64 text is never built.
 */
export async function downloadPdfChunked(roomId, totalChunks, onProgress) {
	const parts = new Array(totalChunks);
	let nextIndex = 0;
	let done = 0;
	onProgress?.(0);

	const worker = async () => {
		while (nextIndex < totalChunks) {
			const i = nextIndex++;
			const snap = await getDoc(doc(db, 'rooms', roomId, 'pdfChunks', String(i)));
			if (!snap.exists()) throw new Error(`Missing chunk ${i}`);
			parts[i] = base64ToBytes(snap.data().data);
			done++;
			onProgress?.(Math.round((done / totalChunks) * 100));
		}
	};
	await Promise.all(Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, totalChunks) }, worker));

	const size = parts.reduce((n, p) => n + p.length, 0);
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (let i = 0; i < parts.length; i++) {
		bytes.set(parts[i], offset);
		offset += parts[i].length;
		parts[i] = null; // let each piece be freed once copied
	}
	return bytes;
}

// ─── USERS ────────────────────────────────────────────────────────────────────

/**
 * Create the user record, or fill in only the fields it is missing.
 * Never overwrites a value that is already stored. Runs in a transaction so it
 * cannot clobber a concurrent write (e.g. sign-up saving the chosen name/colour).
 * Any signed-in user can read user records, so only what other readers need
 * is stored (displayName, color, createdAt). The email, photo URL and
 * last-seen time are not stored; the UI reads the user's own email from the
 * Firebase Auth user instead.
 */
const REMOVED_USER_FIELDS = ['email', 'photoURL', 'lastSeen'];

export async function upsertUser({ uid, displayName, color }) {
	const userRef = doc(db, 'users', uid);
	const defaults = {
		displayName: displayName || 'Reader',
		color: color || '#c2783a',
	};
	await runTransaction(db, async (tx) => {
		const snap = await tx.get(userRef);
		if (!snap.exists()) {
			tx.set(userRef, { ...defaults, createdAt: serverTimestamp() });
			return;
		}
		const data = snap.data();
		const missing = {};
		for (const [key, value] of Object.entries(defaults)) {
			if (data[key] === undefined || data[key] === '') missing[key] = value;
		}
		if (data.createdAt === undefined) missing.createdAt = serverTimestamp();
		// Records written by older versions stored these; remove them.
		for (const key of REMOVED_USER_FIELDS) {
			if (data[key] !== undefined) missing[key] = deleteField();
		}
		if (Object.keys(missing).length > 0) tx.update(userRef, missing);
	});
}

/** Write the given fields onto the user record, creating it if needed. */
export async function saveUserFields(uid, fields) {
	await setDoc(doc(db, 'users', uid), fields, { merge: true });
}

export async function getUser(uid) {
	const snap = await getDoc(doc(db, 'users', uid));
	return snap.exists() ? { uid, ...snap.data() } : null;
}

// Other users' records, read at most once per session (used for chat names/colours).
const userCache = new Map();
export function getUserCached(uid) {
	if (!userCache.has(uid)) {
		userCache.set(uid, getUser(uid).catch((err) => {
			userCache.delete(uid); // allow a later retry
			throw err;
		}));
	}
	return userCache.get(uid);
}

export async function updateUser(uid, fields) {
	await updateDoc(doc(db, 'users', uid), fields);
}

// ─── ROOMS ────────────────────────────────────────────────────────────────────

function roomError(code, message, extra = {}) {
	return Object.assign(new Error(message), { code, ...extra });
}

/**
 * Create the room doc (plus the host's progress doc). Call this BEFORE writing
 * any pdfChunks: the security rules only let the room's host write chunks.
 * totalChunks starts at 0 and is set by setRoomBookUploaded() once the upload
 * finishes, so a partner cannot open a half-uploaded book.
 * Throws code 'room/code-taken' if the room exists. Firestore may also reject
 * with 'permission-denied' when the code belongs to someone else's room.
 */
export async function createRoom({ roomId, hostId, hostName, bookTitle }) {
	const roomRef = doc(db, 'rooms', roomId);
	await runTransaction(db, async (tx) => {
		const existing = await tx.get(roomRef);
		if (existing.exists()) throw roomError('room/code-taken', `Room code ${roomId} is taken`);
		tx.set(roomRef, {
			hostId,
			hostName,
			partnerId: null, // ← will be filled when partner joins
			partnerName: null,
			bookTitle,
			totalChunks: 0,
			createdAt: serverTimestamp(),
			updatedAt: serverTimestamp(),
		});
		tx.set(doc(db, 'rooms', roomId, 'progress', hostId), {
			currentPage: 0,
			updatedAt: serverTimestamp(),
		});
	});
	return roomId;
}

/** Host: record that the book upload finished. */
export async function setRoomBookUploaded(roomId, totalChunks) {
	await updateDoc(doc(db, 'rooms', roomId), { totalChunks, updatedAt: serverTimestamp() });
}

/**
 * Join a room as its partner.
 * Throws code 'room/not-found'; 'room/is-host' (with .room) when the user is
 * the room's host; 'room/uploading' while the host's upload is unfinished. When the room already has a different partner, Firestore
 * rejects the update with 'permission-denied'.
 */
export async function joinRoom({ roomId, userId, userName }) {
	const roomRef = doc(db, 'rooms', roomId);
	const snap = await getDoc(roomRef);
	if (!snap.exists()) throw roomError('room/not-found', 'Room not found');
	const data = snap.data();
	if (data.hostId === userId) {
		throw roomError('room/is-host', 'You are the host of this room', { room: { roomId, ...data } });
	}
	if (!data.totalChunks) {
		throw roomError('room/uploading', 'The book is still uploading');
	}

	const batch = writeBatch(db);
	// partnerJoinedAt marks where this partner's chat history starts: a new
	// partner does not see what was said before they joined. Re-opening the
	// invite as the current partner keeps the original time.
	const rejoin = data.partnerId === userId;
	batch.update(roomRef, {
		partnerId: userId,
		partnerName: userName,
		updatedAt: serverTimestamp(),
		...(rejoin ? {} : { partnerJoinedAt: serverTimestamp() }),
	});

	const progressRef = doc(db, 'rooms', roomId, 'progress', userId);
	const progressSnap = await getDoc(progressRef);
	if (!progressSnap.exists()) {
		batch.set(progressRef, { currentPage: 0, updatedAt: serverTimestamp() });
	}

	await batch.commit();
	return data;
}

/**
 * Update the caller's own name on the room ('hostName' for the host,
 * 'partnerName' for the partner). The rules allow each reader only their own.
 */
export async function updateMyRoomName(roomId, field, name) {
	await updateDoc(doc(db, 'rooms', roomId), { [field]: name, updatedAt: serverTimestamp() });
}

/**
 * Leave a room as its partner: clear partnerId and partnerName (so someone
 * else can join) and delete my progress doc, in one batch (the rules allow
 * exactly this). The book's copy on this device is removed too.
 */
export async function leaveRoom({ roomId, userId }) {
	const batch = writeBatch(db);
	batch.update(doc(db, 'rooms', roomId), {
		partnerId: null,
		partnerName: null,
		partnerJoinedAt: null,
		updatedAt: serverTimestamp(),
	});
	batch.delete(doc(db, 'rooms', roomId, 'progress', userId));
	await batch.commit();
	await removeCachedBook(roomId);
}

const MY_ROOMS_LIMIT = 30;
const STALE_UPLOAD_MS = 60 * 60 * 1000; // an upload unfinished after 1 hour has failed
const toMillis = (ts) => ts?.toMillis?.() ?? null;

/**
 * "My books": every room I host or joined, at most 30. Sorted by when I last
 * opened the book (my progress doc's openedAt), newest first; rooms I never
 * opened come last, newest room updatedAt first.
 * Two equality queries with no orderBy, so no composite index is needed; the
 * sort happens here. Rooms whose upload never finished are left out; those I
 * host that were created more than an hour ago are deleted, silently.
 * Returns { rooms, allIds }: allIds holds every room id found (before the
 * filter and the limit), so a book's device copy is only removed for rooms
 * that are really gone.
 * Each room gets myPage (0-based) and lastOpenedMs from my progress doc.
 */
export async function listMyRooms(userId) {
	const rooms = collection(db, 'rooms');
	const [hosted, joined] = await Promise.all([
		getDocs(query(rooms, where('hostId', '==', userId))),
		getDocs(query(rooms, where('partnerId', '==', userId))),
	]);
	const byId = new Map();
	for (const d of [...hosted.docs, ...joined.docs]) byId.set(d.id, { roomId: d.id, ...d.data() });

	const all = [...byId.values()];
	const now = serverNow();
	for (const r of all) {
		const createdMs = toMillis(r.createdAt);
		if (r.hostId === userId && !r.totalChunks && createdMs !== null && now - createdMs > STALE_UPLOAD_MS) {
			deleteRoom(r.roomId).catch((e) => console.warn('My books: removing failed upload', r.roomId, e));
		}
	}

	// Progress is read for every listed room before sorting, since the sort
	// key (openedAt) lives there.
	const withProgress = await Promise.all(all.filter((r) => r.totalChunks > 0).map(async (room) => {
		let myPage = 0;
		let openedMs = null;
		let lastOpenedMs = null;
		try {
			const p = await getDoc(doc(db, 'rooms', room.roomId, 'progress', userId));
			if (p.exists()) {
				const data = p.data();
				myPage = data.currentPage ?? 0;
				openedMs = toMillis(data.openedAt);
				lastOpenedMs = openedMs ?? toMillis(data.updatedAt);
			}
		} catch (e) {
			console.warn('My books: progress for', room.roomId, e); // the row still shows, without a page
		}
		return { ...room, myPage, openedMs, lastOpenedMs };
	}));

	withProgress.sort((a, b) => {
		if (a.openedMs !== null && b.openedMs !== null) return b.openedMs - a.openedMs;
		if (a.openedMs !== null) return -1;
		if (b.openedMs !== null) return 1;
		return (toMillis(b.updatedAt) ?? 0) - (toMillis(a.updatedAt) ?? 0);
	});

	return { rooms: withProgress.slice(0, MY_ROOMS_LIMIT), allIds: new Set(byId.keys()) };
}

export async function getRoom(roomId) {
	const snap = await getDoc(doc(db, 'rooms', roomId));
	return snap.exists() ? { roomId, ...snap.data() } : null;
}

/**
 * Subscribe to a room doc — fires whenever partner joins or room metadata changes.
 * Calls onChange(null) when the room does not exist (e.g. the host ended it).
 */
export function subscribeToRoom(roomId, onChange) {
	return onSnapshot(doc(db, 'rooms', roomId), (snap) => {
		onChange(snap.exists() ? { roomId, ...snap.data() } : null);
	});
}

const DELETE_BATCH_SIZE = 450;

async function deleteInBatches(refs) {
	for (let i = 0; i < refs.length; i += DELETE_BATCH_SIZE) {
		const batch = writeBatch(db);
		refs.slice(i, i + DELETE_BATCH_SIZE).forEach((r) => batch.delete(r));
		await batch.commit();
	}
}

/**
 * Delete a room and everything under it (host only).
 * Subcollection docs go first, in batches of at most 450 deletes; the room doc
 * is deleted LAST, because the security rules check the room doc to allow the
 * subcollection deletes.
 * chunkCount: how many chunk ids to delete when the room's totalChunks is not
 * set yet (a failed upload), so partly uploaded chunks are removed too.
 */
export async function deleteRoom(roomId, { chunkCount = 0 } = {}) {
	const roomRef = doc(db, 'rooms', roomId);
	const roomSnap = await getDoc(roomRef);
	if (!roomSnap.exists()) { await removeCachedBook(roomId); return; }

	// Book chunks have known ids 0..n-1. Deleting by id avoids downloading the
	// whole book just to list it. Deleting an id that was never written is fine.
	const totalChunks = Math.max(roomSnap.data().totalChunks || 0, chunkCount);
	const refs = [];
	for (let i = 0; i < totalChunks; i++) {
		refs.push(doc(db, 'rooms', roomId, 'pdfChunks', String(i)));
	}
	for (const sub of ['messages', 'progress', 'music']) {
		const snap = await getDocs(collection(db, 'rooms', roomId, sub));
		snap.forEach((d) => refs.push(d.ref));
	}

	await deleteInBatches(refs);

	// The partner may have sent messages while we were deleting: catch them
	// right before the room doc goes (after that, nobody may delete them).
	const lateMessages = await getDocs(collection(db, 'rooms', roomId, 'messages'));
	await deleteInBatches(lateMessages.docs.map((d) => d.ref));

	await deleteDoc(roomRef);
	await removeCachedBook(roomId);
}

// ─── SERVER CLOCK ─────────────────────────────────────────────────────────────
// This device's clock can be wrong by minutes. Each confirmed serverTimestamp
// write of my own gives one sample: the server time S was stamped somewhere
// between sending (t0) and the server's acknowledgement (t1), so
// offset = S - (t0 + t1) / 2, accurate to within (t1 - t0) / 2. The sample with
// the shortest round trip is kept.

const MAX_CLOCK_RTT_MS = 10_000; // slower round trips are too imprecise to use
let clockSample = null; // { offset, rtt }

function noteServerTime(serverMs, sentAt, ackAt) {
	const rtt = ackAt - sentAt;
	if (!Number.isFinite(serverMs) || rtt < 0 || rtt > MAX_CLOCK_RTT_MS) return;
	if (!clockSample || rtt <= clockSample.rtt) {
		clockSample = { offset: serverMs - (sentAt + ackAt) / 2, rtt };
	}
}

/** True once at least one confirmed write has given a clock estimate. */
export const hasServerClock = () => clockSample !== null;

/** The server's current time in ms, by this device's corrected clock. */
export const serverNow = () => Date.now() + (clockSample?.offset ?? 0);

/** setDoc(merge) with field = serverTimestamp(), then take a clock sample from it. */
async function writeStamped(ref, data, field) {
	const sentAt = Date.now();
	await setDoc(ref, { ...data, [field]: serverTimestamp() }, { merge: true });
	const ackAt = Date.now(); // resolves when the server has acknowledged the write
	try {
		const snap = await getDocFromCache(ref); // has the server's value after the ack
		noteServerTime(snap.data()?.[field]?.toMillis?.(), sentAt, ackAt);
	} catch {
		// Not in the cache (persistence off): no sample this time; later writes add one.
	}
}

// ─── PROGRESS ─────────────────────────────────────────────────────────────────

export async function saveProgress({ roomId, userId, currentPage }) {
	await writeStamped(doc(db, 'rooms', roomId, 'progress', userId), { currentPage }, 'updatedAt');
}

/**
 * Written once each time a reader opens a room: openedAt on their own progress
 * doc. Its main purpose is the server clock sample above.
 */
export async function markRoomOpened({ roomId, userId }) {
	await writeStamped(doc(db, 'rooms', roomId, 'progress', userId), {}, 'openedAt');
}

/** Mark me as typing (typingAt = now) or not typing (null) on my progress doc. */
export async function setTyping({ roomId, userId, typing }) {
	await setDoc(
		doc(db, 'rooms', roomId, 'progress', userId),
		{ typingAt: typing ? serverTimestamp() : null },
		{ merge: true },
	);
}

/**
 * onPartnerTyping(typingAtMillis | null, isFirstSnapshot) is called for every
 * snapshot of the partner's progress doc.
 */
export function subscribeToProgress({
	roomId,
	myUserId,
	partnerUserId,
	onChange,
	onPartnerTyping,
}) {
	let myPage = 0;
	let partnerPage = 0;

	const myRef = doc(db, 'rooms', roomId, 'progress', myUserId);
	const unsubMe = onSnapshot(myRef, (snap) => {
		if (snap.exists()) myPage = snap.data().currentPage ?? 0;
		onChange({ myPage, partnerPage });
	});

	let unsubPartner = () => {};
	if (partnerUserId) {
		const partnerRef = doc(db, 'rooms', roomId, 'progress', partnerUserId);
		let firstPartnerSnap = true;
		unsubPartner = onSnapshot(partnerRef, (snap) => {
			if (snap.exists()) partnerPage = snap.data().currentPage ?? 0;
			onChange({ myPage, partnerPage });
			const typingAt = snap.exists() ? snap.data().typingAt?.toMillis?.() ?? null : null;
			onPartnerTyping?.(typingAt, firstPartnerSnap);
			firstPartnerSnap = false;
		});
	}

	return () => {
		unsubMe();
		unsubPartner();
	};
}

// ─── MESSAGES ─────────────────────────────────────────────────────────────────

/**
 * A random version-4 style id for a message. crypto.randomUUID only exists in
 * secure contexts (HTTPS, localhost) and newer browsers, so on plain http (a
 * phone on the local network) or an older browser build one from
 * crypto.getRandomValues, which is available everywhere.
 */
export function newClientId() {
	if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	const b = crypto.getRandomValues(new Uint8Array(16));
	b[6] = (b[6] & 0x0f) | 0x40; // version 4
	b[8] = (b[8] & 0x3f) | 0x80; // variant 10xx
	const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * clientId (newClientId()) is also the document id, so retrying a send
 * with the same clientId can never create a second copy of the message.
 */
export async function sendMessage({
	roomId,
	clientId,
	userId,
	name,
	color,
	text,
	page,
	replyTo,
}) {
	await setDoc(doc(db, 'rooms', roomId, 'messages', clientId), {
		clientId,
		userId,
		name,
		color,
		text: text.slice(0, 2000),
		page: page ?? 0,
		ts: serverTimestamp(),
		...(replyTo
			? {
					replyTo: {
						id: replyTo.id,
						userId: replyTo.userId,
						name: replyTo.name,
						text: replyTo.text?.slice(0, 200) ?? '',
					},
				}
			: {}),
	});
}

/** Add or remove one of my reactions on a message (reactions.<my uid>). */
export async function setMyReaction({ roomId, messageId, userId, emoji, on }) {
	await updateDoc(
		doc(db, 'rooms', roomId, 'messages', messageId),
		new FieldPath('reactions', userId),
		on ? arrayUnion(emoji) : arrayRemove(emoji),
	);
}

// ─── MUSIC SYNC ───────────────────────────────────────────────────────────────

// rooms/{roomId}/music/state is the room's Jam (see src/Usespotify.js):
//   { queue: [{ id, uri, name, artist, albumArt, durationMs, addedBy }] (≤ 100),
//     currentId, positionMs, isPlaying, controllerId, updatedAt, ambience }
// positionMs is the position at updatedAt, so updatedAt is rewritten only
// together with positionMs. Docs in the older format (no queue array) are
// treated as empty and overwritten.
const EMPTY_JAM = { queue: [], currentId: null, positionMs: 0, isPlaying: false, controllerId: null, updatedAt: null, ambience: null };

/** The Jam fields of a music doc; an older-format doc reads as an empty Jam. */
export function jamFrom(data) {
	if (!data || !Array.isArray(data.queue)) return { ...EMPTY_JAM, ambience: data?.ambience ?? null };
	const jam = {};
	for (const k of Object.keys(EMPTY_JAM)) jam[k] = data[k] ?? EMPTY_JAM[k];
	return jam;
}

/**
 * Change the Jam in a transaction. change(jam) gets the current doc (with
 * updatedAtMs) and returns the fields to change, or null to write nothing.
 * When the change includes positionMs, updatedAt becomes the server's time.
 * Resolves to true when something was written.
 */
export async function updateMusicState(roomId, change) {
	const ref = doc(db, 'rooms', roomId, 'music', 'state');
	return runTransaction(db, async (tx) => {
		const snap = await tx.get(ref);
		const jam = jamFrom(snap.exists() ? snap.data() : null);
		const patch = change({ ...jam, updatedAtMs: jam.updatedAt?.toMillis?.() ?? null });
		if (!patch) return false;
		const next = { ...jam, ...patch };
		if ('positionMs' in patch) next.updatedAt = serverTimestamp();
		tx.set(ref, next);
		return true;
	});
}

/**
 * onChange(data, isFirst) with data.updatedAtMs (server time in ms). isFirst is
 * true for the doc that already existed when subscribing (the first snapshot),
 * false for changes that arrive live. Local echoes of this client's own pending
 * writes are skipped; the confirmed copy follows.
 */
export function subscribeMusicState(roomId, onChange) {
	let first = true;
	return onSnapshot(doc(db, 'rooms', roomId, 'music', 'state'), (snap) => {
		const isFirst = first;
		first = false;
		if (!snap.exists() || snap.metadata.hasPendingWrites) return;
		const data = snap.data();
		onChange({ ...data, updatedAtMs: data.updatedAt?.toMillis?.() ?? null }, isFirst);
	});
}

/**
 * The newest 100 messages, oldest first. since (ms, or null): only messages
 * sent at or after this time. The partner must pass their room's
 * partnerJoinedAt, because the rules let them read nothing older.
 */
export function subscribeToMessages({ roomId, since = null, onChange }) {
	const col = collection(db, 'rooms', roomId, 'messages');
	const q = since === null
		? query(col, orderBy('ts', 'asc'), limitToLast(100)) // newest 100, still in ascending order
		: query(col, where('ts', '>=', Timestamp.fromMillis(since)), orderBy('ts', 'asc'), limitToLast(100));
	return onSnapshot(q, (snapshot) => {
		const msgs = snapshot.docs.map((d) => ({
			id: d.id,
			...d.data(),
			ts: d.data().ts?.toMillis?.() ?? Date.now(),
		}));
		onChange(msgs);
	});
}
