// src/firebase/Db.js
import {
	doc,
	getDoc,
	getDocs,
	deleteDoc,
	setDoc,
	updateDoc,
	addDoc,
	collection,
	query,
	orderBy,
	limitToLast,
	onSnapshot,
	serverTimestamp,
	writeBatch,
	runTransaction,
} from 'firebase/firestore';
import { db } from './config';

// ─── PDF Chunked Upload ───────────────────────────────────────────────────────
const CHUNK_SIZE = 600_000;

export async function uploadPdfChunked(file, roomId, onProgress) {
	const base64 = await new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result.split(',')[1]);
		reader.onerror = reject;
		reader.readAsDataURL(file);
	});

	const totalChunks = Math.ceil(base64.length / CHUNK_SIZE);
	onProgress?.(0);

	for (let i = 0; i < totalChunks; i++) {
		const chunk = base64.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
		await setDoc(doc(db, 'rooms', roomId, 'pdfChunks', String(i)), {
			index: i,
			data: chunk,
		});
		onProgress?.(Math.round(((i + 1) / totalChunks) * 100));
	}

	return totalChunks;
}

export async function downloadPdfChunked(roomId, totalChunks, onProgress) {
	const parts = [];
	for (let i = 0; i < totalChunks; i++) {
		const snap = await getDoc(doc(db, 'rooms', roomId, 'pdfChunks', String(i)));
		if (!snap.exists()) throw new Error(`Missing chunk ${i}`);
		parts.push(snap.data().data);
		onProgress?.(Math.round(((i + 1) / totalChunks) * 100));
	}
	return parts.join('');
}

// ─── USERS ────────────────────────────────────────────────────────────────────

/**
 * Create the user record, or fill in only the fields it is missing.
 * Never overwrites a value that is already stored. Runs in a transaction so it
 * cannot clobber a concurrent write (e.g. sign-up saving the chosen name/colour).
 */
export async function upsertUser({ uid, displayName, email, photoURL, color }) {
	const userRef = doc(db, 'users', uid);
	const defaults = {
		displayName: displayName || 'Reader',
		email: email || '',
		photoURL: photoURL || null,
		color: color || '#c2783a',
	};
	await runTransaction(db, async (tx) => {
		const snap = await tx.get(userRef);
		if (!snap.exists()) {
			tx.set(userRef, { ...defaults, createdAt: serverTimestamp(), lastSeen: serverTimestamp() });
			return;
		}
		const data = snap.data();
		const missing = {};
		for (const [key, value] of Object.entries(defaults)) {
			if (data[key] === undefined || data[key] === '') missing[key] = value;
		}
		if (data.createdAt === undefined) missing.createdAt = serverTimestamp();
		tx.update(userRef, { ...missing, lastSeen: serverTimestamp() });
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

export async function updateUser(uid, fields) {
	await updateDoc(doc(db, 'users', uid), {
		...fields,
		lastSeen: serverTimestamp(),
	});
}

// ─── ROOMS ────────────────────────────────────────────────────────────────────

export async function createRoom({
	roomId,
	hostId,
	hostName,
	bookTitle,
	totalChunks,
}) {
	const batch = writeBatch(db);

	batch.set(doc(db, 'rooms', roomId), {
		hostId,
		hostName,
		partnerId: null, // ← will be filled when partner joins
		partnerName: null,
		bookTitle,
		totalChunks,
		createdAt: serverTimestamp(),
		updatedAt: serverTimestamp(),
	});

	batch.set(doc(db, 'rooms', roomId, 'progress', hostId), {
		currentPage: 0,
		updatedAt: serverTimestamp(),
	});

	await batch.commit();
	return roomId;
}

export async function joinRoom({ roomId, userId, userName }) {
	const roomRef = doc(db, 'rooms', roomId);
	const snap = await getDoc(roomRef);
	if (!snap.exists()) throw new Error('Room not found');
	const data = snap.data();

	const batch = writeBatch(db);
	// ✅ Write both partnerId AND partnerName so the host can subscribe to partner's progress
	batch.update(roomRef, {
		partnerId: userId,
		partnerName: userName,
		updatedAt: serverTimestamp(),
	});

	const progressRef = doc(db, 'rooms', roomId, 'progress', userId);
	const progressSnap = await getDoc(progressRef);
	if (!progressSnap.exists()) {
		batch.set(progressRef, { currentPage: 0, updatedAt: serverTimestamp() });
	}

	await batch.commit();
	return data;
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

/**
 * Delete a room and everything under it (host only).
 * Subcollection docs go first, in batches of at most 450 deletes; the room doc
 * is deleted LAST, because the security rules check the room doc to allow the
 * subcollection deletes.
 */
export async function deleteRoom(roomId) {
	const roomRef = doc(db, 'rooms', roomId);
	const roomSnap = await getDoc(roomRef);
	if (!roomSnap.exists()) return;

	// Book chunks have known ids 0..totalChunks-1. Deleting by id avoids
	// downloading the whole book just to list it.
	const totalChunks = roomSnap.data().totalChunks || 0;
	const refs = [];
	for (let i = 0; i < totalChunks; i++) {
		refs.push(doc(db, 'rooms', roomId, 'pdfChunks', String(i)));
	}
	for (const sub of ['messages', 'progress', 'music']) {
		const snap = await getDocs(collection(db, 'rooms', roomId, sub));
		snap.forEach((d) => refs.push(d.ref));
	}

	for (let i = 0; i < refs.length; i += DELETE_BATCH_SIZE) {
		const batch = writeBatch(db);
		refs.slice(i, i + DELETE_BATCH_SIZE).forEach((r) => batch.delete(r));
		await batch.commit();
	}

	await deleteDoc(roomRef);
}

// ─── PROGRESS ─────────────────────────────────────────────────────────────────

export async function saveProgress({ roomId, userId, currentPage }) {
	await setDoc(
		doc(db, 'rooms', roomId, 'progress', userId),
		{ currentPage, updatedAt: serverTimestamp() },
		{ merge: true },
	);
}

export function subscribeToProgress({
	roomId,
	myUserId,
	partnerUserId,
	onChange,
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
		unsubPartner = onSnapshot(partnerRef, (snap) => {
			if (snap.exists()) partnerPage = snap.data().currentPage ?? 0;
			onChange({ myPage, partnerPage });
		});
	}

	return () => {
		unsubMe();
		unsubPartner();
	};
}

// ─── MESSAGES ─────────────────────────────────────────────────────────────────

export async function sendMessage({
	roomId,
	userId,
	name,
	color,
	text,
	page,
	replyTo,
}) {
	await addDoc(collection(db, 'rooms', roomId, 'messages'), {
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

// ─── MUSIC SYNC ───────────────────────────────────────────────────────────────

/** Host writes current playback state; partner subscribes to follow along */
export async function saveMusicState(roomId, state) {
	await setDoc(
		doc(db, 'rooms', roomId, 'music', 'state'),
		{ ...state, updatedAt: serverTimestamp() },
		{ merge: true },
	);
}

export function subscribeMusicState(roomId, onChange) {
	return onSnapshot(doc(db, 'rooms', roomId, 'music', 'state'), (snap) => {
		if (snap.exists()) onChange(snap.data());
	});
}

export function subscribeToMessages({ roomId, onChange }) {
	const q = query(
		collection(db, 'rooms', roomId, 'messages'),
		orderBy('ts', 'asc'),
		limitToLast(100), // newest 100, still in ascending order
	);
	return onSnapshot(q, (snapshot) => {
		const msgs = snapshot.docs.map((d) => ({
			id: d.id,
			...d.data(),
			ts: d.data().ts?.toMillis?.() ?? Date.now(),
		}));
		onChange(msgs);
	});
}
