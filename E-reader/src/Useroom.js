// src/Useroom.js
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
	subscribeToProgress,
	subscribeToMessages,
	subscribeToRoom,
	updateMyRoomName,
	getUserCached,
	setTyping,
	setMyReaction,
	saveProgress,
	markRoomOpened,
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
	// Name of the partner who just left this room (host's view), until dismissed.
	const [partnerLeft, setPartnerLeft] = useState(null);
	const lastPartnerRef = useRef(null); // { id, name } from the previous room snapshot
	// Sender lookups for chat: names from the room doc, colours (and fallback
	// names) from each sender's user record, read once and cached.
	const [roomNames, setRoomNames] = useState({});
	const [userRecords, setUserRecords] = useState({});
	// Which messages I may read, from the room doc: { roomId, since }. since is
	// null for the host (everything) and the partner's partnerJoinedAt in ms
	// otherwise (null when the room has none). Unknown until the room loads.
	const [chatAccess, setChatAccess] = useState(null);
	const [activePartnerId, setActivePartnerId] = useState(
		seedPartnerUserId || null,
	);

	const saveTimer = useRef(null);

	// "Partner is typing": shown for 5 s after each new typingAt from the
	// partner (local timer, no clock comparison).
	const [partnerTyping, setPartnerTyping] = useState(false);
	const typingTimerRef = useRef(null);
	const lastPartnerTypingAt = useRef(null);
	const hidePartnerTyping = useCallback(() => {
		clearTimeout(typingTimerRef.current);
		setPartnerTyping(false);
	}, []);
	useEffect(() => () => clearTimeout(typingTimerRef.current), []);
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
		lastPartnerRef.current = null;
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
			const since = amHost ? null : roomData.partnerJoinedAt?.toMillis?.() ?? null;
			setChatAccess((prev) => (prev?.roomId === roomId && prev.since === since ? prev : { roomId, since }));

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
				// My partner left (seen while I'm in the room): back to waiting.
				const previous = lastPartnerRef.current;
				lastPartnerRef.current = partnerId ? { id: partnerId, name: partnerName } : null;
				if (!partnerId && previous) {
					setPartnerLeft(previous.name || 'Your partner');
					setLivePartner({ userId: 'pending', name: 'Waiting…', color: '#999' });
					setActivePartnerId(null);
					hidePartnerTyping();
					return;
				}
				if (partnerId) setPartnerLeft(null);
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
	}, [roomId, myUserId, hidePartnerTyping]);

	// ── 1b. Stamp openedAt on my progress doc (gives the server clock estimate) ──
	useEffect(() => {
		if (!roomId || !myUserId) return;
		markRoomOpened({ roomId, userId: myUserId }).catch((e) => console.warn('openedAt:', e));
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
			onPartnerTyping: (typingAt, isFirst) => {
				const previous = lastPartnerTypingAt.current;
				lastPartnerTypingAt.current = typingAt;
				if (isFirst) return; // ignore the value present when we subscribe
				if (typingAt === null) { hidePartnerTyping(); return; }
				if (typingAt !== previous) {
					setPartnerTyping(true);
					clearTimeout(typingTimerRef.current);
					typingTimerRef.current = setTimeout(() => setPartnerTyping(false), 5000);
				}
			},
		});

		return unsub;
	}, [roomId, myUserId, activePartnerId, hidePartnerTyping]);

	// ── 3. Subscribe to messages ─────────────────────────────────────────────────
	// A new message from the other reader hides their typing indicator at once.
	// Waits for the room doc: the partner's query must carry the same time
	// filter as the rules (only messages from when they joined).
	const chatSince = chatAccess?.roomId === roomId ? chatAccess.since : undefined;
	useEffect(() => {
		if (!roomId || chatSince === undefined) return;
		let seen = null;
		return subscribeToMessages({
			roomId,
			since: chatSince,
			onChange: (msgs) => {
				if (seen && msgs.some((m) => m.userId !== myUserId && !seen.has(m.id))) hidePartnerTyping();
				seen = new Set(msgs.map((m) => m.id));
				setMessages(msgs);
			},
		});
	}, [roomId, myUserId, chatSince, hidePartnerTyping]);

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

	// ── My typing state (written to my progress doc) ────────────────────────────
	// typingAt is written at most once every 3 s while typing, and set back to
	// null on send, when the box is cleared, or when the chat closes.
	const lastTypingWrite = useRef(0);
	const notifyTyping = useCallback(() => {
		if (!roomId || !myUserId) return;
		const now = Date.now();
		if (now - lastTypingWrite.current < 3000) return;
		lastTypingWrite.current = now;
		setTyping({ roomId, userId: myUserId, typing: true }).catch((e) => console.warn('typing:', e));
	}, [roomId, myUserId]);
	const stopTyping = useCallback(() => {
		if (!roomId || !myUserId || lastTypingWrite.current === 0) return;
		lastTypingWrite.current = 0;
		setTyping({ roomId, userId: myUserId, typing: false }).catch((e) => console.warn('typing:', e));
	}, [roomId, myUserId]);

	// ── Send message ─────────────────────────────────────────────────────────────
	// Returns the write's promise so the chat can mark a failed send.
	const sendMessage = useCallback(
		(text, page, replyTo, clientId) => {
			if (!roomId || !myUserId) return Promise.reject(new Error('Not in a room'));
			stopTyping();
			return dbSendMessage({
				roomId,
				clientId,
				userId: myUserId,
				name: myName,
				color: myColor,
				text,
				page,
				replyTo,
			});
		},
		[roomId, myUserId, myName, myColor, stopTyping],
	);

	// ── Reactions: stored on the message as reactions.<uid> = [emoji, ...] ───────
	const toggleReaction = useCallback(
		(messageId, emoji, on) => {
			if (!roomId || !myUserId) return;
			setMyReaction({ roomId, messageId, userId: myUserId, emoji, on }).catch((e) =>
				console.error('Reaction failed:', e),
			);
		},
		[roomId, myUserId],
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
		partnerLeft,
		dismissPartnerLeft: () => setPartnerLeft(null),
		partnerTyping,
		notifyTyping,
		stopTyping,
		toggleReaction,
	};
}
