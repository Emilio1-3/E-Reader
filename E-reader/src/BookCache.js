// src/BookCache.js
// Keeps downloaded or uploaded books on this device (plain IndexedDB), so a
// room opens without downloading the book again. At most MAX_BOOKS are kept;
// the one opened longest ago goes first. Every function swallows its own
// errors: without IndexedDB (private mode, blocked storage, full disk) the app
// simply downloads the book as before.

const DB_NAME   = "pageturn";
const DB_VERSION = 1;
const STORE     = "books";
const MAX_BOOKS = 5;

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") { reject(new Error("IndexedDB unavailable")); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        // { roomId, blob, createdAtMs, totalChunks, openedAt }
        req.result.createObjectStore(STORE, { keyPath: "roomId" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
      req.onblocked = () => reject(new Error("IndexedDB blocked"));
    }).catch((e) => { dbPromise = null; throw e; });
  }
  return dbPromise;
}

/** Run fn(store) in one transaction; resolves with fn's request result when the transaction completes. */
async function withStore(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    let result;
    const req = fn(tx.objectStore(STORE));
    if (req) req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror    = () => reject(tx.error);
    tx.onabort    = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
}

/**
 * The stored book for this room as a Uint8Array, or null. Only a copy whose
 * createdAt and totalChunks match the room is used (a stale one is removed).
 */
export async function getCachedBook(roomId, { createdAtMs, totalChunks }) {
  try {
    const rec = await withStore("readonly", (s) => s.get(roomId));
    if (!rec) return null;
    if (rec.createdAtMs !== createdAtMs || rec.totalChunks !== totalChunks || !rec.blob) {
      await removeCachedBook(roomId);
      return null;
    }
    const bytes = new Uint8Array(await rec.blob.arrayBuffer());
    await withStore("readwrite", (s) => s.put({ ...rec, openedAt: Date.now() }));
    return bytes;
  } catch (e) {
    console.warn("Book cache read:", e);
    return null;
  }
}

/**
 * Store a book (a Blob or File). Make the Blob before handing the bytes to
 * pdf.js, which takes over (detaches) the buffer it is given.
 */
export async function saveCachedBook(roomId, blob, { createdAtMs, totalChunks }) {
  try {
    await withStore("readwrite", (s) => s.put({ roomId, blob, createdAtMs, totalChunks, openedAt: Date.now() }));
    // Keep the MAX_BOOKS most recently opened.
    const all = await withStore("readonly", (s) => s.getAll());
    const extra = (all || [])
      .sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0))
      .slice(MAX_BOOKS);
    if (extra.length) await withStore("readwrite", (s) => { extra.forEach((r) => s.delete(r.roomId)); });
  } catch (e) {
    console.warn("Book cache write:", e); // full or unavailable: the next open downloads again
  }
}

export async function removeCachedBook(roomId) {
  try {
    await withStore("readwrite", (s) => s.delete(roomId));
  } catch (e) {
    console.warn("Book cache remove:", e);
  }
}

/** Remove stored books for rooms that are no longer mine (ended, left or gone). */
export async function pruneCachedBooks(keepRoomIds) {
  try {
    const keys = await withStore("readonly", (s) => s.getAllKeys());
    const gone = (keys || []).filter((id) => !keepRoomIds.has(id));
    if (gone.length) await withStore("readwrite", (s) => { gone.forEach((id) => s.delete(id)); });
  } catch (e) {
    console.warn("Book cache prune:", e);
  }
}
