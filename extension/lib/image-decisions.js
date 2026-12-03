// מטמון דיסק של הכרעות בלבד, ללא כתובות או בייטים של תמונות.
const STORE = 'decisions';
const MAX_ENTRIES = 10000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
let database;
let writes = 0;

function openDatabase() {
  if (!database) database = new Promise((resolve) => {
    let request;
    try { request = indexedDB.open('shomer-image-decisions', 1); }
    catch (_) { resolve(null); return; }
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: 'key' });
      store.createIndex('writtenAt', 'writtenAt');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); database = undefined; };
      resolve(db);
    };
    request.onerror = request.onblocked = () => resolve(null);
  });
  return database;
}

export async function readImageDecision(key) {
  const db = await openDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE).objectStore(STORE).get(key);
      request.onsuccess = () => {
        const entry = request.result;
        resolve(entry && Date.now() - entry.writtenAt < MAX_AGE_MS ? entry.verdict : null);
      };
      request.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
}

function prune(store, now) {
  const count = store.count();
  count.onsuccess = () => {
    let excess = Math.max(0, count.result - MAX_ENTRIES);
    const scan = store.index('writtenAt').openCursor();
    scan.onsuccess = () => {
      const cursor = scan.result;
      if (!cursor || (excess === 0 && cursor.key > now - MAX_AGE_MS)) return;
      cursor.delete();
      excess = Math.max(0, excess - 1);
      cursor.continue();
    };
  };
}

export async function writeImageDecision(key, verdict) {
  const db = await openDatabase();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.oncomplete = tx.onabort = tx.onerror = () => resolve();
      const store = tx.objectStore(STORE);
      const now = Date.now();
      store.put({ key, writtenAt: now, verdict });
      if (writes++ % 64 === 0) prune(store, now);
    } catch (_) { resolve(); }
  });
}
