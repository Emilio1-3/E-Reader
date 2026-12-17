// src/screens/ReadPage.jsx
import { useState, useEffect, useRef, useCallback, useEffectEvent } from 'react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useApp } from '../App';
import { useRoom } from '../Useroom';
import {
	getRoom,
	downloadPdfChunked,
	deleteRoom,
	saveMusicState,
	subscribeMusicState,
} from '../Db';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// ─── Helpers ──────────────────────────────────────────────────────────────────
const haptic = (ms = 8) => { try { navigator.vibrate?.(ms); } catch {} };

const timeAgo = (ts) => {
	const d = Math.floor((Date.now() - ts) / 1000);
	if (d < 5) return 'just now';
	if (d < 60) return `${d}s ago`;
	if (d < 3600) return `${Math.floor(d / 60)}m ago`;
	return `${Math.floor(d / 3600)}h ago`;
};

// ─── CSS ──────────────────────────────────────────────────────────────────────
const READER_CSS = `
  @keyframes slideRight  { from { opacity:0; transform:translateX(100%); } to { opacity:1; transform:translateX(0); } }
  @keyframes slideLeft   { from { opacity:0; transform:translateX(-100%); } to { opacity:1; transform:translateX(0); } }
  @keyframes slideUpSheet { from { opacity:0; transform:translateY(100%); } to { opacity:1; transform:translateY(0); } }
  @keyframes floatBob    { 0%,100%{ transform:translateY(0); } 50%{ transform:translateY(-5px); } }
  @keyframes popIn       { from { opacity:0; transform:scale(0.85) translateY(8px); } to { opacity:1; transform:scale(1) translateY(0); } }
  @keyframes pulse       { 0%,100%{ opacity:1; } 50%{ opacity:0.35; } }
  @keyframes ripple      { 0%{ transform:scale(1); opacity:0.6; } 100%{ transform:scale(2.4); opacity:0; } }
  @keyframes bounce      { 0%,100%{ transform:translateY(0); } 40%{ transform:translateY(-4px); } }
  @keyframes slideUp     { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:translateY(0); } }
  @keyframes spin        { to { transform:rotate(360deg); } }
  .chat-sidebar   { animation: slideRight 0.3s cubic-bezier(0.4,0,0.2,1) both; }
  .toc-sidebar    { animation: slideLeft 0.3s cubic-bezier(0.4,0,0.2,1) both; }
  .music-sidebar  { animation: slideRight 0.3s cubic-bezier(0.4,0,0.2,1) both; }
  .bottom-sheet   { animation: slideUpSheet 0.32s cubic-bezier(0.4,0,0.2,1) both; }
  .msg-bubble     { animation: slideUp 0.22s ease both; }
  .toast-pop      { animation: popIn 0.28s cubic-bezier(0.34,1.56,0.64,1) both; }
  .page-btn       { transition: all 0.18s ease; }
  .page-btn:hover:not(:disabled) { opacity:0.8; transform:scale(1.06); }
  .reader-scroll::-webkit-scrollbar { display: none; }
  .reader-scroll  { -ms-overflow-style: none; scrollbar-width: none; }
  .chat-scroll::-webkit-scrollbar { width: 3px; }
  .chat-scroll::-webkit-scrollbar-thumb { background: var(--paper-deep); border-radius: 3px; }
  .toc-scroll::-webkit-scrollbar { width: 3px; }
  .toc-scroll::-webkit-scrollbar-thumb { background: var(--paper-deep); border-radius: 3px; }
  .toc-item { transition: background 0.15s ease, color 0.15s ease; }
  .toc-item:hover { background: var(--paper-mid) !important; }
  .avatar-wrap { position: relative; display: inline-flex; align-items: center; justify-content: center; }
  .avatar-tooltip {
    position: absolute; bottom: calc(100% + 10px); left: 50%; transform: translateX(-50%);
    background: var(--ink); color: #fff; border-radius: 8px; padding: 4px 10px;
    font-size: 0.65rem; font-weight: 600; white-space: nowrap; pointer-events: none;
    opacity: 0; transition: opacity 0.15s ease;
    box-shadow: 0 4px 12px rgba(26,18,8,0.25); z-index: 99;
  }
  .avatar-tooltip::after {
    content: ''; position: absolute; top: 100%; left: 50%; transform: translateX(-50%);
    border: 4px solid transparent; border-top-color: var(--ink);
  }
  .avatar-wrap:hover .avatar-tooltip { opacity: 1; }
  @keyframes spinEq  { 0%,100%{ transform:scaleY(0.4); } 50%{ transform:scaleY(1); } }
  .eq-bar { display:inline-block; width:3px; border-radius:2px; background:#1DB954; animation:spinEq 0.8s ease-in-out infinite; }
  .sp-btn { background:none; border:none; cursor:pointer; display:flex; align-items:center; justify-content:center; transition:transform 0.15s, opacity 0.15s; border-radius:50%; }
  .sp-btn:hover { transform:scale(1.12); opacity:0.85; }
  .sp-btn:active { transform:scale(0.94); }
  .sp-btn:disabled { opacity:0.3; cursor:not-allowed; transform:none; }
  .sp-track-range { -webkit-appearance:none; appearance:none; height:4px; border-radius:4px; outline:none; cursor:pointer; background:transparent; }
  .sp-track-range::-webkit-slider-thumb { -webkit-appearance:none; width:14px; height:14px; border-radius:50%; background:#fff; cursor:pointer; box-shadow:0 2px 6px rgba(0,0,0,0.4); }
  .sp-track-range::-webkit-slider-runnable-track { height:4px; border-radius:4px; }
  .sp-vol-range { -webkit-appearance:none; appearance:none; height:3px; border-radius:3px; outline:none; cursor:pointer; }
  .sp-vol-range::-webkit-slider-thumb { -webkit-appearance:none; width:11px; height:11px; border-radius:50%; background:#fff; cursor:pointer; }
  @keyframes spSpin { to { transform:rotate(360deg); } }
  @keyframes spPulse { 0%,100%{box-shadow:0 0 0 0 rgba(29,185,84,0.4);} 50%{box-shadow:0 0 0 14px rgba(29,185,84,0);} }

  @keyframes swipeHintLeft  { 0%{opacity:0;transform:translateX(0)} 20%{opacity:1;transform:translateX(-18px)} 80%{opacity:1;transform:translateX(-18px)} 100%{opacity:0;transform:translateX(-32px)} }
  @keyframes swipeHintRight { 0%{opacity:0;transform:translateX(0)} 20%{opacity:1;transform:translateX(18px)} 80%{opacity:1;transform:translateX(18px)} 100%{opacity:0;transform:translateX(32px)} }
  .swipe-hint-left  { animation: swipeHintLeft  0.45s ease both; pointer-events:none; }
  .swipe-hint-right { animation: swipeHintRight 0.45s ease both; pointer-events:none; }
  .mobile-nav-bar {
    display: none;
  }
  .desktop-float {
    display: flex;
  }

  @media (max-width: 768px) {
    .mobile-nav-bar {
      display: flex !important;
    }
    .desktop-float {
      display: none !important;
    }
    .sidebar-desktop {
      display: none !important;
    }
  }

  /* Sheet overlay backdrop */
  .sheet-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(26,18,8,0.45);
    z-index: 70;
    backdrop-filter: blur(2px);
  }

  /* Bottom sheet container */
  .side-sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 80;
    border-radius: 20px 20px 0 0;
    overflow: hidden;
    max-height: 88vh;
    display: flex;
    flex-direction: column;
  }

  /* Sheet drag handle */
  .sheet-handle {
    width: 36px;
    height: 4px;
    background: var(--paper-deep);
    border-radius: 2px;
    margin: 10px auto 4px;
    flex-shrink: 0;
  }

  /* Music sheet is dark */
  .side-sheet.music-sheet {
    background: #0d0d0d;
  }
  .side-sheet.light-sheet {
    background: #fff;
  }

  @media (min-width: 769px) {
    .side-sheet {
      position: static;
      border-radius: 0;
      max-height: none;
      height: 100%;
    }
    .sheet-backdrop {
      display: none;
    }
    .sheet-handle {
      display: none;
    }
  }
  @keyframes pageTurnLeft  { from{opacity:0;transform:translateX(30px)} to{opacity:1;transform:translateX(0)} }
  @keyframes pageTurnRight { from{opacity:0;transform:translateX(-30px)} to{opacity:1;transform:translateX(0)} }
  @keyframes slideDown     { from{opacity:0;transform:translateY(-12px)} to{opacity:1;transform:translateY(0)} }
  @keyframes reactionFloat { 0%{opacity:1;transform:translateY(0) scale(1)} 100%{opacity:0;transform:translateY(-70px) scale(1.5)} }
  @keyframes typingDot     { 0%,60%,100%{transform:translateY(0);opacity:0.35} 30%{transform:translateY(-5px);opacity:1} }
  @keyframes swipeReplyHint{ 0%{transform:translateX(0)} 40%{transform:translateX(22px)} 100%{transform:translateX(0)} }
  @keyframes tickPop       { 0%{transform:scale(0)} 60%{transform:scale(1.3)} 100%{transform:scale(1)} }
  .page-turn-left   { animation: pageTurnLeft  0.22s ease both; }
  .page-turn-right  { animation: pageTurnRight 0.22s ease both; }
  .reaction-float   { animation: reactionFloat 1.2s ease forwards; pointer-events:none; }
  .typing-dot { display:inline-block; width:7px; height:7px; border-radius:50%; background:var(--ink-faint); animation:typingDot 1.3s ease-in-out infinite; }
  .typing-dot:nth-child(2){ animation-delay:0.18s; }
  .typing-dot:nth-child(3){ animation-delay:0.36s; }
  /* message row hover actions */
  .msg-row { position:relative; }
  .msg-actions { opacity:0; transition:opacity 0.15s ease; pointer-events:none; }
  .msg-row:hover .msg-actions,
  .msg-actions.visible { opacity:1; pointer-events:auto; }
  /* swipe-to-reply */
  .swipe-reply-anim { animation: swipeReplyHint 0.32s ease both; }
  /* read ticks */
  .tick-read { color:#1DB954 !important; animation: tickPop 0.25s ease both; }
  /* reaction pills */
  .reaction-pill { display:inline-flex; align-items:center; gap:3px; font-size:0.8rem; line-height:1; background:var(--paper-mid); border:1.5px solid var(--paper-deep); border-radius:20px; padding:2px 8px; cursor:pointer; transition:border-color 0.15s, transform 0.12s, background 0.15s; user-select:none; }
  .reaction-pill:hover { border-color:var(--amber); transform:scale(1.1); }
  .reaction-pill.mine  { border-color:var(--amber); background:rgba(194,120,58,0.1); }
  /* chat sidebar responsive */
  .chat-sidebar-wrap { width:320px; flex-shrink:0; background:#fff; border-left:1px solid var(--paper-deep); display:flex; flex-direction:column; height:100%; overflow:hidden; }
  @media (max-width:520px){ .chat-sidebar-wrap{ width:100vw; border-left:none; } }

  /* ── Theme filters applied to the reader canvas wrapper ── */
  .theme-sepia  { filter: sepia(0.45) brightness(0.97); }
  .theme-dark   { filter: invert(1) hue-rotate(180deg) brightness(0.9); }

  .offline-banner { animation:slideDown 0.3s ease both; }
  .jump-modal-bg { position:fixed; inset:0; background:rgba(26,18,8,0.5); z-index:90; display:flex; align-items:flex-end; justify-content:center; padding-bottom:calc(88px + env(safe-area-inset-bottom,0px)); }
  .jump-modal { background:#fff; border-radius:20px; padding:1.5rem; width:min(320px,90vw); box-shadow:0 24px 64px rgba(26,18,8,0.28); animation:slideUpSheet 0.28s cubic-bezier(0.4,0,0.2,1) both; }

  /* Desktop page nav — sits below the scroll area, always visible */
  .desktop-page-nav {
    flex-shrink: 0;
    padding: 0.75rem 2rem 1.25rem;
    background: linear-gradient(to top, rgba(247,242,234,1) 60%, rgba(247,242,234,0));
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1.25rem;
  }
  @media (max-width: 768px) {
    .desktop-page-nav { display: none !important; }
  }
`;

function injectReaderStyles() {
	if (document.getElementById('reader-styles')) return;
	const s = document.createElement('style');
	s.id = 'reader-styles';
	s.textContent = READER_CSS;
	document.head.appendChild(s);
}

// ─── Hook: detect mobile ──────────────────────────────────────────────────────
function useIsMobile() {
	const [isMobile, setIsMobile] = useState(() => window.innerWidth <= 768);
	useEffect(() => {
		const handler = () => setIsMobile(window.innerWidth <= 768);
		window.addEventListener('resize', handler);
		return () => window.removeEventListener('resize', handler);
	}, []);
	return isMobile;
}

// ─── Hook: online status ─────────────────────────────────────────────────────
function useOnline() {
	const [online, set] = useState(() => navigator.onLine);
	useEffect(() => {
		const on = () => set(true), off = () => set(false);
		window.addEventListener('online', on); window.addEventListener('offline', off);
		return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
	}, []);
	return online;
}

// ─── Hook: wake lock ─────────────────────────────────────────────────────────
function useWakeLock() {
	const ref = useRef(null);
	useEffect(() => {
		if (!('wakeLock' in navigator)) return;
		navigator.wakeLock.request('screen').then(l => { ref.current = l; }).catch(() => {});
		const reacquire = () => { if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').then(l => { ref.current = l; }).catch(() => {}); };
		document.addEventListener('visibilitychange', reacquire);
		return () => { ref.current?.release(); document.removeEventListener('visibilitychange', reacquire); };
	}, []);
}

// ─── Hook: pinch zoom (1x–3x) ────────────────────────────────────────────────
// Two-finger pinch on the page container. While the fingers move, the page
// stage is scaled with a CSS transform (cheap). 150 ms after the gesture ends
// the new zoom is committed and <PdfPage> re-renders the page sharply.
// One-finger drags are left to the browser, so a zoomed page pans natively.
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const IDENTITY = { s: 1, tx: 0, ty: 0 };

function usePinchZoom({ enabled, ready, scrollRef, stageRef }) {
	const [zoom, setZoom] = useState(1);
	const zoomRef = useRef(1);
	const transformRef = useRef(IDENTITY);
	const commitTimer = useRef(null);

	const commitZoom = useCallback((z) => {
		zoomRef.current = z;
		setZoom(z);
	}, []);
	const resetZoom = useCallback(() => {
		clearTimeout(commitTimer.current);
		commitZoom(1);
	}, [commitZoom]);

	useEffect(() => {
		const el = scrollRef.current;
		if (!enabled || !ready || !el) return;
		let pinch = null;
		const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
		const mid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
		const paint = () => {
			const { s, tx, ty } = transformRef.current;
			if (stageRef.current) stageRef.current.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
		};
		// Drop the transform but keep the page where it appears (scroll instead).
		const flatten = () => {
			const stage = stageRef.current;
			if (!stage) return;
			const before = stage.getBoundingClientRect();
			stage.style.transform = '';
			transformRef.current = IDENTITY;
			const after = stage.getBoundingClientRect();
			el.scrollLeft += after.left - before.left;
			el.scrollTop += after.top - before.top;
		};

		const onStart = (e) => {
			if (e.touches.length !== 2 || !stageRef.current) return;
			clearTimeout(commitTimer.current);
			const { s, tx, ty } = transformRef.current;
			const rect = stageRef.current.getBoundingClientRect();
			const m = mid(e.touches);
			pinch = {
				d0: dist(e.touches), s0: s,
				left: rect.left - tx, top: rect.top - ty, // stage position without the transform
				qx: (m.x - rect.left) / s, qy: (m.y - rect.top) / s, // page point under the fingers
			};
		};
		const onMove = (e) => {
			if (!pinch || e.touches.length !== 2) return;
			e.preventDefault(); // two-finger gestures are ours, not the browser's
			const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoomRef.current * pinch.s0 * (dist(e.touches) / pinch.d0)));
			const s = z / zoomRef.current;
			const m = mid(e.touches);
			transformRef.current = { s, tx: m.x - pinch.left - s * pinch.qx, ty: m.y - pinch.top - s * pinch.qy };
			paint();
		};
		const onEnd = (e) => {
			if (!pinch || e.touches.length >= 2) return;
			pinch = null;
			commitTimer.current = setTimeout(() => {
				const target = zoomRef.current * transformRef.current.s;
				if (Math.abs(target - zoomRef.current) < 0.01) flatten(); // only moved, no zoom change
				else commitZoom(target); // <PdfPage> re-renders and flattens
			}, 150);
		};

		el.addEventListener('touchstart', onStart, { passive: true });
		el.addEventListener('touchmove', onMove, { passive: false });
		el.addEventListener('touchend', onEnd, { passive: true });
		el.addEventListener('touchcancel', onEnd, { passive: true });
		return () => {
			clearTimeout(commitTimer.current);
			el.removeEventListener('touchstart', onStart);
			el.removeEventListener('touchmove', onMove);
			el.removeEventListener('touchend', onEnd);
			el.removeEventListener('touchcancel', onEnd);
		};
	}, [enabled, ready, scrollRef, stageRef, commitZoom]);

	return { zoom, zoomRef, transformRef, resetZoom };
}

// Window size, updated 200 ms after the last resize / rotation.
function useViewportSize(delay = 200) {
	const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
	useEffect(() => {
		let t;
		const onResize = () => {
			clearTimeout(t);
			t = setTimeout(() => setSize({ w: window.innerWidth, h: window.innerHeight }), delay);
		};
		window.addEventListener('resize', onResize);
		window.addEventListener('orientationchange', onResize);
		return () => {
			clearTimeout(t);
			window.removeEventListener('resize', onResize);
			window.removeEventListener('orientationchange', onResize);
		};
	}, [delay]);
	return size;
}

function useSwipe(onSwipeLeft, onSwipeRight, { threshold = 50, maxVertical = 80 } = {}) {
	const startX = useRef(null);
	const startY = useRef(null);
	const swiping = useRef(false);

	const onTouchStart = useCallback((e) => {
		if (e.touches.length !== 1) { swiping.current = false; return; } // pinch, not a swipe
		startX.current = e.touches[0].clientX;
		startY.current = e.touches[0].clientY;
		swiping.current = true;
	}, []);

	const onTouchEnd = useCallback((e) => {
		if (!swiping.current || startX.current === null) return;
		swiping.current = false;
		const dx = e.changedTouches[0].clientX - startX.current;
		const dy = e.changedTouches[0].clientY - startY.current;
		if (Math.abs(dy) > maxVertical) return;
		if (Math.abs(dx) < threshold) return;
		if (dx < 0) onSwipeLeft?.();
		else         onSwipeRight?.();
		startX.current = null;
	}, [onSwipeLeft, onSwipeRight, threshold, maxVertical]);

	const onTouchMove = useCallback((e) => {
		if (!swiping.current || startX.current === null) return;
		const dx = e.touches[0].clientX - startX.current;
		const dy = e.touches[0].clientY - startY.current;
		if (Math.abs(dy) > Math.abs(dx) * 1.5 && Math.abs(dy) > 20) {
			swiping.current = false;
		}
	}, []);

	return { onTouchStart, onTouchEnd, onTouchMove };
}

// ─── PDF Canvas Renderer ──────────────────────────────────────────────────────
// Keeps canvases under ~16 M pixels: mobile browsers refuse larger ones.
const MAX_CANVAS_PIXELS = 16_000_000;

function PdfPage({ pdfDoc, pageNum, zoom = 1, themeClass, scrollRef, stageRef, transformRef }) {
	const canvasRef = useRef(null);
	const renderRef = useRef(null);
	const viewport = useViewportSize(200); // re-render on resize / rotation
	const isMob = viewport.w <= 768;

	useEffect(() => {
		if (!pdfDoc || !canvasRef.current) return;
		let cancelled = false;
		// Never let two pdf.js renders run for this canvas.
		renderRef.current?.cancel();
		renderRef.current = null;

		pdfDoc.getPage(pageNum).then((page) => {
			if (cancelled || !canvasRef.current) return;
			const canvas = canvasRef.current;
			const scroller = scrollRef?.current;
			const stage = stageRef?.current;
			const containerWidth = scroller ? scroller.clientWidth : viewport.w;
			const availableHeight = isMob ? viewport.h - 48 - 74 : viewport.h - 48;

			const baseVp = page.getViewport({ scale: 1 });
			const fit = isMob
				? Math.min(availableHeight / baseVp.height, containerWidth / baseVp.width)
				: Math.min((containerWidth - 48) / baseVp.width, 1.8);
			const cssScale = fit * zoom;
			const cssW = baseVp.width * cssScale;
			const cssH = baseVp.height * cssScale;

			let dpr = Math.min(window.devicePixelRatio || 1, 3);
			const pixels = cssW * cssH * dpr * dpr;
			if (pixels > MAX_CANVAS_PIXELS) dpr *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
			const vp = page.getViewport({ scale: cssScale * dpr });

			// 1. Take the new size now (old pixels stretched meanwhile), drop any
			//    pinch transform, and scroll so the page stays where it appeared.
			const before = stage?.getBoundingClientRect();
			if (stage) stage.style.transform = '';
			if (transformRef) transformRef.current = IDENTITY;
			canvas.style.width = `${cssW}px`;
			canvas.style.height = `${cssH}px`;
			if (before && scroller) {
				const after = stage.getBoundingClientRect();
				scroller.scrollLeft += after.left - before.left;
				scroller.scrollTop += after.top - before.top;
			}

			// 2. Render sharply off-screen, then copy in one step (no blank flash).
			const off = document.createElement('canvas');
			off.width = Math.floor(vp.width);
			off.height = Math.floor(vp.height);
			const task = page.render({ canvasContext: off.getContext('2d'), viewport: vp });
			renderRef.current = task;
			task.promise
				.then(() => {
					if (cancelled || !canvasRef.current) return;
					canvas.width = off.width;
					canvas.height = off.height;
					canvas.getContext('2d').drawImage(off, 0, 0);
					off.width = 0; // free the off-screen bitmap
					off.height = 0;
				})
				.catch((e) => {
					if (e?.name !== 'RenderingCancelledException') console.error(e);
				});
		});

		return () => {
			cancelled = true;
			renderRef.current?.cancel();
			renderRef.current = null;
		};
	}, [pdfDoc, pageNum, zoom, viewport, isMob, scrollRef, stageRef, transformRef]);

	return (
		<div
			className={themeClass || ''}
			style={{
				display: 'flex',
				padding: isMob ? '6px 0 0 0' : '1.5rem 1.5rem 2rem',
			}}>
			{/* margin: auto centres the page, and unlike justify-content keeps a
			    zoomed page that is wider than the screen fully scrollable. */}
			<div ref={stageRef} style={{ margin: '0 auto', transformOrigin: '0 0', willChange: 'transform' }}>
				<canvas
					ref={canvasRef}
					style={{
						display: 'block',
						maxWidth: zoom > 1 ? 'none' : '100%',
						boxShadow: isMob ? 'none' : '0 4px 32px rgba(26,18,8,0.13)',
						borderRadius: isMob ? 0 : 4,
					}}
				/>
			</div>
		</div>
	);
}

// ─── Table of Contents Sidebar ────────────────────────────────────────────────
function TocSidebar({ chapters, currentPage, totalPages, onNavigate, onClose, isMobile }) {
	const activeRef = useRef(null);

	useEffect(() => {
		setTimeout(
			() => activeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
			120,
		);
	}, [currentPage]);

	const activeIdx = chapters.reduce(
		(acc, ch, i) => (currentPage >= ch.page ? i : acc),
		0,
	);

	const inner = (
		<>
			<div className="sheet-handle" />

			<div
				style={{
					padding: '0.9rem 1.1rem',
					borderBottom: '1px solid var(--paper-deep)',
					display: 'flex',
					alignItems: 'center',
					gap: '0.6rem',
					background: 'rgba(247,242,234,0.6)',
					flexShrink: 0,
				}}>
				<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--amber)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
					<path d="M4 6h16M4 12h16M4 18h10" />
				</svg>
				<span style={{ flex: 1, fontFamily: "'Lora', serif", fontWeight: 700, fontSize: '0.9rem', color: 'var(--ink)' }}>
					Contents
				</span>
				<span style={{ fontSize: '0.65rem', color: 'var(--ink-faint)', background: 'var(--paper-mid)', borderRadius: 6, padding: '2px 7px', fontWeight: 600 }}>
					{chapters.length} chapters
				</span>
				<button
					onClick={onClose}
					style={{ width: 26, height: 26, borderRadius: '50%', background: 'var(--paper)', border: '1.5px solid var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-faint)', fontSize: '0.8rem', cursor: 'pointer', flexShrink: 0 }}
					onMouseOver={(e) => { e.currentTarget.style.background = 'var(--ink)'; e.currentTarget.style.color = '#fff'; }}
					onMouseOut={(e) => { e.currentTarget.style.background = 'var(--paper)'; e.currentTarget.style.color = 'var(--ink-faint)'; }}>
					✕
				</button>
			</div>

			<div style={{ padding: '0.6rem 1.1rem 0.5rem', borderBottom: '1px solid var(--paper-deep)', flexShrink: 0 }}>
				<div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.3rem' }}>
					<span style={{ fontSize: '0.62rem', color: 'var(--ink-faint)', fontWeight: 600 }}>PROGRESS</span>
					<span style={{ fontSize: '0.62rem', color: 'var(--amber)', fontWeight: 700 }}>
						{totalPages > 1 ? Math.round(((currentPage - 1) / (totalPages - 1)) * 100) : 100}%
					</span>
				</div>
				<div style={{ height: 3, background: 'var(--paper-deep)', borderRadius: 3 }}>
					<div style={{ height: '100%', borderRadius: 3, background: 'linear-gradient(90deg, var(--amber), var(--amber-glow))', width: `${totalPages > 1 ? ((currentPage - 1) / (totalPages - 1)) * 100 : 100}%`, transition: 'width 0.4s ease' }} />
				</div>
			</div>

			<div className="toc-scroll" style={{ flex: 1, overflowY: 'auto', padding: '0.5rem 0' }}>
				{chapters.length === 0 ? (
					<div style={{ padding: '2.5rem 1.5rem', textAlign: 'center' }}>
						<div style={{ fontSize: '1.8rem', marginBottom: '0.6rem' }}>📄</div>
						<p style={{ color: 'var(--ink-faint)', fontSize: '0.8rem', fontStyle: 'italic', lineHeight: 1.6 }}>
							No chapters found in this PDF's outline.
						</p>
					</div>
				) : (
					chapters.map((ch, i) => {
						const isActive = i === activeIdx;
						const isNested = ch.level > 1;
						return (
							<button
								key={i}
								ref={isActive ? activeRef : null}
								className="toc-item"
								onClick={() => { onNavigate(ch.page); onClose(); }}
								style={{
									width: '100%', textAlign: 'left', border: 'none', cursor: 'pointer',
									paddingTop: '0.52rem', paddingBottom: '0.52rem', paddingRight: '1rem',
									paddingLeft: `${0.9 + (ch.level - 1) * 1.0}rem`,
									background: isActive ? 'linear-gradient(90deg, rgba(194,120,58,0.12), transparent)' : 'transparent',
									display: 'flex', alignItems: 'flex-start', gap: '0.55rem',
									borderLeft: isActive ? '3px solid var(--amber)' : '3px solid transparent',
								}}>
								{!isNested ? (
									<span style={{ flexShrink: 0, marginTop: '0.12rem', width: 18, height: 18, borderRadius: 5, background: isActive ? 'var(--amber)' : 'var(--paper-mid)', border: isActive ? 'none' : '1px solid var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.55rem', fontWeight: 800, color: isActive ? '#fff' : 'var(--ink-faint)' }}>
										{i + 1}
									</span>
								) : (
									<span style={{ flexShrink: 0, width: 6, height: 6, borderRadius: '50%', background: isActive ? 'var(--amber)' : 'var(--paper-deep)', marginTop: '0.38rem' }} />
								)}
								<div style={{ flex: 1, minWidth: 0 }}>
									<p style={{ fontSize: isNested ? '0.76rem' : '0.82rem', fontWeight: isActive ? 700 : 500, color: isActive ? 'var(--amber)' : 'var(--ink-soft)', lineHeight: 1.4, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', fontFamily: isNested ? 'inherit' : "'Lora', serif" }}>
										{ch.title}
									</p>
									<p style={{ fontSize: '0.62rem', color: isActive ? 'var(--amber)' : 'var(--ink-faint)', marginTop: '0.1rem', fontWeight: isActive ? 600 : 400 }}>
										p. {ch.page}
									</p>
								</div>
							</button>
						);
					})
				)}
			</div>
		</>
	);

	if (isMobile) {
		return (
			<>
				<div className="sheet-backdrop" onClick={onClose} />
				<div className="side-sheet light-sheet bottom-sheet">
					{inner}
				</div>
			</>
		);
	}

	return (
		<div
			className="toc-sidebar sidebar-desktop"
			style={{ width: 272, flexShrink: 0, background: '#fff', borderRight: '1px solid var(--paper-deep)', display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
			{inner}
		</div>
	);
}

// ─── End Room Confirm Dialog ──────────────────────────────────────────────────
function EndRoomDialog({ onConfirm, onCancel }) {
	return (
		<div style={{ position: 'fixed', inset: 0, background: 'rgba(26,18,8,0.55)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
			<div className="toast-pop" style={{ background: '#fff', borderRadius: 20, padding: '2rem', maxWidth: 360, width: '100%', boxShadow: '0 24px 64px rgba(26,18,8,0.25)', textAlign: 'center' }}>
				<div style={{ fontSize: '2rem', marginBottom: '0.75rem' }}>📕</div>
				<h3 style={{ fontFamily: "'Lora', serif", fontSize: '1.2rem', fontWeight: 700, color: 'var(--ink)', marginBottom: '0.5rem' }}>End this room?</h3>
				<p style={{ color: 'var(--ink-faint)', fontSize: '0.88rem', lineHeight: 1.6, marginBottom: '1.5rem' }}>
					This will permanently delete the room and the book for both readers. This cannot be undone.
				</p>
				<div style={{ display: 'flex', gap: '0.75rem' }}>
					<button onClick={onCancel} style={{ flex: 1, padding: '0.75rem', border: '1.5px solid var(--paper-deep)', borderRadius: 12, color: 'var(--ink-soft)', fontSize: '0.9rem', fontWeight: 600, background: 'none', cursor: 'pointer' }}>
						Cancel
					</button>
					<button onClick={onConfirm} style={{ flex: 1, padding: '0.75rem', background: 'linear-gradient(135deg, #c0392b, #e74c3c)', border: 'none', borderRadius: 12, color: '#fff', fontSize: '0.9rem', fontWeight: 700, cursor: 'pointer', boxShadow: '0 4px 16px rgba(192,57,43,0.35)' }}>
						End Room
					</button>
				</div>
			</div>
		</div>
	);
}

// ─── Message Toast ────────────────────────────────────────────────────────────
function MessageToast({ msg, onDismiss, onOpen }) {
	useEffect(() => {
		const t = setTimeout(onDismiss, 4500);
		return () => clearTimeout(t);
	}, [onDismiss]);
	return (
		<div
			className="toast-pop"
			onClick={() => { onDismiss(); onOpen(); }}
			style={{ position: 'absolute', top: 'calc(100% + 12px)', right: 0, background: '#fff', borderRadius: 14, border: '1px solid var(--paper-deep)', boxShadow: '0 8px 32px rgba(26,18,8,0.14)', padding: '0.65rem 0.9rem', maxWidth: 265, display: 'flex', gap: '0.6rem', alignItems: 'flex-start', cursor: 'pointer', zIndex: 60 }}>
			<div style={{ width: 28, height: 28, borderRadius: '50%', background: msg.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.7rem', color: '#fff', flexShrink: 0 }}>
				{msg.name?.[0]?.toUpperCase()}
			</div>
			<div style={{ flex: 1, minWidth: 0 }}>
				<p style={{ fontSize: '0.7rem', fontWeight: 700, color: msg.color, marginBottom: '0.15rem' }}>{msg.name}</p>
				<p style={{ fontSize: '0.82rem', color: 'var(--ink)', lineHeight: 1.4, wordBreak: 'break-word' }}>{msg.text}</p>
			</div>
			<span style={{ color: 'var(--ink-faint)', fontSize: '0.65rem', flexShrink: 0, marginTop: 2, opacity: 0.6 }}>tap</span>
		</div>
	);
}

// ─── Desktop Floating Bar ─────────────────────────────────────────────────────
const THEMES = [{ label: '☀️', tip: 'Light' }, { label: '📜', tip: 'Sepia' }, { label: '🌙', tip: 'Dark' }];

function FloatingBar({
	me, partner, partnerPage, currentPage, unreadCount,
	onOpenChat, onOpenToc, onOpenMusic,
	tocOpen, chatOpen, musicOpen,
	toast, onDismissToast, hasChapters, spotifyConnected, nowPlaying,
	theme, onCycleTheme,
}) {
	const isSamePage = partnerPage === currentPage;

	return (
		<div
			className="desktop-float"
			style={{ position: 'fixed', top: 64, right: 18, zIndex: 50, flexDirection: 'column', alignItems: 'flex-end', gap: '0.45rem' }}>
			{isSamePage && (
				<div className="toast-pop" style={{ background: 'var(--ink)', color: 'var(--amber-glow)', borderRadius: 100, padding: '4px 12px', fontSize: '0.68rem', fontWeight: 600, whiteSpace: 'nowrap', boxShadow: '0 4px 12px rgba(26,18,8,0.22)' }}>
					📖 Reading together
				</div>
			)}

			<div style={{ position: 'relative' }}>
				{toast && <MessageToast msg={toast} onDismiss={onDismissToast} onOpen={onOpenChat} />}

				<div style={{ background: 'rgba(247,242,234,0.96)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)', border: '1px solid var(--paper-deep)', borderRadius: 100, boxShadow: '0 8px 40px rgba(26,18,8,0.18)', padding: '0.45rem 0.75rem', display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
					{hasChapters && (
						<>
							<button onClick={onOpenToc} title="Table of Contents"
								style={{ width: 36, height: 36, borderRadius: '50%', background: tocOpen ? 'linear-gradient(135deg, var(--amber), var(--amber-glow))' : 'var(--paper-mid)', border: tocOpen ? 'none' : '1.5px solid var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', transition: 'all 0.22s ease', flexShrink: 0 }}>
								<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={tocOpen ? '#fff' : 'var(--ink-soft)'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
									<path d="M4 6h16M4 12h16M4 18h10" />
								</svg>
							</button>
							<div style={{ width: 1, height: 20, background: 'var(--paper-deep)' }} />
						</>
					)}

					<button onClick={onCycleTheme} title={THEMES[theme].tip}
						style={{ width: 36, height: 36, borderRadius: '50%', background: 'var(--paper-mid)', border: '1.5px solid var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '1rem', flexShrink: 0 }}>
						{THEMES[theme].label}
					</button>

					<div style={{ width: 1, height: 20, background: 'var(--paper-deep)' }} />

					<div className="avatar-wrap" style={{ animation: 'floatBob 3.2s ease-in-out infinite' }}>
						<span className="avatar-tooltip">{me.name || 'You'}</span>
						<div style={{ width: 36, height: 36, borderRadius: '50%', background: me.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.9rem', color: '#fff', boxShadow: `0 0 0 2px rgba(247,242,234,1), 0 0 0 4px ${me.color}44`, cursor: 'default' }}>
							{me.name?.[0]?.toUpperCase()}
						</div>
						<div style={{ position: 'absolute', bottom: 1, right: 1, width: 9, height: 9, borderRadius: '50%', background: 'var(--sage)', border: '2px solid rgba(247,242,234,1)', boxShadow: '0 0 6px var(--sage)' }} />
					</div>

					<div style={{ width: 1, height: 20, background: 'var(--paper-deep)' }} />

					<div className="avatar-wrap" style={{ animation: 'floatBob 3.6s 0.4s ease-in-out infinite' }}>
						<span className="avatar-tooltip">{partner.name || 'Partner'} · p.{partnerPage + 1}</span>
						<div style={{ width: 36, height: 36, borderRadius: '50%', background: partner.color || '#999', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.9rem', color: '#fff', boxShadow: `0 0 0 2px rgba(247,242,234,1), 0 0 0 4px ${partner.color || '#999'}44`, cursor: 'default' }}>
							{(partner.name || '?')[0]?.toUpperCase()}
						</div>
						<div style={{ position: 'absolute', bottom: -10, left: '50%', transform: 'translateX(-50%)', background: 'var(--ink)', borderRadius: 8, padding: '1px 5px', fontSize: '0.5rem', color: 'var(--amber-glow)', fontWeight: 700, whiteSpace: 'nowrap', lineHeight: 1.6, zIndex: 2 }}>
							p.{partnerPage + 1}
						</div>
						<div style={{ position: 'absolute', bottom: 1, right: 1, width: 9, height: 9, borderRadius: '50%', background: 'var(--sage)', border: '2px solid rgba(247,242,234,1)' }}>
							<div style={{ position: 'absolute', inset: -1, borderRadius: '50%', background: 'var(--sage)', opacity: 0.4, animation: 'ripple 2.2s ease-out infinite' }} />
						</div>
					</div>

					<div style={{ width: 1, height: 20, background: 'var(--paper-deep)' }} />

					<button onClick={onOpenChat} style={{ width: 36, height: 36, borderRadius: '50%', background: chatOpen ? 'linear-gradient(135deg, var(--amber), var(--amber-glow))' : 'var(--ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: chatOpen ? '0 4px 18px rgba(194,120,58,0.45)' : '0 4px 16px rgba(26,18,8,0.28)', transition: 'all 0.22s ease', border: 'none', cursor: 'pointer', position: 'relative', flexShrink: 0 }}>
						<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
							<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
						</svg>
						{unreadCount > 0 && !chatOpen && (
							<div style={{ position: 'absolute', top: -3, right: -3, background: '#e05c4a', color: '#fff', width: 17, height: 17, borderRadius: '50%', fontSize: '0.58rem', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2px solid rgba(247,242,234,1)', animation: 'bounce 1s ease-in-out infinite' }}>
								{unreadCount > 9 ? '9+' : unreadCount}
							</div>
						)}
					</button>

					<div style={{ width: 1, height: 20, background: 'var(--paper-deep)' }} />

					<button onClick={onOpenMusic} title="Music"
						style={{ width: 36, height: 36, borderRadius: '50%', background: musicOpen ? 'linear-gradient(135deg, #1DB954, #17a348)' : spotifyConnected ? '#1DB954' : 'var(--paper-mid)', border: musicOpen || spotifyConnected ? 'none' : '1.5px solid var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', transition: 'all 0.22s ease', flexShrink: 0, position: 'relative', boxShadow: spotifyConnected ? '0 4px 16px rgba(29,185,84,0.35)' : 'none' }}>
						<svg width="15" height="15" viewBox="0 0 24 24" fill={musicOpen || spotifyConnected ? '#fff' : 'var(--ink-soft)'}>
							<path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" />
						</svg>
						{spotifyConnected && nowPlaying && !musicOpen && (
							<div style={{ position: 'absolute', bottom: 3, right: 3, display: 'flex', gap: 1, alignItems: 'flex-end' }}>
								{[1, 2, 3].map((i) => (
									<div key={i} style={{ width: 2, borderRadius: 1, background: '#fff', height: `${4 + i * 2}px`, animation: `bounce ${0.4 + i * 0.15}s ${i * 0.1}s ease-in-out infinite` }} />
								))}
							</div>
						)}
					</button>
				</div>
			</div>
		</div>
	);
}

// ─── Mobile Bottom Navigation Bar ────────────────────────────────────────────
function MobileNavBar({
	me, partner, partnerPage, currentPage, unreadCount,
	onOpenChat, onOpenToc, onOpenMusic,
	tocOpen, chatOpen, musicOpen,
	toast, onDismissToast, hasChapters, spotifyConnected, nowPlaying,
	onPrev, onNext, totalPages,
	theme, onCycleTheme,
}) {
	const page1 = currentPage + 1;
	const isFirst = page1 <= 1;
	const isLast = totalPages > 0 && page1 >= totalPages;
	const isSamePage = partnerPage === currentPage;

	return (
		<div
			className="mobile-nav-bar"
			style={{
				position: 'fixed',
				bottom: 0,
				left: 0,
				right: 0,
				zIndex: 50,
				background: 'rgba(247,242,234,0.97)',
				backdropFilter: 'blur(20px)',
				WebkitBackdropFilter: 'blur(20px)',
				borderTop: '1px solid var(--paper-deep)',
				paddingBottom: 'env(safe-area-inset-bottom, 0px)',
			}}>
			{toast && (
				<div style={{ position: 'absolute', bottom: '100%', left: '50%', transform: 'translateX(-50%)', marginBottom: 8, width: '90vw', maxWidth: 340 }}>
					<MessageToast msg={toast} onDismiss={onDismissToast} onOpen={onOpenChat} />
				</div>
			)}

			{isSamePage && (
				<div style={{ position: 'absolute', bottom: '100%', left: '50%', transform: 'translateX(-50%)', marginBottom: 6, pointerEvents: 'none' }}>
					<span className="toast-pop" style={{ display: 'inline-block', background: 'var(--ink)', color: 'var(--amber-glow)', borderRadius: 100, padding: '3px 12px', fontSize: '0.62rem', fontWeight: 600, whiteSpace: 'nowrap', boxShadow: '0 2px 8px rgba(26,18,8,0.18)' }}>
						📖 Reading together
					</span>
				</div>
			)}

			<div style={{ display: 'flex', alignItems: 'center', padding: '0.45rem 0.75rem', gap: '0.3rem' }}>
				<button
					className="page-btn"
					onClick={onPrev}
					disabled={isFirst}
					style={{ width: 44, height: 44, borderRadius: '50%', border: `1.5px solid ${isFirst ? 'var(--paper-deep)' : 'var(--ink)'}`, background: isFirst ? 'transparent' : 'var(--ink)', color: isFirst ? 'var(--paper-deep)' : '#fff', fontSize: '1.3rem', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: isFirst ? 'not-allowed' : 'pointer', flexShrink: 0 }}>
					‹
				</button>

				<div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.55rem' }}>
					<div style={{ display: 'flex', alignItems: 'baseline', gap: '3px', background: 'var(--paper-mid)', border: '1.5px solid var(--paper-deep)', borderRadius: 10, padding: '4px 10px', flexShrink: 0 }}>
						<span style={{ fontFamily: "'Lora', serif", fontWeight: 800, fontSize: '1rem', color: 'var(--ink)', lineHeight: 1 }}>
							{page1}
						</span>
						<span style={{ fontSize: '0.65rem', color: 'var(--ink-faint)', fontWeight: 500 }}>
							/{totalPages || '…'}
						</span>
					</div>

					<div style={{ width: 1, height: 22, background: 'var(--paper-deep)', flexShrink: 0 }} />

					<div style={{ position: 'relative', display: 'flex', alignItems: 'center', flexShrink: 0 }}>
						<div style={{ width: 28, height: 28, borderRadius: '50%', background: me.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.7rem', color: '#fff', border: '2px solid rgba(247,242,234,1)', zIndex: 2 }}>
							{me.name?.[0]?.toUpperCase()}
						</div>
						<div style={{ width: 28, height: 28, borderRadius: '50%', background: partner.color || '#999', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.7rem', color: '#fff', border: '2px solid rgba(247,242,234,1)', marginLeft: -7, position: 'relative' }}>
							{(partner.name || '?')[0]?.toUpperCase()}
							<div style={{ position: 'absolute', bottom: 0, right: 0, width: 7, height: 7, borderRadius: '50%', background: 'var(--sage)', border: '1.5px solid rgba(247,242,234,1)' }} />
						</div>
					</div>

					<div style={{ width: 1, height: 22, background: 'var(--paper-deep)', flexShrink: 0 }} />

					<button onClick={onCycleTheme} style={{ width: 32, height: 32, borderRadius: '50%', background: 'var(--paper-mid)', border: '1.5px solid var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '0.85rem', flexShrink: 0 }}>{THEMES[theme].label}</button>

					{hasChapters && (
						<button onClick={onOpenToc}
							style={{ width: 36, height: 36, borderRadius: '50%', background: tocOpen ? 'linear-gradient(135deg, var(--amber), var(--amber-glow))' : 'var(--paper-mid)', border: tocOpen ? 'none' : '1.5px solid var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}>
							<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={tocOpen ? '#fff' : 'var(--ink-soft)'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
								<path d="M4 6h16M4 12h16M4 18h10" />
							</svg>
						</button>
					)}

					<button onClick={onOpenChat}
						style={{ width: 36, height: 36, borderRadius: '50%', background: chatOpen ? 'linear-gradient(135deg, var(--amber), var(--amber-glow))' : 'var(--ink)', display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', cursor: 'pointer', position: 'relative', flexShrink: 0, boxShadow: chatOpen ? '0 4px 18px rgba(194,120,58,0.4)' : '0 2px 8px rgba(26,18,8,0.2)' }}>
						<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
							<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
						</svg>
						{unreadCount > 0 && !chatOpen && (
							<div style={{ position: 'absolute', top: -2, right: -2, background: '#e05c4a', color: '#fff', width: 16, height: 16, borderRadius: '50%', fontSize: '0.55rem', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2px solid rgba(247,242,234,1)', animation: 'bounce 1s ease-in-out infinite' }}>
								{unreadCount > 9 ? '9+' : unreadCount}
							</div>
						)}
					</button>

					<button onClick={onOpenMusic}
						style={{ width: 36, height: 36, borderRadius: '50%', background: musicOpen ? 'linear-gradient(135deg, #1DB954, #17a348)' : spotifyConnected ? '#1DB954' : 'var(--paper-mid)', border: musicOpen || spotifyConnected ? 'none' : '1.5px solid var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0, boxShadow: spotifyConnected ? '0 4px 16px rgba(29,185,84,0.35)' : 'none' }}>
						<svg width="13" height="13" viewBox="0 0 24 24" fill={musicOpen || spotifyConnected ? '#fff' : 'var(--ink-soft)'}>
							<path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" />
						</svg>
					</button>
				</div>

				<button
					className="page-btn"
					onClick={onNext}
					disabled={isLast}
					style={{ width: 44, height: 44, borderRadius: '50%', border: `1.5px solid ${isLast ? 'var(--paper-deep)' : 'var(--ink)'}`, background: isLast ? 'transparent' : 'var(--ink)', color: isLast ? 'var(--paper-deep)' : '#fff', fontSize: '1.3rem', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: isLast ? 'not-allowed' : 'pointer', flexShrink: 0, minWidth: 44 }}>
					›
				</button>
			</div>
		</div>
	);
}

// ─── Emoji Picker ─────────────────────────────────────────────────────────────
const EMOJI_CATEGORIES = [
	{ label: '😊', title: 'Smileys', emojis: ['😀','😂','😍','🥰','😊','😎','🤩','😭','😅','🤔','😬','🙄','😴','🤖','😇','🤣','😆','😋','😛','🤢','🫠','😤','😩','😢','😡','🤯','🥳','😏','🫡','😐'] },
	{ label: '📚', title: 'Books & Reading', emojis: ['📚','📖','📝','✏️','🖊️','🖋️','📓','📔','📒','📕','📗','📘','📙','🗒️','📄','📃','📑','🔖','🏷️','💡','🧠','👓','🔍','✨','💬','💭','🗨️','💯','⭐','🌟'] },
	{ label: '👍', title: 'Gestures', emojis: ['👍','👎','👏','🙌','🤝','🫶','❤️','💔','💕','💞','💖','💗','💓','💘','💝','🔥','✅','❌','⚡','🎉','🎊','🎯','💪','🫲','👀','🤦','🤷','💀','🫣','😮'] },
	{ label: '🌙', title: 'Nature & Time', emojis: ['🌙','☀️','⭐','🌟','✨','🌈','☁️','🌧️','❄️','🍂','🍃','🌸','🌺','🌻','🌼','🌿','🪴','🌱','🌊','🏔️','🌅','🌄','🕐','⏰','📅','🗓️','⌛','⏳','🔮','🪄'] },
	{ label: '🎭', title: 'Fun & Reactions', emojis: ['💀','😭','💅','👻','🤡','🫠','🤮','🤢','😵','🤤','🫥','😶','🤫','🧐','🤓','👽','🤖','💩','🫶','🙏','🤞','✌️','🤟','🤘','👈','👉','👆','👇','☝️','✋'] },
];

// ─── Jump-to-page modal ───────────────────────────────────────────────────────
function JumpModal({ currentPage, totalPages, onJump, onClose }) {
	const [val, setVal] = useState(String(currentPage));
	const inputRef = useRef();
	useEffect(() => { setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select(); }, 60); }, []);
	const submit = () => { const n = parseInt(val); if (!isNaN(n) && n >= 1 && n <= totalPages) { onJump(n); onClose(); } };
	return (
		<div className="jump-modal-bg" onClick={onClose}>
			<div className="jump-modal" onClick={e => e.stopPropagation()}>
				<p style={{ fontFamily: "'Lora',serif", fontWeight: 700, fontSize: '1rem', color: 'var(--ink)', marginBottom: '0.75rem', textAlign: 'center' }}>Jump to page</p>
				<div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
					<input ref={inputRef} type="number" min={1} max={totalPages} value={val}
						onChange={e => setVal(e.target.value)}
						onKeyDown={e => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onClose(); }}
						style={{ flex: 1, padding: '0.65rem 0.75rem', border: '1.5px solid var(--amber)', borderRadius: 10, fontSize: '1.1rem', fontWeight: 700, color: 'var(--ink)', background: 'var(--paper)', outline: 'none', fontFamily: "'Lora',serif", textAlign: 'center' }} />
					<span style={{ color: 'var(--ink-faint)', fontSize: '0.85rem' }}>/ {totalPages}</span>
					<button onClick={submit} style={{ padding: '0.65rem 1.1rem', background: 'linear-gradient(135deg,var(--amber),var(--amber-glow))', border: 'none', borderRadius: 10, color: '#fff', fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer' }}>Go</button>
				</div>
			</div>
		</div>
	);
}

// ─── Floating emoji reactions ──────────────────────────────────────────────────
function FloatingReactions({ items }) {
	return (
		<div style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 60 }}>
			{items.map(r => (
				<div key={r.id} className="reaction-float" style={{ position: 'absolute', left: r.x, top: r.y, fontSize: '2.2rem', userSelect: 'none', lineHeight: 1 }}>{r.emoji}</div>
			))}
		</div>
	);
}

// ─── Reaction popup (long-press) ──────────────────────────────────────────────
const QUICK_REACTIONS = ['❤️','😂','🤯','😭','👏','🔥'];
function ReactionPopup({ x, y, onReact, onReply, onClose }) {
	const ref = useRef();
	useEffect(() => {
		const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
		setTimeout(() => document.addEventListener('mousedown', h), 0);
		return () => document.removeEventListener('mousedown', h);
	}, [onClose]);
	return (
		<div ref={ref} className="toast-pop" style={{ position: 'fixed', top: Math.max(y-60,60), left: Math.min(x, window.innerWidth-230), zIndex: 99, background: '#fff', borderRadius: 14, boxShadow: '0 8px 32px rgba(26,18,8,0.18)', border: '1px solid var(--paper-deep)', padding: '0.45rem', display: 'flex', gap: 3, alignItems: 'center' }}>
		{QUICK_REACTIONS.map(e => (
			<button key={e} onClick={() => { onReact(e); onClose(); }} style={{ fontSize: '1.2rem', background: 'none', border: 'none', cursor: 'pointer', padding: '4px 5px', borderRadius: 8 }}
				onMouseOver={ev => ev.currentTarget.style.transform='scale(1.3)'} onMouseOut={ev => ev.currentTarget.style.transform='scale(1)'}>{e}</button>
		))}
		<div style={{ width: 1, height: 20, background: 'var(--paper-deep)', margin: '0 2px' }} />
		<button onClick={() => { onReply(); onClose(); }} style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--amber)', background: 'none', border: 'none', cursor: 'pointer', padding: '4px 6px', borderRadius: 8 }}>Reply</button>
	</div>
	);
}

function EmojiPicker({ onSelect, onClose }) {
	const [activeTab, setActiveTab] = useState(0);
	const ref = useRef();

	useEffect(() => {
		const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
		setTimeout(() => document.addEventListener('mousedown', handler), 0);
		return () => document.removeEventListener('mousedown', handler);
	}, [onClose]);

	return (
		<div ref={ref} className="toast-pop" style={{ position: 'absolute', bottom: 'calc(100% + 8px)', right: 0, width: 272, background: '#fff', border: '1px solid var(--paper-deep)', borderRadius: 16, boxShadow: '0 12px 40px rgba(26,18,8,0.18)', overflow: 'hidden', zIndex: 80 }}>
			<div style={{ display: 'flex', borderBottom: '1px solid var(--paper-deep)', background: 'rgba(247,242,234,0.7)' }}>
				{EMOJI_CATEGORIES.map((cat, i) => (
					<button key={i} onClick={() => setActiveTab(i)} title={cat.title}
						style={{ flex: 1, height: 36, fontSize: '0.95rem', background: 'none', border: 'none', cursor: 'pointer', borderBottom: activeTab === i ? '2px solid var(--amber)' : '2px solid transparent', transition: 'all 0.15s', opacity: activeTab === i ? 1 : 0.5 }}>
						{cat.label}
					</button>
				))}
			</div>
			<div style={{ padding: '0.4rem', display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 2, maxHeight: 180, overflowY: 'auto' }}>
				{EMOJI_CATEGORIES[activeTab].emojis.map((emoji, i) => (
					<button key={i} onClick={() => onSelect(emoji)}
						style={{ fontSize: '1.15rem', padding: '0.28rem', background: 'none', border: 'none', cursor: 'pointer', borderRadius: 8, lineHeight: 1, transition: 'background 0.1s' }}
						onMouseOver={(e) => (e.currentTarget.style.background = 'var(--paper-mid)')}
						onMouseOut={(e) => (e.currentTarget.style.background = 'none')}>
						{emoji}
					</button>
				))}
			</div>
		</div>
	);
}

// ─── SwipeableMessage ─────────────────────────────────────────────────────────
function SwipeableMessage({ msg, isMe, isLast, myUserId, allMessages, reactions, onReply, onReact, onContextMenu, partnerColor, onRetry, onRemove }) {
	const [swipeDx, setSwipeDx] = useState(0);
	const [hinted, setHinted] = useState(false);
	const swipeStartX = useRef(null);
	const swipeStartY = useRef(null);
	const didTrigger = useRef(false);
	const rowRef = useRef();

	const onTS = (e) => {
		if (e.touches.length !== 1) return;
		swipeStartX.current = e.touches[0].clientX;
		swipeStartY.current = e.touches[0].clientY;
		didTrigger.current = false;
	};
	const onTM = (e) => {
		if (swipeStartX.current === null) return;
		const dx = e.touches[0].clientX - swipeStartX.current;
		const dy = e.touches[0].clientY - swipeStartY.current;
		if (Math.abs(dy) > Math.abs(dx) * 1.2) { swipeStartX.current = null; return; }
		if (dx > 0 && dx < 90) {
			e.preventDefault();
			setSwipeDx(dx * 0.55);
			if (dx > 52 && !didTrigger.current) {
				didTrigger.current = true;
				haptic(12);
				setHinted(true);
				setTimeout(() => setHinted(false), 400);
			}
		}
	};
	const onTE = () => {
		swipeStartX.current = null;
		if (didTrigger.current) { onReply(msg); }
		setSwipeDx(0);
	};

	const msgReactions = reactions[msg.id] || {};
	const isGrouped = msg.isGrouped;
	const isRead = isMe && isLast && msg.readBy && Object.keys(msg.readBy).some(id => id !== myUserId);

	return (
		<div
			ref={rowRef}
			className="msg-bubble msg-row"
			style={{ display: 'flex', gap: '0.4rem', flexDirection: isMe ? 'row-reverse' : 'row', alignItems: 'flex-end', marginBottom: isGrouped ? 2 : 8, position: 'relative' }}
			onContextMenu={onContextMenu}
			onTouchStart={onTS}
			onTouchMove={onTM}
			onTouchEnd={onTE}>

			<div style={{
				position: 'absolute',
				[isMe ? 'right' : 'left']: isMe ? 'calc(100% + 4px)' : 'calc(100% + 4px)',
				top: '50%', transform: 'translateY(-50%)',
				width: 28, height: 28, borderRadius: '50%',
				background: 'var(--paper-mid)', border: '1.5px solid var(--paper-deep)',
				display: 'flex', alignItems: 'center', justifyContent: 'center',
				opacity: Math.min(swipeDx / 45, 1),
				transition: swipeDx === 0 ? 'opacity 0.2s' : 'none',
				pointerEvents: 'none', zIndex: 1,
			}}>
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--amber)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
					<polyline points="9 17 4 12 9 7" /><path d="M20 18v-2a4 4 0 0 0-4-4H4" />
				</svg>
			</div>

			{!isMe && !isGrouped && (
				<div style={{ width: 26, height: 26, borderRadius: '50%', background: msg.color || partnerColor || '#999', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.62rem', color: '#fff', flexShrink: 0, alignSelf: 'flex-end' }}>
					{msg.name?.[0]?.toUpperCase()}
				</div>
			)}
			{!isMe && isGrouped && <div style={{ width: 26, flexShrink: 0 }} />}

			<div
				style={{
					maxWidth: '75%',
					display: 'flex', flexDirection: 'column', gap: 3,
					alignItems: isMe ? 'flex-end' : 'flex-start',
					transform: `translateX(${isMe ? -swipeDx : swipeDx}px)`,
					transition: swipeDx === 0 ? 'transform 0.22s ease' : 'none',
				}}>
				{msg.replyTo && (
					<div style={{
						padding: '0.28rem 0.65rem',
						background: isMe ? 'rgba(255,255,255,0.18)' : 'var(--paper-deep)',
						borderRadius: 9,
						fontSize: '0.72rem',
						color: isMe ? 'rgba(255,255,255,0.85)' : 'var(--ink-soft)',
						borderLeft: `3px solid ${isMe ? 'rgba(255,255,255,0.6)' : 'var(--amber)'}`,
						maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
						cursor: 'default',
					}}>
						↩ <strong style={{ color: isMe ? '#fff' : 'var(--amber)', fontWeight: 700 }}>
							{msg.replyTo.userId === myUserId ? 'You' : msg.replyTo.name}
						</strong>{' '}{msg.replyTo.text?.slice(0, 45)}{msg.replyTo.text?.length > 45 ? '…' : ''}
					</div>
				)}

				<div style={{ display: 'flex', alignItems: 'center', gap: 5, flexDirection: isMe ? 'row-reverse' : 'row' }}>
					<div style={{
						padding: '0.52rem 0.88rem',
						background: isMe
							? 'linear-gradient(135deg, var(--amber) 0%, var(--amber-glow) 100%)'
							: 'var(--paper)',
						borderRadius: isMe ? '18px 18px 4px 18px' : '18px 18px 18px 4px',
						color: isMe ? '#fff' : 'var(--ink)',
						fontSize: '0.9rem',
						lineHeight: 1.55,
						border: isMe ? 'none' : '1px solid var(--paper-deep)',
						wordBreak: 'break-word',
						boxShadow: isMe
							? '0 2px 10px rgba(194,120,58,0.22)'
							: '0 1px 4px rgba(26,18,8,0.07)',
						// ── Pending messages appear slightly faded ──
						opacity: msg._pending ? 0.6 : 1,
						transition: 'opacity 0.3s ease',
					}}>
						{msg.text}
					</div>

					<div className="msg-actions" style={{ display: 'flex', gap: 3, flexDirection: isMe ? 'row-reverse' : 'row' }}>
						<button
							onClick={() => onReply(msg)}
							title="Reply"
							style={{ width: 26, height: 26, borderRadius: '50%', background: 'var(--paper-mid)', border: '1.5px solid var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', transition: 'all 0.15s' }}
							onMouseOver={e => { e.currentTarget.style.background = 'var(--paper-deep)'; }}
							onMouseOut={e => { e.currentTarget.style.background = 'var(--paper-mid)'; }}>
							<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--ink-faint)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
								<polyline points="9 17 4 12 9 7" /><path d="M20 18v-2a4 4 0 0 0-4-4H4" />
							</svg>
						</button>
						{QUICK_REACTIONS.slice(0,3).map(em => (
							<button key={em} onClick={() => onReact(msg.id, em)}
								title={em}
								style={{ width: 26, height: 26, borderRadius: '50%', background: 'var(--paper-mid)', border: '1.5px solid var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.78rem', cursor: 'pointer', transition: 'transform 0.12s' }}
								onMouseOver={e => e.currentTarget.style.transform='scale(1.2)'}
								onMouseOut={e => e.currentTarget.style.transform='scale(1)'}>
								{em}
							</button>
						))}
					</div>
				</div>

				{Object.keys(msgReactions).length > 0 && (
					<div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>
						{Object.entries(msgReactions).map(([emoji, data]) => {
							const iMine = data.users?.includes(myUserId);
							const count = data.count || 1;
							return (
								<button
									key={emoji}
									className={`reaction-pill${iMine ? ' mine' : ''}`}
									onClick={() => onReact(msg.id, emoji)}
									title={iMine ? 'Remove reaction' : 'React'}>
									<span>{emoji}</span>
									{count > 1 && <span style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--ink-soft)' }}>{count}</span>}
								</button>
							);
						})}
					</div>
				)}

				{!isGrouped && (
					<div style={{ display: 'flex', gap: '0.3rem', paddingInline: '0.25rem', alignItems: 'center' }}>
						<span style={{ color: 'var(--ink-faint)', fontSize: '0.6rem' }}>{timeAgo(msg.ts)}</span>
						<span style={{ color: 'var(--paper-deep)', fontSize: '0.6rem', background: 'var(--paper-mid)', borderRadius: 4, padding: '0 4px' }}>p.{(msg.page ?? 0) + 1}</span>
						{isMe && isLast && !msg._pending && (
							<span className={isRead ? 'tick-read' : 'tick-sent'} style={{ fontSize: '0.7rem', lineHeight: 1, display: 'flex', alignItems: 'center', gap: 1 }} title={isRead ? 'Seen' : 'Sent'}>
								{isRead ? (
									<svg width="14" height="10" viewBox="0 0 20 12" fill="none">
										<path d="M1 6l4 4L13 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
										<path d="M7 6l4 4 8-8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
									</svg>
								) : (
									<svg width="11" height="10" viewBox="0 0 14 12" fill="none">
										<path d="M1 6l4 4L13 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
									</svg>
								)}
							</span>
						)}
						{/* Sending indicator for optimistic messages */}
						{isMe && msg._pending && !msg._failed && (
							<span style={{ fontSize: '0.6rem', color: 'var(--ink-faint)', fontStyle: 'italic' }}>sending…</span>
						)}
					</div>
				)}

				{isMe && msg._failed && (
					<div role="alert" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', paddingInline: '0.25rem', fontSize: '0.65rem' }}>
						<span style={{ color: '#c0392b', fontWeight: 700 }}>⚠️ Not sent</span>
						<button onClick={() => onRetry(msg.clientId)} style={{ color: 'var(--amber)', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}>Retry</button>
						<button onClick={() => onRemove(msg.clientId)} style={{ color: 'var(--ink-faint)', fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}>Remove</button>
					</div>
				)}
			</div>
		</div>
	);
}

// ─── Typing Indicator Bubble ─────────────────────────────────────────────────
function TypingBubble({ partner }) {
	return (
		<div className="msg-bubble" style={{ display: 'flex', gap: '0.4rem', alignItems: 'flex-end' }}>
			<div style={{ width: 26, height: 26, borderRadius: '50%', background: partner.color || '#999', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.62rem', color: '#fff', flexShrink: 0 }}>
				{(partner.name || '?')[0]?.toUpperCase()}
			</div>
			<div style={{ padding: '0.55rem 0.9rem', background: 'var(--paper)', border: '1px solid var(--paper-deep)', borderRadius: '18px 18px 18px 4px', display: 'flex', alignItems: 'center', gap: 4, boxShadow: '0 1px 4px rgba(26,18,8,0.07)' }}>
				<span className="typing-dot" />
				<span className="typing-dot" />
				<span className="typing-dot" />
			</div>
		</div>
	);
}

// ─── Chat Sidebar ─────────────────────────────────────────────────────────────
function ChatSidebar({ messages, partner, myUserId, currentPage, onSend, onClose, isMobile, bookTitle, myName, myColor, partnerTyping, onTyping, onTypingStop, onReact }) {
	const [text, setText] = useState('');
	const [emojiOpen, setEmojiOpen] = useState(false);
	const [replyTo, setReplyTo] = useState(null);
	const [popup, setPopup] = useState(null);
	const [inputOffset, setInputOffset] = useState(0);
	const [readUpTo, setReadUpTo] = useState(null);

	// ── Optimistic messages: shown instantly by sender, replaced by the server
	//    copy with the same clientId. A failed send stays, marked "Not sent".
	const [pendingMessages, setPendingMessages] = useState([]);

	const endRef = useRef();
	const inputRef = useRef();
	const prevPartnerMsgCount = useRef(0);

	// Merge Firebase messages with the pending ones not yet echoed back.
	// Old messages without a clientId are simply shown as they are.
	const serverClientIds = new Set(messages.map((m) => m.clientId).filter(Boolean));
	const allMessages = [
		...messages,
		...pendingMessages.filter((p) => !serverClientIds.has(p.clientId)),
	];

	// Reactions come from each message doc: reactions: { <uid>: [emoji, ...] }.
	// Shaped as { [msgId]: { [emoji]: { count, users } } } for the bubbles.
	const reactions = {};
	for (const m of messages) {
		const byEmoji = {};
		for (const [uid, emojis] of Object.entries(m.reactions || {})) {
			for (const e of emojis || []) {
				byEmoji[e] = byEmoji[e] || { count: 0, users: [] };
				byEmoji[e].count++;
				byEmoji[e].users.push(uid);
			}
		}
		if (Object.keys(byEmoji).length) reactions[m.id] = byEmoji;
	}

	// Closing the chat clears my "typing" state.
	useEffect(() => () => onTypingStop(), [onTypingStop]);

	useEffect(() => {
		endRef.current?.scrollIntoView({ behavior: 'smooth' });
	}, [allMessages.length, partnerTyping]);

	useEffect(() => { setTimeout(() => inputRef.current?.focus(), 80); }, []);

	useEffect(() => {
		const partnerMsgs = messages.filter(m => m.userId !== myUserId);
		if (partnerMsgs.length > prevPartnerMsgCount.current) {
			const last = partnerMsgs[partnerMsgs.length - 1];
			if (last) setReadUpTo(last.id);
		}
		prevPartnerMsgCount.current = partnerMsgs.length;
	}, [messages, myUserId]);

	useEffect(() => {
		const partnerMsgs = messages.filter(m => m.userId !== myUserId);
		if (partnerMsgs.length > 0) {
			setReadUpTo(partnerMsgs[partnerMsgs.length - 1].id);
		}
	}, [messages, myUserId]);

	useEffect(() => {
		if (!isMobile || !window.visualViewport) return;
		const h = () => setInputOffset(Math.max(0, window.innerHeight - window.visualViewport.height - 10));
		window.visualViewport.addEventListener('resize', h);
		window.visualViewport.addEventListener('scroll', h);
		return () => { window.visualViewport.removeEventListener('resize', h); window.visualViewport.removeEventListener('scroll', h); };
	}, [isMobile]);

	useEffect(() => {
		const el = inputRef.current; if (!el) return;
		el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 120) + 'px';
	}, [text]);

	// Send (or re-send) a pending message; on failure mark it "Not sent".
	const setPendingFailed = (clientId, failed) =>
		setPendingMessages(prev => prev.map(p => (p.clientId === clientId ? { ...p, _failed: failed } : p)));
	const deliver = (p) => {
		onSend(p.text, p.replyTo, p.clientId).catch((err) => {
			console.error('Message not sent:', err);
			setPendingFailed(p.clientId, true);
		});
	};
	const retrySend = (clientId) => {
		const p = pendingMessages.find(m => m.clientId === clientId);
		if (!p) return;
		setPendingFailed(clientId, false);
		deliver(p);
	};
	const removePending = (clientId) => setPendingMessages(prev => prev.filter(p => p.clientId !== clientId));

	const send = () => {
		if (!text.trim()) return;

		// Capture replyTo before clearing state
		const pendingReply = replyTo;
		const pendingText = text.trim();

		// ── Add optimistic message so sender sees it (with replyTo) immediately ──
		const clientId = crypto.randomUUID();
		const optimistic = {
			id: `pending-${clientId}`,
			clientId,
			userId: myUserId,
			name: myName || 'You',
			color: myColor,
			text: pendingText,
			page: currentPage,
			ts: Date.now(),
			replyTo: pendingReply ?? null,
			_pending: true,
		};
		setPendingMessages(prev => [...prev, optimistic]);

		deliver(optimistic);
		setText('');
		setReplyTo(null);
		setEmojiOpen(false);
		haptic(8);
		setTimeout(() => inputRef.current?.focus(), 10);
	};


	const toggleReaction = (msgId, emoji) => {
		const msg = messages.find(m => m.id === msgId);
		if (!msg) return; // not on the server yet (pending), nothing to react to
		const iMine = (msg.reactions?.[myUserId] || []).includes(emoji);
		onReact(msgId, emoji, !iMine);
		haptic(5);
	};

	// Use allMessages (Firebase + optimistic) for rendering
	const grouped = allMessages.map((msg, i) => {
		const prev = allMessages[i - 1];
		return { ...msg, isGrouped: !!(prev && prev.userId === msg.userId && (msg.ts - prev.ts) < 60000) };
	});

	const insertEmoji = (emoji) => {
		const el = inputRef.current;
		if (!el) { setText(t => t + emoji); return; }
		const start = el.selectionStart ?? text.length;
		const end = el.selectionEnd ?? text.length;
		const next = text.slice(0, start) + emoji + text.slice(end);
		setText(next);
		requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + emoji.length, start + emoji.length); });
	};

	const myMessages = grouped.filter(m => m.userId === myUserId);
	const lastMyMsgId = myMessages.length > 0 ? myMessages[myMessages.length - 1].id : null;

	const inner = (
		<div style={{ display: 'flex', flexDirection: 'column', height: '100%', paddingBottom: isMobile ? inputOffset : 0, minHeight: 0 }}>
			{isMobile && <div className="sheet-handle" />}

			{/* ── Header ── */}
			<div style={{ padding: '0.85rem 1rem', borderBottom: '1px solid var(--paper-deep)', display: 'flex', alignItems: 'center', gap: '0.6rem', flexShrink: 0, background: 'rgba(247,242,234,0.8)', backdropFilter: 'blur(10px)' }}>
				<div style={{ position: 'relative', flexShrink: 0 }}>
					<div style={{ width: 36, height: 36, borderRadius: '50%', background: partner.color || '#999', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.85rem', color: '#fff' }}>
						{(partner.name || '?')[0]?.toUpperCase()}
					</div>
					<div style={{ position: 'absolute', bottom: 1, right: 1, width: 9, height: 9, borderRadius: '50%', background: 'var(--sage)', border: '2px solid rgba(247,242,234,1)' }} />
				</div>
				<div style={{ flex: 1, minWidth: 0 }}>
					<p style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--ink)', lineHeight: 1.2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{partner.name || 'Partner'}</p>
					<p style={{ fontSize: '0.65rem', color: 'var(--sage)', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
						<span style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--sage)', display: 'inline-block', animation: 'pulse 2s ease-in-out infinite', flexShrink: 0 }} />
						{partnerTyping ? <em>typing…</em> : `Online · p.${(partner.page ?? 0) + 1}`}
					</p>
				</div>
				<button onClick={onClose}
					style={{ width: 30, height: 30, borderRadius: '50%', background: 'var(--paper)', border: '1.5px solid var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-faint)', fontSize: '0.85rem', cursor: 'pointer', flexShrink: 0, transition: 'all 0.15s' }}
					onMouseOver={e => { e.currentTarget.style.background = 'var(--ink)'; e.currentTarget.style.color = '#fff'; }}
					onMouseOut={e => { e.currentTarget.style.background = 'var(--paper)'; e.currentTarget.style.color = 'var(--ink-faint)'; }}>
					✕
				</button>
			</div>

			{/* ── Swipe hint ── */}
			{messages.length > 0 && messages.length < 3 && (
				<div style={{ padding: '0.4rem 1rem', background: 'rgba(194,120,58,0.06)', borderBottom: '1px solid var(--paper-deep)', display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0 }}>
					<span style={{ fontSize: '0.9rem' }}>👈</span>
					<span style={{ fontSize: '0.65rem', color: 'var(--ink-faint)', fontStyle: 'italic' }}>Swipe a message right to reply · long-press to react</span>
				</div>
			)}

			{/* ── Messages ── */}
			<div
				className="chat-scroll"
				style={{ flex: 1, overflowY: 'auto', padding: '0.75rem 0.85rem', display: 'flex', flexDirection: 'column', gap: '0.15rem', minHeight: 0 }}>
				{allMessages.length === 0 && (
					<div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '3rem 1rem', textAlign: 'center', gap: '0.75rem' }}>
						<div style={{ fontSize: '2.2rem', animation: 'floatBob 3s ease-in-out infinite' }}>✍️</div>
						<p style={{ color: 'var(--ink-faint)', fontSize: '0.83rem', fontStyle: 'italic', fontFamily: "'Crimson Pro', serif", lineHeight: 1.7, maxWidth: 200 }}>
							Start the conversation…<br />
							<span style={{ fontSize: '0.7rem' }}>Swipe a message right to reply</span>
						</p>
					</div>
				)}

				{grouped.map((msg, i) => {
					const isMe = msg.userId === myUserId;
					const isLastMine = msg.id === lastMyMsgId;
					return (
						<SwipeableMessage
							key={msg.id}
							msg={msg}
							isMe={isMe}
							isLast={isLastMine}
							myUserId={myUserId}
							allMessages={allMessages}
							reactions={reactions}
							partnerColor={partner.color}
							onReply={setReplyTo}
							onReact={toggleReaction}
							onRetry={retrySend}
							onRemove={removePending}
							onContextMenu={e => { e.preventDefault(); setPopup({ msgId: msg.id, x: e.clientX, y: e.clientY }); }}
						/>
					);
				})}

				{partnerTyping && <TypingBubble partner={partner} />}

				{popup && (
					<ReactionPopup
						x={popup.x} y={popup.y}
						onReact={emoji => toggleReaction(popup.msgId, emoji)}
						onReply={() => {
							const m = allMessages.find(m => m.id === popup.msgId);
							if (m) setReplyTo(m);
						}}
						onClose={() => setPopup(null)}
					/>
				)}
				<div ref={endRef} />
			</div>

			{/* ── Reply preview bar ── */}
			{replyTo && (
				<div style={{ padding: '0.45rem 0.85rem', background: 'rgba(194,120,58,0.07)', borderTop: '2px solid var(--amber)', display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
					<div style={{ width: 3, alignSelf: 'stretch', background: 'var(--amber)', borderRadius: 3, flexShrink: 0 }} />
					<div style={{ flex: 1, minWidth: 0 }}>
						<p style={{ fontSize: '0.65rem', color: 'var(--amber)', fontWeight: 700, marginBottom: 1 }}>
							{replyTo.userId === myUserId ? 'Reply to yourself' : `Reply to ${replyTo.name}`}
						</p>
						<p style={{ fontSize: '0.78rem', color: 'var(--ink-soft)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
							{replyTo.text?.slice(0, 60)}{replyTo.text?.length > 60 ? '…' : ''}
						</p>
					</div>
					<button onClick={() => setReplyTo(null)}
						style={{ width: 22, height: 22, borderRadius: '50%', background: 'var(--paper-deep)', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-faint)', fontSize: '0.72rem', cursor: 'pointer', flexShrink: 0 }}>
						✕
					</button>
				</div>
			)}

			{/* ── Input ── */}
			<div style={{ padding: '0.55rem 0.7rem', borderTop: '1px solid var(--paper-deep)', flexShrink: 0, background: '#fff' }}>
				<div
					style={{ display: 'flex', gap: '0.4rem', alignItems: 'flex-end', background: 'var(--paper)', border: '1.5px solid var(--paper-deep)', borderRadius: 16, padding: '0.4rem 0.4rem 0.4rem 0.85rem', transition: 'border-color 0.2s, box-shadow 0.2s' }}
					onFocusCapture={e => { e.currentTarget.style.borderColor = 'var(--amber)'; e.currentTarget.style.boxShadow = '0 0 0 3px rgba(194,120,58,0.1)'; }}
					onBlurCapture={e => { if (!emojiOpen) { e.currentTarget.style.borderColor = 'var(--paper-deep)'; e.currentTarget.style.boxShadow = 'none'; } }}>
					<textarea
						ref={inputRef}
						value={text}
						onChange={e => {
							setText(e.target.value);
							if (e.target.value.trim()) onTyping(); else onTypingStop();
						}}
						onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
						placeholder={`Message ${partner.name || 'partner'}…`}
						rows={1}
						style={{ flex: 1, background: 'transparent', resize: 'none', color: 'var(--ink)', fontSize: '0.9rem', lineHeight: 1.5, fontFamily: "'Lora', serif", maxHeight: 110, overflowY: 'auto', outline: 'none', border: 'none', paddingTop: 2 }}
					/>
					<div style={{ position: 'relative', flexShrink: 0 }}>
						{emojiOpen && <EmojiPicker onSelect={insertEmoji} onClose={() => setEmojiOpen(false)} />}
						<button
							onClick={() => setEmojiOpen(v => !v)}
							title="Emoji"
							style={{ width: 32, height: 32, borderRadius: 10, border: 'none', background: emojiOpen ? 'var(--paper-deep)' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '1.05rem', transition: 'background 0.15s', flexShrink: 0 }}>
							😊
						</button>
					</div>
					{text.length > 420 && (
						<span style={{ fontSize: '0.6rem', color: text.length > 480 ? '#e05c4a' : 'var(--ink-faint)', alignSelf: 'center', marginRight: 2 }}>
							{500 - text.length}
						</span>
					)}
					<button
						onClick={send}
						disabled={!text.trim()}
						style={{ width: 34, height: 34, borderRadius: 11, border: 'none', flexShrink: 0, background: text.trim() ? 'linear-gradient(135deg, var(--amber), var(--amber-glow))' : 'var(--paper-deep)', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.18s', cursor: text.trim() ? 'pointer' : 'not-allowed', boxShadow: text.trim() ? '0 2px 10px rgba(194,120,58,0.35)' : 'none' }}>
						<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={text.trim() ? '#fff' : 'var(--ink-faint)'} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ transform: 'rotate(90deg)' }}>
							<path d="M12 19V5M5 12l7-7 7 7" />
						</svg>
					</button>
				</div>
				<p style={{ color: 'var(--ink-faint)', fontSize: '0.6rem', textAlign: 'center', marginTop: '0.3rem' }}>
					Enter to send · Shift+Enter for new line
				</p>
			</div>
		</div>
	);

	if (isMobile) {
		return (
			<>
				<div className="sheet-backdrop" onClick={onClose} />
				<div className="side-sheet light-sheet bottom-sheet" style={{ maxHeight: '92vh' }}>
					{inner}
				</div>
			</>
		);
	}

	return (
		<div className="chat-sidebar chat-sidebar-wrap sidebar-desktop">
			{inner}
		</div>
	);
}

// ─── Spotify Logo ─────────────────────────────────────────────────────────────
function SpotifyLogo({ size = 24, color = 'currentColor' }) {
	return (
		<svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
			<path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" />
		</svg>
	);
}

// ─── PKCE helpers ─────────────────────────────────────────────────────────────
function _b64url(buf) { return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, ''); }
async function _challenge(v) { return _b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))); }
function _rand(n) { const ch = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; return Array.from(crypto.getRandomValues(new Uint8Array(n))).map((b) => ch[b % ch.length]).join(''); }

const SP_SCOPES = [
	'streaming',
	'user-read-email',
	'user-read-private',
	'user-read-playback-state',
	'user-modify-playback-state',
	'playlist-read-private',
	'playlist-read-collaborative',
	'user-library-read',
].join(' ');

// ─── Spotify API helper ───────────────────────────────────────────────────────
async function _spFetch(url, token, options = {}) {
	const res = await fetch(url, {
		...options,
		headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
	});
	if (res.status === 204) return null;
	if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.error?.message || `Spotify ${res.status}`); }
	return res.json();
}

// ─── fetchAllPlaylists ────────────────────────────────────────────────────────
async function _fetchAllPlaylists(token) {
	const all = []; const seen = new Set();
	const add = (items) => { if (!items) return; for (const pl of items) { if (!pl?.id || seen.has(pl.id)) continue; seen.add(pl.id); all.push(pl); } };
	try {
		let url = 'https://api.spotify.com/v1/me/playlists?limit=50'; let pages = 0;
		while (url && pages < 10) { const d = await _spFetch(url, token); add(d?.items); url = d?.next || null; pages++; }
	} catch (e) { console.warn('Playlists:', e); }
	const curatedTerms = ['Daily Mix 1','Daily Mix 2','Daily Mix 3','Daily Mix 4','Daily Mix 5','Daily Mix 6','daylist','DJ','Discover Weekly','Release Radar','On Repeat','Repeat Rewind','Your Top Songs'];
	await Promise.allSettled(curatedTerms.map(async (term) => {
		try {
			const d = await _spFetch(`https://api.spotify.com/v1/search?q=${encodeURIComponent(term)}&type=playlist&limit=5`, token);
			add((d?.playlists?.items || []).filter(pl => pl?.owner?.id === 'spotify' || pl?.owner?.display_name?.toLowerCase() === 'spotify'));
		} catch {}
	}));
	const ORDER = ['daily mix','daylist',' dj','discover weekly','release radar','on repeat','repeat rewind','your top songs'];
	all.sort((a, b) => {
		const aS = a.owner?.id === 'spotify' ? 1 : 0; const bS = b.owner?.id === 'spotify' ? 1 : 0;
		if (aS !== bS) return bS - aS;
		const aN = (a.name||'').toLowerCase(); const bN = (b.name||'').toLowerCase();
		const aI = ORDER.findIndex(k => aN.includes(k)); const bI = ORDER.findIndex(k => bN.includes(k));
		if (aI !== -1 && bI !== -1) return aI - bI; if (aI !== -1) return -1; if (bI !== -1) return 1;
		return aN.localeCompare(bN);
	});
	return all;
}

// ─── useSpotify ───────────────────────────────────────────────────────────────
function useSpotify({ roomId, clientId, redirectUri }) {
	const [token,            setToken]            = useState(() => sessionStorage.getItem('sp_token') || null);
	const [player,           setPlayer]           = useState(null);
	const [deviceId,         setDeviceId]         = useState(null);
	const [playerState,      setPlayerState]      = useState(null);
	const [musicSync,        setMusicSync]        = useState(null);
	const [playlists,        setPlaylists]        = useState([]);
	const [loadingPlaylists, setLoadingPlaylists] = useState(false);
	const [sdkReady,         setSdkReady]         = useState(false);
	const [connecting,       setConnecting]       = useState(false);
	const [error,            setError]            = useState(null);

	const suppressSync = useRef(false);
	const lastSentRef  = useRef(null);
	const isSyncing    = useRef(false);

	useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		const code = params.get('code'); const verifier = sessionStorage.getItem('sp_verifier');
		if (!code || !verifier) return;
		window.history.replaceState({}, '', window.location.pathname);
		fetch('https://accounts.spotify.com/api/token', {
			method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ client_id: clientId, grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier }),
		}).then(r => r.json()).then(d => {
			if (d.access_token) {
				sessionStorage.setItem('sp_token', d.access_token);
				if (d.refresh_token) sessionStorage.setItem('sp_refresh', d.refresh_token);
				setToken(d.access_token); setError(null);
			} else { setError('Spotify auth failed: ' + (d.error_description || d.error || 'unknown')); }
			sessionStorage.removeItem('sp_verifier');
		}).catch(e => setError('Token exchange failed: ' + e.message));
	}, [clientId, redirectUri]);

	useEffect(() => {
		if (!token) return;
		if (window.Spotify) { setSdkReady(true); return; }
		window.onSpotifyWebPlaybackSDKReady = () => setSdkReady(true);
		if (!document.getElementById('spotify-sdk')) {
			const s = document.createElement('script');
			s.id = 'spotify-sdk'; s.src = 'https://sdk.scdn.co/spotify-player.js';
			document.head.appendChild(s);
		}
	}, [token]);

	useEffect(() => {
		if (!sdkReady || !token) return;
		const p = new window.Spotify.Player({ name: 'PageTurn 📚', getOAuthToken: cb => cb(token), volume: 0.6 });

		p.addListener('ready',     ({ device_id }) => { setDeviceId(device_id); setConnecting(false); });
		p.addListener('not_ready', () => setDeviceId(null));
		p.addListener('player_state_changed', (state) => {
			if (!state) return;
			setPlayerState(state);
			if (suppressSync.current) {
				const track = state.track_window?.current_track;
				if (!track) return;
				const payload = {
					trackUri: track.uri, trackName: track.name,
					artistName: track.artists?.[0]?.name || '',
					albumArt: track.album?.images?.[0]?.url || '',
					albumName: track.album?.name || '',
					isPlaying: !state.paused,
					position: state.position, duration: state.duration || 0,
					sentAt: Date.now(),
				};
				const last = lastSentRef.current;
				const changed = !last || last.trackUri !== payload.trackUri || last.isPlaying !== payload.isPlaying || Math.abs((last.position||0) - payload.position) > 3000;
				if (changed) { lastSentRef.current = payload; saveMusicState(roomId, payload).catch(console.error); }
			}
		});
		p.addListener('initialization_error', ({ message }) => setError(message));
		p.addListener('authentication_error', ({ message }) => { setError(message); sessionStorage.removeItem('sp_token'); setToken(null); });
		p.addListener('account_error', ({ message }) => setError('Spotify Premium required. ' + message));

		setConnecting(true); p.connect(); setPlayer(p);
		return () => p.disconnect();
	}, [sdkReady, token, roomId]);

	useEffect(() => {
		if (!token) return;
		setLoadingPlaylists(true);
		_fetchAllPlaylists(token).then(setPlaylists).catch(e => console.error('Playlist fetch:', e)).finally(() => setLoadingPlaylists(false));
	}, [token]);

	useEffect(() => {
		if (!roomId) return;
		return subscribeMusicState(roomId, setMusicSync);
	}, [roomId]);

	useEffect(() => {
		if (!musicSync || !deviceId || !token) return;
		if (suppressSync.current || isSyncing.current) return;
		const age = Date.now() - (musicSync.sentAt || 0);
		if (age > 30000) return;
		const localTrack = playerState?.track_window?.current_track?.uri;
		const localPaused = playerState?.paused;
		if (localTrack === musicSync.trackUri && localPaused === !musicSync.isPlaying) return;
		isSyncing.current = true;
		(async () => {
			try {
				const drift = Date.now() - (musicSync.sentAt || Date.now());
				const position = Math.max(0, (musicSync.position || 0) + drift);
				await fetch('https://api.spotify.com/v1/me/player', { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ device_ids: [deviceId], play: false }) });
				await new Promise(r => setTimeout(r, 300));
				await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${deviceId}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ uris: [musicSync.trackUri], position_ms: position }) });
				if (!musicSync.isPlaying) { await new Promise(r => setTimeout(r, 400)); await fetch('https://api.spotify.com/v1/me/player/pause', { method: 'PUT', headers: { Authorization: `Bearer ${token}` } }); }
			} catch (e) { console.error('Sync apply:', e); } finally { isSyncing.current = false; }
		})();
	}, [musicSync?.trackUri, musicSync?.isPlaying, musicSync?.sentAt, deviceId, token]);

	const login = useCallback(async () => {
		const verifier = _rand(64); const challenge = await _challenge(verifier);
		sessionStorage.setItem('sp_verifier', verifier);
		window.location.href = `https://accounts.spotify.com/authorize?` + new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: SP_SCOPES, code_challenge_method: 'S256', code_challenge: challenge });
	}, [clientId, redirectUri]);

	const logout = useCallback(() => {
		['sp_token','sp_refresh'].forEach(k => sessionStorage.removeItem(k));
		setToken(null); setPlayer(null); setDeviceId(null); setPlayerState(null); setPlaylists([]);
		player?.disconnect();
	}, [player]);

	const togglePlay   = useCallback(async () => { suppressSync.current = true; try { await player?.togglePlay(); } finally { setTimeout(() => { suppressSync.current = false; }, 3000); } }, [player]);
	const nextTrack    = useCallback(async () => { suppressSync.current = true; try { await player?.nextTrack(); }  finally { setTimeout(() => { suppressSync.current = false; }, 3000); } }, [player]);
	const prevTrack    = useCallback(async () => { suppressSync.current = true; try { await player?.previousTrack(); } finally { setTimeout(() => { suppressSync.current = false; }, 3000); } }, [player]);
	const setVolume    = useCallback((v) => player?.setVolume(v), [player]);

	const playPlaylist = useCallback(async (contextUri) => {
		if (!token || !deviceId) return;
		suppressSync.current = true;
		try {
			await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${deviceId}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ context_uri: contextUri }) });
		} finally { setTimeout(() => { suppressSync.current = false; }, 3000); }
	}, [token, deviceId]);

	return { token, login, logout, player, deviceId, connecting, playerState, musicSync, playlists, loadingPlaylists, sdkReady, error, playPlaylist, togglePlay, nextTrack, prevTrack, setVolume };
}

// ─── Music Sidebar ────────────────────────────────────────────────────────────
function MusicSidebar({ roomId, onClose, isMobile }) {
	const clientId    = import.meta.env.VITE_SPOTIFY_CLIENT_ID || '';
	const redirectUri = import.meta.env.VITE_SPOTIFY_REDIRECT  || window.location.origin + '/';
	const sp = useSpotify({ roomId, clientId, redirectUri });

	const [volume,       setVolumeLocal] = useState(0.6);
	const [seeking,      setSeeking]     = useState(false);
	const [seekVal,      setSeekVal]     = useState(0);
	const [showPlaylists,setShowPlaylists] = useState(false);

	const localTrack  = sp.playerState?.track_window?.current_track;
	const isPlaying   = sp.token ? !(sp.playerState?.paused ?? true) : false;
	const position    = sp.playerState?.position    || 0;
	const duration    = sp.playerState?.duration    || 0;
	const isLocal     = !!sp.token && !!localTrack;

	const syncedTrack = sp.musicSync;
	const display = isLocal
		? {
			name:     localTrack.name,
			artist:   localTrack.artists?.map(a => a.name).join(', ') || '',
			albumArt: localTrack.album?.images?.[0]?.url || '',
			albumName:localTrack.album?.name || '',
			isPlaying,
			position,
			duration,
		}
		: syncedTrack
		? {
			name:     syncedTrack.trackName,
			artist:   syncedTrack.artistName,
			albumArt: syncedTrack.albumArt,
			albumName:syncedTrack.albumName,
			isPlaying:syncedTrack.isPlaying,
			position: syncedTrack.position || 0,
			duration: syncedTrack.duration  || 0,
		}
		: null;

	const fmtTime = (ms) => { if (!ms || ms < 0) return '0:00'; const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
	const progressPct = display?.duration ? Math.min(100, ((seeking ? seekVal : display.position) / display.duration) * 100) : 0;

	const handleVolume = (v) => { setVolumeLocal(v); sp.setVolume(v); };
	const handleSeekCommit = (ms) => {
		if (!isLocal || !sp.deviceId || !sp.token) return;
		setSeeking(false);
		fetch(`https://api.spotify.com/v1/me/player/seek?position_ms=${ms}`, { method: 'PUT', headers: { Authorization: `Bearer ${sp.token}` } }).catch(console.error);
	};

	const wrapStyle = { background: '#0d0d0d', display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' };

	const inner = (
		<>
			{isMobile && <div className="sheet-handle" style={{ background: '#333' }} />}

			{display?.albumArt && (
				<div style={{ position: 'absolute', inset: 0, zIndex: 0, backgroundImage: `url(${display.albumArt})`, backgroundSize: 'cover', backgroundPosition: 'center', filter: 'blur(60px) brightness(0.18) saturate(1.8)', transform: 'scale(1.15)', pointerEvents: 'none' }} />
			)}

			<div style={{ position: 'relative', zIndex: 2, padding: '0.9rem 1rem', display: 'flex', alignItems: 'center', gap: '0.65rem', borderBottom: '1px solid rgba(255,255,255,0.06)', background: 'rgba(13,13,13,0.55)', backdropFilter: 'blur(20px)', flexShrink: 0 }}>
				<SpotifyLogo size="18" color="#1DB954" />
				<span style={{ flex: 1, color: '#fff', fontFamily: "'Lora',serif", fontWeight: 700, fontSize: '0.92rem' }}>Music</span>
				{sp.token && (
					<>
						<button
							onClick={() => setShowPlaylists(v => !v)}
							title="Browse playlists"
							style={{ fontSize: '0.61rem', color: showPlaylists ? '#1DB954' : '#888', background: 'transparent', border: '1px solid ' + (showPlaylists ? '#1DB954' : '#2e2e2e'), borderRadius: 6, padding: '2px 9px', cursor: 'pointer', transition: 'all 0.15s' }}>
							{showPlaylists ? 'Now Playing' : 'Playlists'}
						</button>
						<button
							onClick={sp.logout}
							style={{ fontSize: '0.61rem', color: '#666', background: 'transparent', border: '1px solid #2e2e2e', borderRadius: 6, padding: '2px 9px', cursor: 'pointer', transition: 'all 0.15s' }}
							onMouseOver={e => { e.currentTarget.style.color = '#fff'; e.currentTarget.style.borderColor = '#555'; }}
							onMouseOut={e =>  { e.currentTarget.style.color = '#666'; e.currentTarget.style.borderColor = '#2e2e2e'; }}>
							Disconnect
						</button>
					</>
				)}
				<button onClick={onClose} className="sp-btn" style={{ width: 30, height: 30, color: '#777', background: 'rgba(255,255,255,0.07)', borderRadius: '50%', fontSize: '0.82rem' }}>✕</button>
			</div>

			{!sp.token ? (
				<div style={{ position: 'relative', zIndex: 1, flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2rem 1.75rem', gap: '1.5rem', textAlign: 'center', overflowY: 'auto' }}>
					<div style={{ width: 80, height: 80, borderRadius: '50%', background: 'linear-gradient(135deg,#1DB954 0%,#0f7a35 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 0 0 rgba(29,185,84,0.4)', animation: 'spPulse 2.4s ease-in-out infinite', flexShrink: 0 }}>
						<SpotifyLogo size="40" color="#fff" />
					</div>
					<div style={{ maxWidth: 280 }}>
						<p style={{ color: '#fff', fontFamily: "'Lora',serif", fontWeight: 700, fontSize: '1.1rem', marginBottom: '0.6rem', lineHeight: 1.3 }}>Listen Together</p>
						<p style={{ color: '#a0a0a0', fontSize: '0.82rem', lineHeight: 1.75 }}>Connect Spotify Premium. Play anything on your phone, laptop, or any device — it syncs live to your reading partner.</p>
					</div>
					{!clientId && (
						<div style={{ width: '100%', background: 'rgba(224,92,74,0.1)', border: '1px solid rgba(224,92,74,0.25)', borderRadius: 10, padding: '0.65rem 0.9rem' }}>
							<p style={{ color: '#e05c4a', fontSize: '0.73rem', fontWeight: 600 }}>⚠ VITE_SPOTIFY_CLIENT_ID not set in .env</p>
						</div>
					)}
					{sp.error && (
						<div style={{ width: '100%', background: 'rgba(224,92,74,0.1)', border: '1px solid rgba(224,92,74,0.25)', borderRadius: 10, padding: '0.65rem 0.9rem' }}>
							<p style={{ color: '#e05c4a', fontSize: '0.73rem' }}>⚠ {sp.error}</p>
						</div>
					)}
					<button onClick={sp.login} disabled={!clientId}
						style={{ background: clientId ? '#1DB954' : '#2a2a2a', color: '#fff', border: 'none', borderRadius: 100, padding: '0.85rem 2.5rem', fontWeight: 800, fontSize: '0.92rem', cursor: clientId ? 'pointer' : 'not-allowed', boxShadow: clientId ? '0 4px 24px rgba(29,185,84,0.45)' : 'none', fontFamily: "'Lora',serif", letterSpacing: '0.03em', transition: 'all 0.18s' }}>
						Connect with Spotify
					</button>
					{syncedTrack && (
						<div style={{ width: '100%', background: '#181818', border: '1px solid #2a2a2a', borderRadius: 14, padding: '0.9rem', display: 'flex', alignItems: 'center', gap: '0.9rem' }}>
							{syncedTrack.albumArt && <img src={syncedTrack.albumArt} alt="" style={{ width: 48, height: 48, borderRadius: 8, objectFit: 'cover', flexShrink: 0, boxShadow: '0 4px 12px rgba(0,0,0,0.5)' }} />}
							<div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
								<p style={{ color: '#999', fontSize: '0.6rem', fontWeight: 700, letterSpacing: '0.08em', marginBottom: 3 }}>PARTNER IS LISTENING TO</p>
								<p style={{ color: '#fff', fontWeight: 700, fontSize: '0.83rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{syncedTrack.trackName}</p>
								<p style={{ color: '#777', fontSize: '0.71rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{syncedTrack.artistName}</p>
							</div>
						</div>
					)}
				</div>

			) : showPlaylists ? (
				<div style={{ position: 'relative', zIndex: 1, flex: 1, overflowY: 'auto', padding: '0.5rem 0' }}>
					{sp.loadingPlaylists ? (
						<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '3rem', gap: '0.75rem', flexDirection: 'column' }}>
							<div style={{ width: 24, height: 24, border: '2.5px solid rgba(29,185,84,0.3)', borderTopColor: '#1DB954', borderRadius: '50%', animation: 'spSpin 0.8s linear infinite' }} />
							<p style={{ color: '#555', fontSize: '0.78rem' }}>Loading playlists…</p>
						</div>
					) : sp.playlists.length === 0 ? (
						<p style={{ color: '#555', textAlign: 'center', padding: '2rem', fontSize: '0.82rem' }}>No playlists found.</p>
					) : sp.playlists.map(pl => (
						<button
							key={pl.id}
							onClick={() => { sp.playPlaylist(pl.uri); setShowPlaylists(false); haptic(8); }}
							style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.6rem 1rem', background: 'none', border: 'none', cursor: 'pointer', transition: 'background 0.15s', textAlign: 'left' }}
							onMouseOver={e => e.currentTarget.style.background = 'rgba(255,255,255,0.05)'}
							onMouseOut={e =>  e.currentTarget.style.background = 'none'}>
							<div style={{ width: 44, height: 44, borderRadius: 6, overflow: 'hidden', background: '#1f1f1f', flexShrink: 0 }}>
								{pl.images?.[0]?.url
									? <img src={pl.images[0].url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
									: <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.2rem' }}>🎵</div>}
							</div>
							<div style={{ flex: 1, minWidth: 0 }}>
								<p style={{ color: '#fff', fontSize: '0.82rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pl.name}</p>
								<p style={{ color: '#555', fontSize: '0.68rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
									{pl.owner?.id === 'spotify' ? '✦ Spotify' : pl.owner?.display_name || ''}
									{pl.tracks?.total ? ` · ${pl.tracks.total} tracks` : ''}
								</p>
							</div>
						</button>
					))}
				</div>

			) : sp.connecting ? (
				<div style={{ position: 'relative', zIndex: 1, flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '0.75rem' }}>
					<div style={{ width: 28, height: 28, border: '2.5px solid rgba(29,185,84,0.3)', borderTopColor: '#1DB954', borderRadius: '50%', animation: 'spSpin 0.8s linear infinite' }} />
					<p style={{ color: '#555', fontSize: '0.78rem' }}>Connecting to Spotify…</p>
					<p style={{ color: '#3a3a3a', fontSize: '0.68rem' }}>Open Spotify on any device first</p>
				</div>

			) : sp.token && !sp.deviceId ? (
				<div style={{ position: 'relative', zIndex: 1, flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '1rem', padding: '2rem', textAlign: 'center' }}>
					<div style={{ fontSize: '2.5rem', animation: 'floatBob 3s ease-in-out infinite' }}>📱</div>
					<p style={{ color: '#fff', fontWeight: 700, fontFamily: "'Lora',serif", fontSize: '1rem' }}>Open Spotify</p>
					<p style={{ color: '#555', fontSize: '0.8rem', lineHeight: 1.75, maxWidth: 240 }}>Open the Spotify app on any device and start playing something. PageTurn will appear as a connected device.</p>
					{sp.error && <p style={{ color: '#e05c4a', fontSize: '0.73rem' }}>⚠ {sp.error}</p>}
				</div>

			) : display ? (
				<div style={{ position: 'relative', zIndex: 1, flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
					<div style={{ padding: '1.5rem 1.5rem 1rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem', flexShrink: 0 }}>
						<div style={{ position: 'relative' }}>
							<div style={{ width: isMobile ? 140 : 180, height: isMobile ? 140 : 180, borderRadius: 16, overflow: 'hidden', boxShadow: '0 20px 60px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.06)', transition: 'transform 0.3s', transform: display.isPlaying ? 'scale(1)' : 'scale(0.94)' }}>
								{display.albumArt
									? <img src={display.albumArt} alt="Album art" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
									: <div style={{ width: '100%', height: '100%', background: '#1f1f1f', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '3rem' }}>🎵</div>}
							</div>
							{isLocal && display.isPlaying && (
								<div style={{ position: 'absolute', bottom: 10, right: 10, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(8px)', borderRadius: 20, padding: '3px 9px', display: 'flex', alignItems: 'center', gap: 5 }}>
									{[1,2,3].map(i => <span key={i} className="eq-bar" style={{ height: `${4+i*3}px`, animationDelay: `${i*0.14}s` }} />)}
								</div>
							)}
						</div>
						<div style={{ textAlign: 'center', width: '100%' }}>
							<p style={{ color: '#fff', fontWeight: 800, fontSize: '1rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: '0.2rem' }}>{display.name}</p>
							<p style={{ color: '#a0a0a0', fontSize: '0.8rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{display.artist}</p>
							{!isLocal && (
								<span style={{ display: 'inline-block', marginTop: '0.35rem', fontSize: '0.62rem', color: '#1DB954', fontWeight: 700, letterSpacing: '0.07em', background: 'rgba(29,185,84,0.12)', borderRadius: 20, padding: '2px 10px' }}>
									PARTNER'S MUSIC
								</span>
							)}
						</div>
					</div>

					<div style={{ padding: '0 1.25rem 0.75rem', flexShrink: 0 }}>
						<div style={{ marginBottom: '0.85rem' }}>
							<div style={{ position: 'relative', height: 4, borderRadius: 4, background: 'rgba(255,255,255,0.12)', marginBottom: '0.3rem', cursor: isLocal ? 'pointer' : 'default' }}>
								<div style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: `${progressPct}%`, background: '#1DB954', borderRadius: 4, transition: seeking ? 'none' : 'width 1s linear', pointerEvents: 'none' }} />
								<input
									type="range" min={0} max={display.duration || 100}
									value={seeking ? seekVal : display.position || 0}
									onChange={e => { if (!isLocal) return; setSeeking(true); setSeekVal(Number(e.target.value)); }}
									onMouseUp={e => handleSeekCommit(Number(e.target.value))}
									onTouchEnd={e => handleSeekCommit(Number(e.target.value))}
									disabled={!isLocal}
									className="sp-track-range"
									style={{ position: 'absolute', inset: 0, width: '100%', margin: 0, opacity: 0, cursor: isLocal ? 'pointer' : 'default' }} />
							</div>
							<div style={{ display: 'flex', justifyContent: 'space-between' }}>
								<span style={{ color: '#666', fontSize: '0.63rem' }}>{fmtTime(seeking ? seekVal : display.position)}</span>
								<span style={{ color: '#666', fontSize: '0.63rem' }}>{fmtTime(display.duration)}</span>
							</div>
						</div>

						<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.65rem', marginBottom: '0.85rem' }}>
							<button onClick={sp.prevTrack} disabled={!isLocal} className="sp-btn" style={{ width: 40, height: 40, color: isLocal ? '#fff' : '#3a3a3a' }}>
								<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" /></svg>
							</button>
							<button onClick={sp.togglePlay} disabled={!isLocal} className="sp-btn" style={{ width: 58, height: 58, borderRadius: '50%', background: isLocal ? '#1DB954' : '#2a2a2a', color: '#fff', boxShadow: isLocal ? '0 4px 28px rgba(29,185,84,0.55)' : 'none' }}>
								{display.isPlaying
									? <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>
									: <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: 3 }}><polygon points="5 3 19 12 5 21 5 3" /></svg>}
							</button>
							<button onClick={sp.nextTrack} disabled={!isLocal} className="sp-btn" style={{ width: 40, height: 40, color: isLocal ? '#fff' : '#3a3a3a' }}>
								<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" /></svg>
							</button>
						</div>

						<div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
							<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={volume === 0 ? '#666' : '#a0a0a0'} strokeWidth="2" strokeLinecap="round">
								<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
								{volume > 0   && <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />}
								{volume > 0.5 && <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />}
							</svg>
							<div style={{ flex: 1, position: 'relative', height: 3, borderRadius: 3, background: 'rgba(255,255,255,0.1)' }}>
								<div style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: `${volume * 100}%`, background: '#a0a0a0', borderRadius: 3, pointerEvents: 'none' }} />
								<input type="range" min={0} max={1} step={0.01} value={volume} onChange={e => handleVolume(parseFloat(e.target.value))} className="sp-vol-range" style={{ position: 'absolute', inset: 0, width: '100%', margin: 0, opacity: 0, cursor: 'pointer' }} />
							</div>
						</div>
					</div>
				</div>

			) : (
				<div style={{ position: 'relative', zIndex: 1, flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '1.25rem', padding: '2.5rem 2rem', textAlign: 'center' }}>
					<div style={{ width: 64, height: 64, borderRadius: '50%', background: '#1a1a1a', border: '1px solid #2a2a2a', display: 'flex', alignItems: 'center', justifyContent: 'center', animation: 'floatBob 3.5s ease-in-out infinite' }}>
						<SpotifyLogo size="32" color="#333" />
					</div>
					<div>
						<p style={{ color: '#fff', fontFamily: "'Lora',serif", fontWeight: 700, fontSize: '1rem', marginBottom: '0.45rem' }}>Nothing playing yet</p>
						<p style={{ color: '#555', fontSize: '0.8rem', lineHeight: 1.75 }}>
							{sp.deviceId ? 'Press play in Spotify to start listening.' : 'Open Spotify on any device and hit play.'}
						</p>
					</div>
					<button onClick={() => setShowPlaylists(true)} style={{ background: 'rgba(29,185,84,0.15)', color: '#1DB954', border: '1px solid rgba(29,185,84,0.3)', borderRadius: 100, padding: '0.6rem 1.4rem', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer', transition: 'all 0.18s' }}>
						Browse Playlists
					</button>
				</div>
			)}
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

// ─── Recursive chapter outline flattener ─────────────────────────────────────
async function extractChapters(pdfDoc) {
	try {
		const outline = await pdfDoc.getOutline();
		if (!outline || outline.length === 0) return [];
		const chapters = [];
		const resolveItem = async (item, level) => {
			let pageNum = null;
			try {
				if (item.dest) {
					const dest = typeof item.dest === 'string' ? await pdfDoc.getDestination(item.dest) : item.dest;
					if (dest) { const ref = dest[0]; pageNum = (await pdfDoc.getPageIndex(ref)) + 1; }
				}
			} catch {}
			if (pageNum !== null && item.title?.trim()) chapters.push({ title: item.title.trim(), page: pageNum, level });
			if (item.items?.length) { for (const child of item.items) await resolveItem(child, level + 1); }
		};
		for (const item of outline) await resolveItem(item, 1);
		chapters.sort((a, b) => a.page - b.page);
		return chapters;
	} catch (e) { console.warn('Could not extract chapters:', e); return []; }
}

// ─── ReaderPage ───────────────────────────────────────────────────────────────
export default function ReaderPage() {
	useEffect(() => { injectReaderStyles(); }, []);

	const isMobile = useIsMobile();
	const isOnline = useOnline();
	useWakeLock();
	const { session, navigate, setSession, user } = useApp();
	const { userId, name, color, roomId, partner } = session || {};

	const [pdfDoc, setPdfDoc] = useState(null);
	const [totalPages, setTotalPages] = useState(0);
	const [pdfLoading, setPdfLoading] = useState(true);
	const [pdfError, setPdfError] = useState('');
	const [downloadPct, setDownloadPct] = useState(0);
	const [showEndDialog, setShowEndDialog] = useState(false);
	const [ending, setEnding] = useState(false);
	const [chapters, setChapters] = useState([]);
	const [tocOpen, setTocOpen] = useState(false);
	const [musicOpen, setMusicOpen] = useState(false);
	const [jumpOpen, setJumpOpen] = useState(false);
	const [theme, setTheme] = useState(0);
	const [turnDir, setTurnDir] = useState(null);
	const [floatingReactions, setFloatingReactions] = useState([]);

	useEffect(() => {
		if (!roomId) return;
		let alive = true;
		setPdfLoading(true); setPdfError(''); setDownloadPct(0);
		(async () => {
			try {
				let totalChunks = session?.book?.totalChunks;
				let title = session?.book?.title;
				if (!totalChunks) {
					const room = await getRoom(roomId);
					if (!room?.totalChunks) { if (alive) setPdfError('No PDF found for this room.'); return; }
					totalChunks = room.totalChunks; title = room.bookTitle;
					if (alive) setSession((s) => ({ ...s, hostId: s.hostId || room.hostId, book: { ...s?.book, totalChunks, title } }));
				}
				const bytes = await downloadPdfChunked(roomId, totalChunks, (pct) => { if (alive) setDownloadPct(pct); });
				const pdfDocument = await pdfjs.getDocument({ data: bytes }).promise;
				if (alive) { setPdfDoc(pdfDocument); setTotalPages(pdfDocument.numPages); const chs = await extractChapters(pdfDocument); if (alive) setChapters(chs); }
			} catch (e) { console.error(e); if (alive) setPdfError(`Failed to load PDF: ${e.message}`); }
			finally { if (alive) setPdfLoading(false); }
		})();
		return () => { alive = false; };
	}, [roomId]);

	const { myPage, partnerPage, messages, savePage, sendMessage: firebaseSend, loaded, livePartner, roomEnded, partnerTyping, notifyTyping, stopTyping, toggleReaction } = useRoom({
		roomId, myUserId: userId, partnerUserId: partner?.userId && partner.userId !== 'pending' ? partner.userId : null, myName: name, myColor: color,
	});

	const _hostId = session?.hostId;
	const _amHost = userId && _hostId && userId === _hostId;

	const [currentPage, setCurrentPage] = useState(1);
	const [chatOpen, setChatOpen] = useState(false);
	const [unreadCount, setUnreadCount] = useState(0);
	const [toast, setToast] = useState(null);
	const [syncFlash, setSyncFlash] = useState(false);
	const [swipeHint, setSwipeHint] = useState(null);
	const prevMsgCount = useRef(0);
	const scrollRef = useRef();
	const restoredRef = useRef(false);
	const lastTapRef = useRef(0);
	const tapRef = useRef(null); // the current touch, to tell taps from drags/pinches
	const stageRef = useRef(null);
	const { zoom, zoomRef, transformRef, resetZoom } = usePinchZoom({ enabled: isMobile, ready: !!pdfDoc, scrollRef, stageRef });

	useEffect(() => {
		if (loaded && !restoredRef.current) { restoredRef.current = true; const p = Math.max(1, Math.min(myPage + 1, totalPages || 9999)); setCurrentPage(p); }
	}, [loaded, totalPages]);

	useEffect(() => {
		if (messages.length > prevMsgCount.current) {
			const newest = messages[messages.length - 1];
			if (newest && newest.userId !== userId && !chatOpen) { setUnreadCount((c) => c + 1); setToast(newest); }
		}
		prevMsgCount.current = messages.length;
	}, [messages, chatOpen, userId]);

	useEffect(() => { if (chatOpen) { setUnreadCount(0); setToast(null); } }, [chatOpen]);
	useEffect(() => { scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' }); }, [currentPage]);

	const openChat  = useCallback(() => { setChatOpen((v) => { if (!v) { setTocOpen(false); setMusicOpen(false); } return !v; }); }, []);
	const openToc   = useCallback(() => { setTocOpen((v)  => { if (!v) { setChatOpen(false); setMusicOpen(false); } return !v; }); }, []);
	const openMusic = useCallback(() => { setMusicOpen((v) => { if (!v) { setChatOpen(false); setTocOpen(false); } return !v; }); }, []);

	const cycleTheme = useCallback(() => setTheme(t => (t + 1) % 3), []);

	const goToPage = useCallback((p, dir = null) => {
		if (totalPages === 0) return;
		const next = Math.max(1, Math.min(totalPages, p));
		setTurnDir(dir);
		setCurrentPage(next);
		savePage(next - 1);
		haptic(6);
		setTimeout(() => setTurnDir(null), 300);
	}, [totalPages, savePage]);

	// ── End Room (host only) ──
	// Confirmation comes from <EndRoomDialog>. On success, navigate('home') clears
	// the session and page like the other screens do.
	const [endError, setEndError] = useState('');
	const handleEndRoom = async () => {
		setShowEndDialog(false);
		if (!_amHost || ending || !roomId) return;
		setEnding(true);
		setEndError('');
		try {
			await deleteRoom(roomId);
			navigate('home');
		} catch (e) {
			console.error('End room failed:', e);
			setEndError("Couldn't end the room. Check your connection and try again.");
			setEnding(false);
		}
	};

	// Partner (or a stale session): the room doc is gone, so leave after a moment.
	const showRoomEnded = roomEnded && !ending;
	const goHome = useEffectEvent(() => navigate('home'));
	useEffect(() => {
		if (!showRoomEnded) return;
		const t = setTimeout(goHome, 3500);
		return () => clearTimeout(t);
	}, [showRoomEnded]);

	const syncToPartner = () => { goToPage(partnerPage + 1); setSyncFlash(true); setTimeout(() => setSyncFlash(false), 2000); };

	// Swipes turn pages only at 1x; when zoomed, a drag pans the page instead.
	const handleSwipeLeft = useCallback(() => {
		if (!isMobile || totalPages === 0 || zoomRef.current > 1) return;
		goToPage(currentPage + 1, 'left');
		setSwipeHint('left');
		setTimeout(() => setSwipeHint(null), 500);
	}, [isMobile, totalPages, currentPage, goToPage, zoomRef]);

	const handleSwipeRight = useCallback(() => {
		if (!isMobile || totalPages === 0 || zoomRef.current > 1) return;
		goToPage(currentPage - 1, 'right');
		setSwipeHint('right');
		setTimeout(() => setSwipeHint(null), 500);
	}, [isMobile, totalPages, currentPage, goToPage, zoomRef]);

	const swipeHandlers = useSwipe(handleSwipeLeft, handleSwipeRight);

	const handleDoubleTap = useCallback((e) => {
		if (!isMobile) return;
		const now = Date.now();
		if (now - lastTapRef.current < 350) {
			// Double-tap while zoomed: back to 1x.
			if (zoomRef.current > 1) { resetZoom(); lastTapRef.current = 0; return; }
			const t = e.changedTouches?.[0] || e;
			const emoji = ['❤️','🔥','😂','🤯'][Math.floor(Math.random() * 4)];
			const id = Date.now();
			setFloatingReactions(r => [...r, { id, emoji, x: t.clientX - 20, y: t.clientY - 40 }]);
			haptic(10);
			setTimeout(() => setFloatingReactions(r => r.filter(x => x.id !== id)), 1300);
		}
		lastTapRef.current = now;
	}, [isMobile, zoomRef, resetZoom]);

	const handleTouchStart = useCallback((e) => {
		swipeHandlers.onTouchStart(e);
		const t = e.touches[0];
		if (e.touches.length === 1) tapRef.current = { x: t.clientX, y: t.clientY, multi: false };
		else if (tapRef.current) tapRef.current.multi = true;
	}, [swipeHandlers]);

	const handleTouchEnd = useCallback((e) => {
		swipeHandlers.onTouchEnd(e);
		// Only a real tap (one finger, barely moved) counts towards a double-tap,
		// so lifting two fingers after a pinch is not mistaken for one.
		const tap = tapRef.current;
		const t = e.changedTouches[0];
		if (e.touches.length === 0 && tap && !tap.multi && Math.hypot(t.clientX - tap.x, t.clientY - tap.y) < 12) {
			handleDoubleTap(e);
		}
		if (e.touches.length === 0) tapRef.current = null;
	}, [swipeHandlers, handleDoubleTap]);

	const handleSend = useCallback((text, replyTo, clientId) => firebaseSend(text, currentPage - 1, replyTo ?? null, clientId), [firebaseSend, currentPage]);

	const themeClass = theme === 1 ? 'theme-sepia' : theme === 2 ? 'theme-dark' : '';

	const progress = totalPages > 1 ? ((currentPage - 1) / (totalPages - 1)) * 100 : 100;
	const pagesDiff = Math.abs(partnerPage + 1 - currentPage);
	const partnerObj = { ...(partner || {}), ...(livePartner || {}), page: partnerPage };
	const me = { name, color };
	const bookTitle = session?.book?.title || 'Reading…';

	if (!session) {
		return (
			<div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--paper)', gap: '1rem', flexDirection: 'column' }}>
				<p style={{ color: 'var(--ink-faint)', fontStyle: 'italic' }}>No session found.</p>
				<button onClick={() => navigate('home')} style={{ color: 'var(--amber)', fontWeight: 600, border: '1.5px solid var(--amber)', borderRadius: 100, padding: '0.5rem 1.25rem', background: 'none', cursor: 'pointer' }}>← Go Home</button>
			</div>
		);
	}

	if (showRoomEnded) {
		return (
			<div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--paper)', gap: '1rem', flexDirection: 'column', padding: '2rem', textAlign: 'center' }}>
				<div style={{ fontSize: '2rem' }}>📕</div>
				<p style={{ fontFamily: "'Lora', serif", fontSize: '1.2rem', fontWeight: 700, color: 'var(--ink)' }}>
					{_amHost ? 'This room has ended' : 'The host ended this room'}
				</p>
				<p style={{ color: 'var(--ink-faint)', fontStyle: 'italic', fontSize: '0.88rem' }}>Taking you back home…</p>
				<button onClick={() => navigate('home')} style={{ color: 'var(--amber)', fontWeight: 600, border: '1.5px solid var(--amber)', borderRadius: 100, padding: '0.5rem 1.25rem', background: 'none', cursor: 'pointer' }}>← Go Home now</button>
			</div>
		);
	}

	return (
		<div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--paper)', overflow: 'hidden' }}>
			{showEndDialog && <EndRoomDialog onConfirm={handleEndRoom} onCancel={() => setShowEndDialog(false)} />}
			{jumpOpen && <JumpModal currentPage={currentPage} totalPages={totalPages} onJump={p => goToPage(p)} onClose={() => setJumpOpen(false)} />}
			<FloatingReactions items={floatingReactions} />
			{endError && (
				<div role="alert" style={{ background: '#fdf0ee', borderBottom: '1px solid #e8a090', color: '#c0392b', padding: '6px 1rem', fontSize: '0.78rem', fontWeight: 600, flexShrink: 0, zIndex: 30, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
					<span style={{ flex: 1 }}>⚠️ {endError}</span>
					<button onClick={() => setEndError('')} aria-label="Dismiss" style={{ color: '#c0392b', fontWeight: 700, cursor: 'pointer' }}>✕</button>
				</div>
			)}
			{!isOnline && <div className="offline-banner" style={{ background: '#e05c4a', color: '#fff', padding: '6px 1rem', textAlign: 'center', fontSize: '0.75rem', fontWeight: 600, flexShrink: 0, zIndex: 30 }}>📡 No internet — sync paused</div>}

			{/* Top bar */}
			<header style={{ height: 48, flexShrink: 0, zIndex: 20, background: 'rgba(247,242,234,0.97)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', borderBottom: '1px solid var(--paper-deep)', display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0 0.9rem' }}>
				{_amHost ? (
					<button onClick={() => setShowEndDialog(true)} disabled={ending}
						style={{ color: ending ? 'var(--ink-faint)' : '#c0392b', fontSize: '0.75rem', fontWeight: 600, background: 'none', border: '1.5px solid currentColor', borderRadius: 100, padding: '3px 8px', cursor: 'pointer', opacity: ending ? 0.5 : 1, whiteSpace: 'nowrap', flexShrink: 0 }}>
						{ending ? 'Ending…' : 'End Room'}
					</button>
				) : (
					<button onClick={() => navigate('home')}
						style={{ color: 'var(--ink-faint)', fontSize: '0.75rem', fontWeight: 500, background: 'none', border: 'none', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}
						onMouseOver={(e) => (e.currentTarget.style.color = 'var(--amber)')}
						onMouseOut={(e) => (e.currentTarget.style.color = 'var(--ink-faint)')}>
						← Leave
					</button>
				)}

				<span style={{ color: 'var(--paper-deep)', flexShrink: 0 }}>·</span>
				<span style={{ fontFamily: "'Lora', serif", fontSize: '0.95rem', fontWeight: 700, color: 'var(--ink)', flexShrink: 0 }}>
					Page<em style={{ fontStyle: 'italic', color: 'var(--amber)' }}>Turn</em>
				</span>

				{!isMobile && (
					<>
						<span style={{ color: 'var(--paper-deep)' }}>·</span>
						<span style={{ fontFamily: "'Crimson Pro', serif", fontStyle: 'italic', color: 'var(--ink-soft)', fontSize: '0.88rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 180 }}>
							{bookTitle}
						</span>
					</>
				)}

				<div style={{ flex: 1 }} />

				<div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', background: 'var(--paper-mid)', border: '1px solid var(--paper-deep)', borderRadius: 100, padding: '3px 8px', flexShrink: 0 }}>
					<span style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--sage)', display: 'inline-block', animation: 'pulse 2s ease-in-out infinite' }} />
					<span style={{ color: 'var(--ink-faint)', fontSize: '0.65rem', fontWeight: 600, letterSpacing: '0.05em' }}>#{roomId}</span>
				</div>

				{totalPages > 0 && !isMobile && (
					<div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
						<div style={{ width: 60, height: 3, background: 'var(--paper-deep)', borderRadius: 3 }}>
							<div style={{ width: `${progress}%`, height: '100%', borderRadius: 3, background: 'linear-gradient(90deg, var(--amber), var(--amber-glow))', transition: 'width 0.4s ease' }} />
						</div>
						<span style={{ color: 'var(--ink-faint)', fontSize: '0.68rem', fontWeight: 600 }}>
							{currentPage}<span style={{ color: 'var(--paper-deep)' }}>/</span>{totalPages}
						</span>
					</div>
				)}
			</header>

			{/* Body */}
			<div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
				{tocOpen && (
					<TocSidebar
						chapters={chapters}
						currentPage={currentPage}
						totalPages={totalPages}
						onNavigate={(p) => goToPage(p)}
						onClose={() => setTocOpen(false)}
						isMobile={isMobile}
					/>
				)}

				<div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative', minWidth: 0 }}>
					<div
						style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}
						{...(isMobile ? {
							onTouchStart: handleTouchStart,
							onTouchMove: swipeHandlers.onTouchMove,
							onTouchEnd: handleTouchEnd,
						} : {})}>

						{isMobile && swipeHint && (
							<div style={{ position: 'absolute', inset: 0, zIndex: 8, display: 'flex', alignItems: 'center', justifyContent: swipeHint === 'left' ? 'flex-end' : 'flex-start', padding: '0 1.5rem', pointerEvents: 'none' }}>
								<div
									className={swipeHint === 'left' ? 'swipe-hint-left' : 'swipe-hint-right'}
									style={{ width: 44, height: 44, borderRadius: '50%', background: 'rgba(26,18,8,0.65)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: '1.4rem' }}>
									{swipeHint === 'left' ? '›' : '‹'}
								</div>
							</div>
						)}

						<div ref={scrollRef} className="reader-scroll" style={{ flex: 1, overflow: 'auto', ...(isMobile ? { touchAction: 'pan-x pan-y' } : {}) }}>
							{pdfLoading ? (
								<div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '1rem', minHeight: 300, padding: '2rem' }}>
									<div style={{ width: 32, height: 32, border: '3px solid var(--paper-deep)', borderTopColor: 'var(--amber)', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
									<p style={{ color: 'var(--ink-faint)', fontSize: '0.85rem', fontStyle: 'italic' }}>
										{downloadPct > 0 && downloadPct < 100 ? 'Downloading book…' : downloadPct === 100 ? 'Rendering PDF…' : 'Loading…'}
									</p>
									{downloadPct > 0 && (
										<div style={{ width: 200 }}>
											<div style={{ height: 4, background: 'var(--paper-deep)', borderRadius: 4 }}>
												<div style={{ height: '100%', width: `${downloadPct}%`, background: 'linear-gradient(90deg, var(--amber), var(--amber-glow))', borderRadius: 4, transition: 'width 0.2s ease' }} />
											</div>
											<p style={{ color: 'var(--amber)', fontSize: '0.75rem', fontWeight: 700, textAlign: 'center', marginTop: '0.3rem' }}>{downloadPct}%</p>
										</div>
									)}
								</div>
							) : pdfError ? (
								<div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: '1rem', padding: '2rem', minHeight: 300 }}>
									<p style={{ color: '#c0392b', fontSize: '0.95rem', textAlign: 'center' }}>⚠️ {pdfError}</p>
									<button onClick={() => navigate('home')} style={{ color: 'var(--amber)', fontWeight: 600, border: '1.5px solid var(--amber)', borderRadius: 100, padding: '0.5rem 1.25rem', background: 'none', cursor: 'pointer' }}>← Go Home</button>
								</div>
							) : pdfDoc ? (
								<PdfPage pdfDoc={pdfDoc} pageNum={currentPage} zoom={zoom} themeClass={themeClass} scrollRef={scrollRef} stageRef={stageRef} transformRef={transformRef} />
							) : null}
						</div>
					</div>

					{/* Partner nudge */}
					{loaded && pagesDiff > 0 && (
						<div className="toast-pop" style={{ position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: '0.4rem', background: '#fff', border: '1px solid var(--paper-deep)', borderRadius: 100, padding: '4px 12px', fontSize: '0.72rem', color: 'var(--ink-soft)', boxShadow: 'var(--shadow-sm)', whiteSpace: 'nowrap', zIndex: 10, maxWidth: 'calc(100vw - 2rem)' }}>
							<div style={{ width: 7, height: 7, borderRadius: '50%', background: partner?.color, flexShrink: 0 }} />
							<span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{partner?.name} on p.{partnerPage + 1}</span>
							<button onClick={syncToPartner} style={{ color: 'var(--amber)', fontWeight: 700, fontSize: '0.7rem', background: 'none', border: 'none', cursor: 'pointer', borderBottom: '1px dotted var(--amber)', padding: '0 1px', lineHeight: 1, flexShrink: 0 }}>
								{syncFlash ? '✓' : '→'}
							</button>
						</div>
					)}

					{totalPages > 0 && (
						<div className="desktop-page-nav">
							<button className="page-btn" onClick={() => goToPage(currentPage - 1)} disabled={currentPage <= 1}
								style={{ width: 42, height: 42, borderRadius: '50%', border: `1.5px solid ${currentPage <= 1 ? 'var(--paper-deep)' : 'var(--ink)'}`, background: currentPage <= 1 ? 'transparent' : 'var(--ink)', color: currentPage <= 1 ? 'var(--paper-deep)' : '#fff', fontSize: '1.25rem', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: currentPage <= 1 ? 'not-allowed' : 'pointer' }}>
								‹
							</button>
							<div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
								<input type="number" min={1} max={totalPages} value={currentPage}
									onChange={(e) => { const v = parseInt(e.target.value); if (!isNaN(v)) goToPage(v); }}
									style={{ width: 54, textAlign: 'center', padding: '0.3rem 0.2rem', border: '1.5px solid var(--paper-deep)', borderRadius: 8, fontSize: '0.9rem', fontWeight: 700, color: 'var(--ink)', background: 'var(--paper)', outline: 'none', fontFamily: "'Lora', serif" }}
									onFocus={(e) => (e.target.style.borderColor = 'var(--amber)')}
									onBlur={(e) => (e.target.style.borderColor = 'var(--paper-deep)')} />
								<span style={{ color: 'var(--ink-faint)', fontSize: '0.8rem' }}>/ {totalPages}</span>
							</div>
							<button className="page-btn" onClick={() => goToPage(currentPage + 1)} disabled={currentPage >= totalPages}
								style={{ width: 42, height: 42, borderRadius: '50%', border: `1.5px solid ${currentPage >= totalPages ? 'var(--paper-deep)' : 'var(--ink)'}`, background: currentPage >= totalPages ? 'transparent' : 'var(--ink)', color: currentPage >= totalPages ? 'var(--paper-deep)' : '#fff', fontSize: '1.25rem', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: currentPage >= totalPages ? 'not-allowed' : 'pointer' }}>
								›
							</button>
						</div>
					)}
				</div>

				{chatOpen && (
					<ChatSidebar
						messages={messages}
						partner={partnerObj}
						myUserId={userId}
						myName={name}
						myColor={color}
						currentPage={currentPage - 1}
						onSend={handleSend}
						onClose={() => setChatOpen(false)}
						isMobile={isMobile}
						bookTitle={bookTitle}
						partnerTyping={partnerTyping}
						onTyping={notifyTyping}
						onTypingStop={stopTyping}
						onReact={toggleReaction}
					/>
				)}

				{musicOpen && (
					<MusicSidebar
						roomId={roomId}
						onClose={() => setMusicOpen(false)}
						isMobile={isMobile}
					/>
				)}
			</div>

			{/* Desktop floating bar */}
			<FloatingBar
				me={me} partner={partnerObj} partnerPage={partnerPage} currentPage={currentPage - 1}
				unreadCount={unreadCount} onOpenChat={openChat} onOpenToc={openToc} onOpenMusic={openMusic}
				tocOpen={tocOpen} chatOpen={chatOpen} musicOpen={musicOpen}
				toast={toast} onDismissToast={() => setToast(null)}
				hasChapters={chapters.length > 0} spotifyConnected={musicOpen} nowPlaying={musicOpen}
				theme={theme} onCycleTheme={cycleTheme}
			/>

			{/* Progress strip — mobile only */}
			{isMobile && totalPages > 0 && (
				<div style={{ height: 2, background: 'var(--paper-deep)', flexShrink: 0 }}>
					<div style={{ height: '100%', width: `${progress}%`, background: 'linear-gradient(90deg, var(--amber), var(--amber-glow))', transition: 'width 0.4s ease' }} />
				</div>
			)}

			{/* Mobile bottom nav bar */}
			<MobileNavBar
				theme={theme} onCycleTheme={cycleTheme}
				me={me} partner={partnerObj} partnerPage={partnerPage} currentPage={currentPage - 1}
				unreadCount={unreadCount} onOpenChat={openChat} onOpenToc={openToc} onOpenMusic={openMusic}
				tocOpen={tocOpen} chatOpen={chatOpen} musicOpen={musicOpen}
				toast={toast} onDismissToast={() => setToast(null)}
				hasChapters={chapters.length > 0} spotifyConnected={musicOpen} nowPlaying={musicOpen}
				onPrev={() => goToPage(currentPage - 1)} onNext={() => goToPage(currentPage + 1)}
				totalPages={totalPages}
			/>
		</div>
	);
}