// src/firebase/Useroom.js
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
	subscribeToProgress,
	subscribeToMessages,
	subscribeToRoom,
	updateMyRoomName,
	getUserCached,
	saveProgress,
	sendMessage as dbSendMessage,
} from './Db';

export function useRoom({
	roomId,
	myUserId,
	partnerUserId: seedPartnerUserId,
	myName,
	myColor,
}) {
	const [myPage, setMyPage] = useState(0);
	const [partnerPage, setPartnerPage] = useState(0);
	const [messages, setMessages] = useState([]);
	const [loaded, setLoaded] = useState(false);
	const [livePartner, setLivePartner] = useState(null);
	const [roomEnded, setRoomEnded] = useState(false);
	// Sender lookups for chat: names from the room doc, colours (and fallback
	// names) from each sender's user record, read once and cached.
	const [roomNames, setRoomNames] = useState({});
	const [userRecords, setUserRecords] = useState({});
	const [activePartnerId, setActivePartnerId] = useState(
		seedPartnerUserId || null,
	);

	const saveTimer = useRef(null);
	const nameCheckedRef = useRef(false);
	const myNameRef = useRef(myName);
	useEffect(() => { myNameRef.current = myName; }, [myName]);

	// ── 1. Subscribe to the room doc ────────────────────────────────────────────
	// Fires immediately on mount and on every change.
	// Works out which user is "me" and which is "partner" from the room doc,
	// so it correctly resolves livePartner for BOTH the host and the joining user.
	useEffect(() => {
		if (!roomId || !myUserId) return;
		nameCheckedRef.current = false;
		return subscribeToRoom(roomId, (roomData) => {
			// Room doc gone: the host ended the room.
			if (!roomData) { setRoomEnded(true); return; }
			setRoomEnded(false);
			const hostId = roomData.hostId || null;
			const hostName = roomData.hostName || null;
			const partnerId = roomData.partnerId || null;
			const partnerName = roomData.partnerName || null;

			setRoomNames({
				...(hostId && hostName ? { [hostId]: hostName } : {}),
				...(partnerId && partnerName ? { [partnerId]: partnerName } : {}),
			});

			const amHost = myUserId === hostId;

			// Once per opening: if my profile name differs from my name stored on
			// the room (I renamed myself since), update only my own name field.
			if (!nameCheckedRef.current) {
				nameCheckedRef.current = true;
				const field = amHost ? 'hostName' : partnerId === myUserId ? 'partnerName' : null;
				const currentName = myNameRef.current;
				if (field && currentName && roomData[field] !== currentName) {
					updateMyRoomName(roomId, field, currentName).catch((err) =>
						console.warn('Could not update my name on the room:', err),
					);
				}
			}

			if (amHost) {
				// I am the host — my partner is whoever joined as partnerId
				if (partnerId && partnerName) {
					setLivePartner((prev) => ({
						userId: partnerId,
						name: partnerName,
						color: prev?.userId === partnerId ? prev?.color : undefined,
					}));
					setActivePartnerId((prev) => (prev === partnerId ? prev : partnerId));
				}
			} else {
				// I am the joining user — my partner is the host
				if (hostId && hostName) {
					setLivePartner((prev) => ({
						userId: hostId,
						name: hostName,
						color: prev?.userId === hostId ? prev?.color : undefined,
					}));
					setActivePartnerId((prev) => (prev === hostId ? prev : hostId));
				}
			}
		});
	}, [roomId, myUserId]);

	// ── 2. Subscribe to progress ─────────────────────────────────────────────────
	// Re-runs whenever activePartnerId changes so both sides track each other live
	useEffect(() => {
		if (!roomId || !myUserId) return;

		const unsub = subscribeToProgress({
			roomId,
			myUserId,
			partnerUserId: activePartnerId,
			onChange: ({ myPage: mp, partnerPage: pp }) => {
				setMyPage(mp);
				setPartnerPage(pp);
				setLoaded(true);
			},
		});

		return unsub;
	}, [roomId, myUserId, activePartnerId]);

	// ── 3. Subscribe to messages ─────────────────────────────────────────────────
	useEffect(() => {
		if (!roomId) return;
		return subscribeToMessages({ roomId, onChange: setMessages });
	}, [roomId]);

	// ── 4. Load each sender's user record once (for name/colour) ───────────────
	const senderIds = useMemo(() => {
		const ids = new Set(Object.keys(roomNames));
		for (const m of messages) {
			if (m.userId) ids.add(m.userId);
			if (m.replyTo?.userId) ids.add(m.replyTo.userId);
		}
		return [...ids].sort().join(',');
	}, [messages, roomNames]);

	useEffect(() => {
		if (!senderIds) return;
		let alive = true;
		for (const uid of senderIds.split(',')) {
			getUserCached(uid)
				.then((rec) => {
					if (alive) setUserRecords((r) => (r[uid] ? r : { ...r, [uid]: rec || {} }));
				})
				.catch((err) => console.warn('Could not load user', uid, err));
		}
		return () => { alive = false; };
	}, [senderIds]);

	// Show names/colours by the message's userId, never the name/color stored
	// on the message (which the sender could set to anything).
	const resolvedMessages = useMemo(() => {
		const nameFor = (uid) => roomNames[uid] || userRecords[uid]?.displayName || 'Reader';
		const colorFor = (uid) => userRecords[uid]?.color || '#999';
		return messages.map((m) => ({
			...m,
			name: nameFor(m.userId),
			color: colorFor(m.userId),
			...(m.replyTo ? { replyTo: { ...m.replyTo, name: nameFor(m.replyTo.userId) } } : {}),
		}));
	}, [messages, roomNames, userRecords]);

	const partnerColor = livePartner ? userRecords[livePartner.userId]?.color : undefined;
	const resolvedPartner = useMemo(
		() => (livePartner ? { ...livePartner, color: livePartner.color ?? partnerColor } : null),
		[livePartner, partnerColor],
	);

	// ── Save page (debounced 600ms) ──────────────────────────────────────────────
	const savePage = useCallback(
		(page) => {
			setMyPage(page);
			clearTimeout(saveTimer.current);
			saveTimer.current = setTimeout(() => {
				if (roomId && myUserId) {
					saveProgress({ roomId, userId: myUserId, currentPage: page }).catch(
						console.error,
					);
				}
			}, 600);
		},
		[roomId, myUserId],
	);

	// ── Send message ─────────────────────────────────────────────────────────────
	const sendMessage = useCallback(
		(text, page, replyTo = null) => {
			if (!roomId || !myUserId) return;
			dbSendMessage({
				roomId,
				userId: myUserId,
				name: myName,
				color: myColor,
				text,
				page,
				replyTo,
			}).catch(console.error);
		},
		[roomId, myUserId, myName, myColor],
	);

	return {
		myPage,
		partnerPage,
		messages: resolvedMessages,
		savePage,
		sendMessage,
		loaded,
		livePartner: resolvedPartner,
		roomEnded,
	};
}
