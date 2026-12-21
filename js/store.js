// Pages are kept in IndexedDB so a scan survives closing the app.
const DB_NAME = 'pocket-scanner';
const STORE = 'pages';
let dbPromise;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx(mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const s = t.objectStore(STORE);
    const result = fn(s);
    t.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Storage is full'));
  }));
}

export const store = {
  all: () => tx('readonly', (s) => s.getAll()).then((pages) => pages.sort((a, b) => a.order - b.order)),
  put: (page) => tx('readwrite', (s) => s.put(page)),
  putMany: (pages) => tx('readwrite', (s) => pages.forEach((p) => s.put(p))),
  remove: (id) => tx('readwrite', (s) => s.delete(id)),
  clear: () => tx('readwrite', (s) => s.clear()),
};
