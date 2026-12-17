// Firestore security rules tests. Run with: npm run test:rules
// (starts the Firestore emulator via the Firebase CLI; needs Java 21+).
import { readFileSync } from 'node:fs';
import { describe, it, before, after, beforeEach } from 'node:test';
import {
	initializeTestEnvironment,
	assertSucceeds,
	assertFails,
} from '@firebase/rules-unit-testing';
import {
	doc,
	getDoc,
	getDocs,
	setDoc,
	updateDoc,
	deleteDoc,
	addDoc,
	collection,
	query,
	where,
	writeBatch,
	serverTimestamp,
	arrayUnion,
	arrayRemove,
	FieldPath,
	Timestamp,
	orderBy,
	limitToLast,
} from 'firebase/firestore';

const HOST = 'alice';
const PARTNER = 'bob';
const STRANGER = 'carol';
const OPEN_ROOM = 'OPEN01'; // host alice, no partner yet
const FULL_ROOM = 'FULL01'; // host alice, partner bob

let testEnv;

const dbFor = (uid) => testEnv.authenticatedContext(uid).firestore();

async function seed() {
	await testEnv.withSecurityRulesDisabled(async (ctx) => {
		const db = ctx.firestore();
		for (const uid of [HOST, PARTNER, STRANGER]) {
			await setDoc(doc(db, 'users', uid), { displayName: uid, color: '#c2783a', email: `${uid}@example.com` });
		}
		await setDoc(doc(db, 'rooms', OPEN_ROOM), {
			hostId: HOST, hostName: 'Alice', partnerId: null, partnerName: null,
			bookTitle: 'Book', totalChunks: 1,
		});
		await setDoc(doc(db, 'rooms', FULL_ROOM), {
			hostId: HOST, hostName: 'Alice', partnerId: PARTNER, partnerName: 'Bob',
			bookTitle: 'Book', totalChunks: 2,
		});
		for (const roomId of [OPEN_ROOM, FULL_ROOM]) {
			await setDoc(doc(db, 'rooms', roomId, 'pdfChunks', '0'), { index: 0, data: 'AAAA' });
			await setDoc(doc(db, 'rooms', roomId, 'progress', HOST), { currentPage: 3 });
			await setDoc(doc(db, 'rooms', roomId, 'messages', 'm1'), { userId: HOST, name: 'Alice', text: 'hi' });
			await setDoc(doc(db, 'rooms', roomId, 'music', 'state'), { isPlaying: false });
		}
		await setDoc(doc(db, 'rooms', FULL_ROOM, 'pdfChunks', '1'), { index: 1, data: 'BBBB' });
		await setDoc(doc(db, 'rooms', FULL_ROOM, 'progress', PARTNER), { currentPage: 5 });
		await setDoc(doc(db, 'rooms', FULL_ROOM, 'messages', 'm2'), { userId: PARTNER, name: 'Bob', text: 'hey' });
	});
}

// Mirrors joinRoom() in src/Db.js (re-joining keeps the original partnerJoinedAt).
async function join(db, roomId, uid, name) {
	const roomSnap = await getDoc(doc(db, 'rooms', roomId));
	const rejoin = roomSnap.data()?.partnerId === uid;
	const progressRef = doc(db, 'rooms', roomId, 'progress', uid);
	const progressSnap = await getDoc(progressRef);
	const batch = writeBatch(db);
	batch.update(doc(db, 'rooms', roomId), {
		partnerId: uid, partnerName: name, updatedAt: serverTimestamp(),
		...(rejoin ? {} : { partnerJoinedAt: serverTimestamp() }),
	});
	if (!progressSnap.exists()) batch.set(progressRef, { currentPage: 0, updatedAt: serverTimestamp() });
	await batch.commit();
}

before(async () => {
	testEnv = await initializeTestEnvironment({
		projectId: 'demo-pageturn',
		firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
	});
});
after(async () => { await testEnv?.cleanup(); });
beforeEach(async () => { await testEnv.clearFirestore(); await seed(); });

// Mirrors leaveRoom() in src/Db.js.
async function leave(db, roomId, uid) {
	const batch = writeBatch(db);
	batch.update(doc(db, 'rooms', roomId), { partnerId: null, partnerName: null, partnerJoinedAt: null, updatedAt: serverTimestamp() });
	batch.delete(doc(db, 'rooms', roomId, 'progress', uid));
	await batch.commit();
}

describe('listing my rooms ("My books")', () => {
	const rooms = (db) => collection(db, 'rooms');
	it('the host can list the rooms they host', async () => {
		const snap = await assertSucceeds(getDocs(query(rooms(dbFor(HOST)), where('hostId', '==', HOST))));
		if (snap.size !== 2) throw new Error(`expected 2 rooms, got ${snap.size}`);
	});
	it('the partner can list the rooms they joined', async () => {
		const snap = await assertSucceeds(getDocs(query(rooms(dbFor(PARTNER)), where('partnerId', '==', PARTNER))));
		if (snap.size !== 1) throw new Error(`expected 1 room, got ${snap.size}`);
	});
	it('nobody can list all rooms', async () => {
		await assertFails(getDocs(rooms(dbFor(HOST))));
		await assertFails(getDocs(rooms(dbFor(STRANGER))));
	});
	it("cannot list another user's rooms", async () => {
		await assertFails(getDocs(query(rooms(dbFor(STRANGER)), where('hostId', '==', HOST))));
		await assertFails(getDocs(query(rooms(dbFor(STRANGER)), where('partnerId', '==', PARTNER))));
		await assertFails(getDocs(query(rooms(dbFor(HOST)), where('partnerId', '==', PARTNER))));
	});
	it('signed-out users cannot list rooms', async () => {
		await assertFails(getDocs(query(rooms(testEnv.unauthenticatedContext().firestore()), where('hostId', '==', HOST))));
	});
});

describe('leaving a room', () => {
	it('the partner can leave: clears partnerId/partnerName and deletes their own progress', async () => {
		await assertSucceeds(leave(dbFor(PARTNER), FULL_ROOM, PARTNER));
	});
	it('after the partner left, someone else can join', async () => {
		await leave(dbFor(PARTNER), FULL_ROOM, PARTNER);
		await assertSucceeds(join(dbFor(STRANGER), FULL_ROOM, STRANGER, 'Carol'));
	});
	it('the partner cannot change anything else while leaving', async () => {
		const db = dbFor(PARTNER);
		await assertFails(updateDoc(doc(db, 'rooms', FULL_ROOM), { partnerId: null, partnerName: null, bookTitle: 'Mine now' }));
		await assertFails(updateDoc(doc(db, 'rooms', FULL_ROOM), { partnerId: null, partnerName: null, hostId: PARTNER }));
		await assertFails(updateDoc(doc(db, 'rooms', FULL_ROOM), { partnerId: null, partnerName: null, totalChunks: 0 }));
		await assertFails(updateDoc(doc(db, 'rooms', FULL_ROOM), { partnerId: STRANGER, partnerName: 'Carol' }));
	});
	it("the partner cannot delete the host's progress while leaving", async () => {
		const db = dbFor(PARTNER);
		const batch = writeBatch(db);
		batch.update(doc(db, 'rooms', FULL_ROOM), { partnerId: null, partnerName: null });
		batch.delete(doc(db, 'rooms', FULL_ROOM, 'progress', HOST));
		await assertFails(batch.commit());
	});
	it('the partner cannot delete their own progress without leaving', async () => {
		await assertFails(deleteDoc(doc(dbFor(PARTNER), 'rooms', FULL_ROOM, 'progress', PARTNER)));
	});
	it('a stranger cannot clear the partner', async () => {
		await assertFails(updateDoc(doc(dbFor(STRANGER), 'rooms', FULL_ROOM), { partnerId: null, partnerName: null }));
		await assertFails(leave(dbFor(STRANGER), FULL_ROOM, PARTNER));
	});
	it('the host cannot clear the partner either', async () => {
		await assertFails(updateDoc(doc(dbFor(HOST), 'rooms', FULL_ROOM), { partnerId: null, partnerName: null }));
	});
});

describe('creating rooms', () => {
	it('host can create a room with their own progress in one batch (as createRoom does)', async () => {
		const db = dbFor(HOST);
		const batch = writeBatch(db);
		batch.set(doc(db, 'rooms', 'NEW001'), { hostId: HOST, hostName: 'Alice', partnerId: null, partnerName: null, bookTitle: 'B', totalChunks: 0 });
		batch.set(doc(db, 'rooms', 'NEW001', 'progress', HOST), { currentPage: 0 });
		await assertSucceeds(batch.commit());
	});
	it('cannot create a room for someone else or with a partner already set', async () => {
		const db = dbFor(STRANGER);
		await assertFails(setDoc(doc(db, 'rooms', 'NEW002'), { hostId: HOST, partnerId: null }));
		await assertFails(setDoc(doc(db, 'rooms', 'NEW003'), { hostId: STRANGER, partnerId: PARTNER }));
	});
	it("creating over someone else's room code is refused (the app retries with a new code)", async () => {
		await assertFails(setDoc(doc(dbFor(STRANGER), 'rooms', OPEN_ROOM), { hostId: STRANGER, partnerId: null }));
	});
});

describe('a. reading rooms', () => {
	it('a stranger can get one room by its code', async () => {
		await assertSucceeds(getDoc(doc(dbFor(STRANGER), 'rooms', OPEN_ROOM)));
	});
	it('nobody can list rooms', async () => {
		await assertFails(getDocs(collection(dbFor(STRANGER), 'rooms')));
		await assertFails(getDocs(collection(dbFor(HOST), 'rooms')));
	});
	it('signed-out users cannot get a room', async () => {
		await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'rooms', OPEN_ROOM)));
	});
});

describe('b. strangers cannot read room contents', () => {
	for (const [sub, id] of [['pdfChunks', '0'], ['messages', 'm1'], ['progress', HOST], ['music', 'state']]) {
		it(`cannot get or list ${sub}`, async () => {
			const db = dbFor(STRANGER);
			await assertFails(getDoc(doc(db, 'rooms', FULL_ROOM, sub, id)));
			await assertFails(getDocs(collection(db, 'rooms', FULL_ROOM, sub)));
		});
	}
});

describe('c. joining', () => {
	it('a stranger can join an empty room as themselves (with their progress doc)', async () => {
		await assertSucceeds(join(dbFor(STRANGER), OPEN_ROOM, STRANGER, 'Carol'));
	});
	it('cannot join when a partner is already set', async () => {
		await assertFails(join(dbFor(STRANGER), FULL_ROOM, STRANGER, 'Carol'));
	});
	it('cannot set partnerId to another user', async () => {
		await assertFails(updateDoc(doc(dbFor(STRANGER), 'rooms', OPEN_ROOM), { partnerId: PARTNER, partnerName: 'Bob' }));
	});
	it('cannot change hostId or any other field while joining', async () => {
		const ref = doc(dbFor(STRANGER), 'rooms', OPEN_ROOM);
		await assertFails(updateDoc(ref, { partnerId: STRANGER, partnerName: 'Carol', hostId: STRANGER }));
		await assertFails(updateDoc(ref, { partnerId: STRANGER, partnerName: 'Carol', bookTitle: 'Mine now' }));
		await assertFails(updateDoc(ref, { partnerId: STRANGER, partnerName: 'Carol', totalChunks: 99 }));
	});
	it('the partner can re-join (re-write their name)', async () => {
		await assertSucceeds(join(dbFor(PARTNER), FULL_ROOM, PARTNER, 'Bobby'));
	});
	it('cannot change another field even with a valid partnerJoinedAt', async () => {
		await assertFails(updateDoc(doc(dbFor(STRANGER), 'rooms', OPEN_ROOM), {
			partnerId: STRANGER, partnerName: 'Carol', partnerJoinedAt: serverTimestamp(), bookTitle: 'Mine now',
		}));
	});
});

describe('chat history for a new partner (partnerJoinedAt)', () => {
	const ROOM = 'HIST01';
	const messages = (uid) => collection(dbFor(uid), 'rooms', ROOM, 'messages');
	// The query useRoom makes for a partner: from partnerJoinedAt on, newest 100.
	const partnerQuery = (uid, joinedAt) =>
		query(messages(uid), where('ts', '>=', joinedAt), orderBy('ts', 'asc'), limitToLast(100));
	const joinedAt = async (uid) => (await getDoc(doc(dbFor(uid), 'rooms', ROOM))).data().partnerJoinedAt;

	beforeEach(async () => {
		// Bob was the partner and chatted with Alice an hour ago, then left.
		await testEnv.withSecurityRulesDisabled(async (ctx) => {
			const db = ctx.firestore();
			const hourAgo = Timestamp.fromMillis(Date.now() - 3_600_000);
			await setDoc(doc(db, 'rooms', ROOM), {
				hostId: HOST, hostName: 'Alice', partnerId: null, partnerName: null, partnerJoinedAt: null,
				bookTitle: 'Book', totalChunks: 1,
			});
			await setDoc(doc(db, 'rooms', ROOM, 'messages', 'old'), { userId: PARTNER, text: 'secret', ts: hourAgo });
		});
		await join(dbFor(STRANGER), ROOM, STRANGER, 'Carol');
		await setDoc(doc(dbFor(HOST), 'rooms', ROOM, 'messages', 'new'), { userId: HOST, text: 'welcome', ts: serverTimestamp() });
	});

	it('joining stores partnerJoinedAt as the server time', async () => {
		if (!(await joinedAt(STRANGER))) throw new Error('partnerJoinedAt missing');
	});
	it('a new partner cannot read a message from before they joined, by id', async () => {
		await assertFails(getDoc(doc(messages(STRANGER), 'old')));
	});
	it('a new partner cannot read earlier messages by query', async () => {
		await assertFails(getDocs(messages(STRANGER)));
		await assertFails(getDocs(query(messages(STRANGER), orderBy('ts', 'asc'), limitToLast(100))));
		await assertFails(getDocs(query(messages(STRANGER), where('ts', '>=', Timestamp.fromMillis(0)))));
	});
	it('a new partner reads messages sent after joining (the app\'s query)', async () => {
		await assertSucceeds(getDoc(doc(messages(STRANGER), 'new')));
		const snap = await assertSucceeds(getDocs(partnerQuery(STRANGER, await joinedAt(STRANGER))));
		const ids = snap.docs.map((d) => d.id).join(',');
		if (ids !== 'new') throw new Error(`expected only "new", got "${ids}"`);
	});
	it('the host reads messages from before and after the partner joined', async () => {
		await assertSucceeds(getDoc(doc(messages(HOST), 'old')));
		await assertSucceeds(getDoc(doc(messages(HOST), 'new')));
		const snap = await assertSucceeds(getDocs(messages(HOST)));
		if (snap.size !== 2) throw new Error(`expected 2 messages, got ${snap.size}`);
	});
	it('a partner in a room without partnerJoinedAt reads everything', async () => {
		await assertSucceeds(getDoc(doc(dbFor(PARTNER), 'rooms', FULL_ROOM, 'messages', 'm1')));
		const snap = await assertSucceeds(getDocs(collection(dbFor(PARTNER), 'rooms', FULL_ROOM, 'messages')));
		if (snap.size !== 2) throw new Error(`expected 2 messages, got ${snap.size}`);
	});
	it('a backdated or missing partnerJoinedAt on join is refused', async () => {
		const ref = doc(dbFor(STRANGER), 'rooms', OPEN_ROOM);
		await assertFails(updateDoc(ref, {
			partnerId: STRANGER, partnerName: 'Carol', partnerJoinedAt: Timestamp.fromMillis(Date.now() - 3_600_000),
		}));
		await assertFails(updateDoc(ref, { partnerId: STRANGER, partnerName: 'Carol' }));
	});
	it('the partner cannot move partnerJoinedAt after joining', async () => {
		await assertFails(updateDoc(doc(dbFor(STRANGER), 'rooms', ROOM), { partnerJoinedAt: Timestamp.fromMillis(0) }));
		await assertFails(updateDoc(doc(dbFor(STRANGER), 'rooms', ROOM), { partnerJoinedAt: null }));
	});
	it('the host cannot write partnerJoinedAt', async () => {
		await assertFails(updateDoc(doc(dbFor(HOST), 'rooms', ROOM), { partnerJoinedAt: Timestamp.fromMillis(0) }));
		await assertFails(updateDoc(doc(dbFor(HOST), 'rooms', ROOM), { partnerJoinedAt: null }));
	});
	it('leaving must clear partnerJoinedAt', async () => {
		const db = dbFor(STRANGER);
		const batch = writeBatch(db);
		batch.update(doc(db, 'rooms', ROOM), { partnerId: null, partnerName: null, updatedAt: serverTimestamp() });
		batch.delete(doc(db, 'rooms', ROOM, 'progress', STRANGER));
		await assertFails(batch.commit());
		await assertSucceeds(leave(db, ROOM, STRANGER));
	});
	it('the next partner after a leave does not see the previous partner\'s chat', async () => {
		await setDoc(doc(dbFor(STRANGER), 'rooms', ROOM, 'messages', 'carol1'), { userId: STRANGER, text: 'bye', ts: serverTimestamp() });
		await leave(dbFor(STRANGER), ROOM, STRANGER);
		await new Promise((r) => setTimeout(r, 5)); // the next join gets a later server time
		await join(dbFor(PARTNER), ROOM, PARTNER, 'Bob');
		await assertFails(getDoc(doc(messages(PARTNER), 'carol1')));
		const snap = await assertSucceeds(getDocs(partnerQuery(PARTNER, await joinedAt(PARTNER))));
		if (snap.size !== 0) throw new Error(`expected no messages, got ${snap.size}`);
	});
});

describe('d. host cannot join own room', () => {
	it('host cannot set themselves as partner', async () => {
		await assertFails(join(dbFor(HOST), OPEN_ROOM, HOST, 'Alice'));
	});
	it('host cannot set or replace the partner', async () => {
		await assertFails(updateDoc(doc(dbFor(HOST), 'rooms', OPEN_ROOM), { partnerId: STRANGER }));
		await assertFails(updateDoc(doc(dbFor(HOST), 'rooms', FULL_ROOM), { partnerId: null }));
	});
	it('host can still update book fields (setRoomBookUploaded)', async () => {
		await assertSucceeds(updateDoc(doc(dbFor(HOST), 'rooms', OPEN_ROOM), { totalChunks: 4, updatedAt: serverTimestamp() }));
	});
});

describe('e. partner updates', () => {
	it('partner cannot change hostId or partnerId', async () => {
		const ref = doc(dbFor(PARTNER), 'rooms', FULL_ROOM);
		await assertFails(updateDoc(ref, { hostId: PARTNER }));
		await assertFails(updateDoc(ref, { partnerId: STRANGER }));
		await assertFails(updateDoc(ref, { partnerId: null }));
	});
	it('partner cannot change other room fields', async () => {
		await assertFails(updateDoc(doc(dbFor(PARTNER), 'rooms', FULL_ROOM), { totalChunks: 0 }));
	});
});

describe('room names stay current (updateMyRoomName)', () => {
	it('the host can update their own hostName', async () => {
		await assertSucceeds(updateDoc(doc(dbFor(HOST), 'rooms', FULL_ROOM), { hostName: 'Alicia', updatedAt: serverTimestamp() }));
	});
	it('the partner can update their own partnerName', async () => {
		await assertSucceeds(updateDoc(doc(dbFor(PARTNER), 'rooms', FULL_ROOM), { partnerName: 'Robert', updatedAt: serverTimestamp() }));
	});
	it("neither can rename the other reader", async () => {
		await assertFails(updateDoc(doc(dbFor(HOST), 'rooms', FULL_ROOM), { partnerName: 'X', updatedAt: serverTimestamp() }));
		await assertFails(updateDoc(doc(dbFor(PARTNER), 'rooms', FULL_ROOM), { hostName: 'X', updatedAt: serverTimestamp() }));
	});
});

describe('f. pdfChunks', () => {
	it('only the host can write chunks', async () => {
		await assertSucceeds(setDoc(doc(dbFor(HOST), 'rooms', FULL_ROOM, 'pdfChunks', '2'), { index: 2, data: 'CC' }));
		await assertFails(setDoc(doc(dbFor(PARTNER), 'rooms', FULL_ROOM, 'pdfChunks', '2'), { index: 2, data: 'XX' }));
		await assertFails(setDoc(doc(dbFor(STRANGER), 'rooms', FULL_ROOM, 'pdfChunks', '2'), { index: 2, data: 'XX' }));
	});
	it('the partner can read chunks', async () => {
		await assertSucceeds(getDoc(doc(dbFor(PARTNER), 'rooms', FULL_ROOM, 'pdfChunks', '0')));
	});
	it('chunks cannot be written before the room exists', async () => {
		await assertFails(setDoc(doc(dbFor(HOST), 'rooms', 'NOROOM', 'pdfChunks', '0'), { index: 0, data: 'AA' }));
	});
});

describe('g. progress', () => {
	it('a reader can write their own progress but not the other reader\'s', async () => {
		const db = dbFor(PARTNER);
		await assertSucceeds(setDoc(doc(db, 'rooms', FULL_ROOM, 'progress', PARTNER), { currentPage: 9 }, { merge: true }));
		await assertFails(setDoc(doc(db, 'rooms', FULL_ROOM, 'progress', HOST), { currentPage: 0 }, { merge: true }));
		await assertFails(setDoc(doc(dbFor(HOST), 'rooms', FULL_ROOM, 'progress', PARTNER), { currentPage: 0 }, { merge: true }));
	});
	it('both readers can read each other\'s progress', async () => {
		await assertSucceeds(getDoc(doc(dbFor(PARTNER), 'rooms', FULL_ROOM, 'progress', HOST)));
		await assertSucceeds(getDoc(doc(dbFor(HOST), 'rooms', FULL_ROOM, 'progress', PARTNER)));
	});
	it('a stranger cannot write progress in a room they are not in', async () => {
		await assertFails(setDoc(doc(dbFor(STRANGER), 'rooms', FULL_ROOM, 'progress', STRANGER), { currentPage: 1 }));
	});
});

describe('h. messages', () => {
	it('members can post only with their own userId', async () => {
		await assertSucceeds(addDoc(collection(dbFor(PARTNER), 'rooms', FULL_ROOM, 'messages'), { userId: PARTNER, text: 'ok' }));
		await assertSucceeds(addDoc(collection(dbFor(HOST), 'rooms', FULL_ROOM, 'messages'), { userId: HOST, text: 'ok' }));
		await assertFails(addDoc(collection(dbFor(PARTNER), 'rooms', FULL_ROOM, 'messages'), { userId: HOST, text: 'spoof' }));
	});
	it('non-members cannot post, even as themselves', async () => {
		await assertFails(addDoc(collection(dbFor(STRANGER), 'rooms', FULL_ROOM, 'messages'), { userId: STRANGER, text: 'hi' }));
	});
	it('members can read the chat', async () => {
		await assertSucceeds(getDocs(collection(dbFor(PARTNER), 'rooms', FULL_ROOM, 'messages')));
	});
});

describe('reactions on messages', () => {
	const msg = (uid) => doc(dbFor(uid), 'rooms', FULL_ROOM, 'messages', 'm1');
	it('a member can add and remove their own reaction', async () => {
		await assertSucceeds(updateDoc(msg(PARTNER), new FieldPath('reactions', PARTNER), arrayUnion('❤️')));
		await assertSucceeds(updateDoc(msg(PARTNER), new FieldPath('reactions', PARTNER), arrayUnion('🔥')));
		await assertSucceeds(updateDoc(msg(PARTNER), new FieldPath('reactions', PARTNER), arrayRemove('❤️')));
		await assertSucceeds(updateDoc(msg(HOST), new FieldPath('reactions', HOST), arrayUnion('😂')));
	});
	it("a member cannot change the other reader's reaction", async () => {
		await assertSucceeds(updateDoc(msg(HOST), new FieldPath('reactions', HOST), arrayUnion('😂')));
		await assertFails(updateDoc(msg(PARTNER), new FieldPath('reactions', HOST), arrayRemove('😂')));
		await assertFails(updateDoc(msg(PARTNER), new FieldPath('reactions', HOST), arrayUnion('🔥')));
		await assertFails(updateDoc(msg(PARTNER), { reactions: { [PARTNER]: ['❤️'] } })); // wipes host's too
	});
	it('a member cannot change the message text or userId', async () => {
		await assertFails(updateDoc(msg(PARTNER), { text: 'edited' }));
		await assertFails(updateDoc(msg(HOST), { userId: PARTNER }));
		await assertFails(updateDoc(msg(PARTNER), { text: 'edited', [`reactions.${PARTNER}`]: ['❤️'] }));
	});
	it('a stranger cannot update a message', async () => {
		await assertFails(updateDoc(msg(STRANGER), new FieldPath('reactions', STRANGER), arrayUnion('❤️')));
	});
	it('re-sending with the same clientId cannot overwrite a sent message', async () => {
		const ref = doc(dbFor(PARTNER), 'rooms', FULL_ROOM, 'messages', 'client-123');
		await assertSucceeds(setDoc(ref, { clientId: 'client-123', userId: PARTNER, text: 'hi' }));
		await assertFails(setDoc(ref, { clientId: 'client-123', userId: PARTNER, text: 'hi' }));
	});
});

describe('typing indicator', () => {
	it('a reader can set and clear typingAt on their own progress doc only', async () => {
		const own = doc(dbFor(PARTNER), 'rooms', FULL_ROOM, 'progress', PARTNER);
		await assertSucceeds(setDoc(own, { typingAt: serverTimestamp() }, { merge: true }));
		await assertSucceeds(setDoc(own, { typingAt: null }, { merge: true }));
		await assertFails(setDoc(doc(dbFor(PARTNER), 'rooms', FULL_ROOM, 'progress', HOST), { typingAt: serverTimestamp() }, { merge: true }));
	});
});

describe('room-open stamp (server clock estimate)', () => {
	it('a reader can stamp openedAt on their own progress doc only; a stranger cannot', async () => {
		await assertSucceeds(setDoc(doc(dbFor(HOST), 'rooms', FULL_ROOM, 'progress', HOST), { openedAt: serverTimestamp() }, { merge: true }));
		await assertSucceeds(setDoc(doc(dbFor(PARTNER), 'rooms', FULL_ROOM, 'progress', PARTNER), { openedAt: serverTimestamp() }, { merge: true }));
		await assertFails(setDoc(doc(dbFor(HOST), 'rooms', FULL_ROOM, 'progress', PARTNER), { openedAt: serverTimestamp() }, { merge: true }));
		await assertFails(setDoc(doc(dbFor(STRANGER), 'rooms', FULL_ROOM, 'progress', STRANGER), { openedAt: serverTimestamp() }, { merge: true }));
	});
});

describe('i. deleting a room', () => {
	it('the host can delete all subcollection docs and then the room (as deleteRoom does)', async () => {
		const db = dbFor(HOST);
		const refs = [doc(db, 'rooms', FULL_ROOM, 'pdfChunks', '0'), doc(db, 'rooms', FULL_ROOM, 'pdfChunks', '1')];
		for (const sub of ['messages', 'progress', 'music']) {
			const snap = await assertSucceeds(getDocs(collection(db, 'rooms', FULL_ROOM, sub)));
			snap.forEach((d) => refs.push(d.ref));
		}
		const batch = writeBatch(db);
		refs.forEach((r) => batch.delete(r));
		await assertSucceeds(batch.commit());
		await assertSucceeds(deleteDoc(doc(db, 'rooms', FULL_ROOM)));
	});
	it('the partner cannot delete the room or its contents', async () => {
		const db = dbFor(PARTNER);
		await assertFails(deleteDoc(doc(db, 'rooms', FULL_ROOM)));
		await assertFails(deleteDoc(doc(db, 'rooms', FULL_ROOM, 'pdfChunks', '0')));
		await assertFails(deleteDoc(doc(db, 'rooms', FULL_ROOM, 'messages', 'm1')));
	});
	it('once the room doc is gone, its leftovers can no longer be deleted (why the room goes last)', async () => {
		const db = dbFor(HOST);
		await assertSucceeds(deleteDoc(doc(db, 'rooms', FULL_ROOM)));
		await assertFails(deleteDoc(doc(db, 'rooms', FULL_ROOM, 'messages', 'm1')));
	});
});

describe('j. users', () => {
	it('nobody can list users', async () => {
		await assertFails(getDocs(collection(dbFor(STRANGER), 'users')));
	});
	it("nobody can write another user's record", async () => {
		const db = dbFor(STRANGER);
		await assertFails(setDoc(doc(db, 'users', HOST), { displayName: 'hacked' }, { merge: true }));
		await assertFails(updateDoc(doc(db, 'users', HOST), { color: '#000' }));
	});
	it('a user can write their own record', async () => {
		await assertSucceeds(setDoc(doc(dbFor(STRANGER), 'users', STRANGER), { displayName: 'Carol' }, { merge: true }));
	});
	it("a signed-in user can get another user's record (chat colours need it)", async () => {
		await assertSucceeds(getDoc(doc(dbFor(STRANGER), 'users', HOST)));
	});
});
