// Two-tier geocode cache (memory LRU + IndexedDB) with in-flight de-duplication.
// Entries are per provider+query. An empty array is a valid "negative" entry.

export const CACHE_VERSION = 1; // bump when provider filters change; older records are ignored
const DB_NAME = 'groundwork-geocode';
const STORE = 'hits';
const DAY = 86_400_000;
export const POSITIVE_TTL = 30 * DAY; // places barely move
export const NEGATIVE_TTL = 1 * DAY;  // "not found" is retried tomorrow

const abortError = () => new DOMException('Aborted', 'AbortError');

// Cache key: case/diacritic/punctuation-insensitive. Marks are only folded for
// the Latin combining block so Devanagari, Arabic etc. keep their meaning.
export const normalizeQuery = (value, max = 100) => String(value ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]+/g, '').normalize('NFC')
  .toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim().slice(0, max);

function idbBackend() {
  let dbPromise;
  const open = () => dbPromise ??= new Promise(resolve => {
    if (typeof indexedDB === 'undefined') { resolve(null); return; }
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, { keyPath: 'k' });
        store.createIndex('t', 't');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  const run = async (mode, work) => {
    const db = await open();
    if (!db) return undefined;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(STORE, mode);
        const result = work(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(result?.result);
        tx.onerror = tx.onabort = () => resolve(undefined);
      } catch { resolve(undefined); }
    });
  };
  return {
    get: key => run('readonly', store => store.get(key)),
    put: record => run('readwrite', store => store.put(record)),
    async prune(max) {
      const count = await run('readonly', store => store.count());
      if (!(count > max)) return;
      let excess = count - max;
      await run('readwrite', store => {
        store.index('t').openCursor().onsuccess = event => {
          const cursor = event.target.result;
          if (!cursor || excess-- <= 0) return;
          cursor.delete();
          cursor.continue();
        };
      });
    },
  };
}

export function createGeocodeCache({ now = Date.now, memoryMax = 400, persistMax = 2000, backend = idbBackend() } = {}) {
  const memory = new Map();
  const inflight = new Map();
  let writes = 0;

  const fresh = record => record && record.v === CACHE_VERSION && record.exp > now() && Array.isArray(record.hits);
  const remember = record => {
    memory.delete(record.k);
    memory.set(record.k, record);
    if (memory.size > memoryMax) memory.delete(memory.keys().next().value);
  };

  // Synchronous, memory only. undefined = unknown.
  function peek(key) {
    const record = memory.get(key);
    if (!fresh(record)) return undefined;
    remember(record);
    return record.hits;
  }

  async function get(key) {
    const hot = peek(key);
    if (hot) return hot;
    const stored = await backend?.get(key);
    if (!fresh(stored)) return undefined;
    remember(stored);
    return stored.hits;
  }

  function set(key, hits) {
    const record = { k: key, v: CACHE_VERSION, t: now(), exp: now() + (hits.length ? POSITIVE_TTL : NEGATIVE_TTL), hits };
    remember(record);
    backend?.put(record);
    if (++writes % 50 === 1) backend?.prune?.(persistMax);
  }

  // One upstream request per key, however many callers. The upstream request is
  // aborted only when EVERY caller has gone away.
  function shared(key, task, signal) {
    let entry = inflight.get(key);
    if (!entry) {
      const controller = new AbortController();
      entry = { controller, refs: 0 };
      entry.promise = task(controller.signal).finally(() => { if (inflight.get(key) === entry) inflight.delete(key); });
      entry.promise.catch(() => {});
      inflight.set(key, entry);
    }
    const mine = entry;
    mine.refs++;
    return new Promise((resolve, reject) => {
      let done = false;
      const onAbort = () => {
        if (done) return;
        done = true;
        if (--mine.refs === 0) { inflight.delete(key); mine.controller.abort(); }
        reject(abortError());
      };
      if (signal?.aborted) { onAbort(); return; }
      signal?.addEventListener('abort', onAbort, { once: true });
      const settle = fn => value => {
        if (done) return;
        done = true;
        mine.refs--;
        signal?.removeEventListener('abort', onAbort);
        fn(value);
      };
      mine.promise.then(settle(resolve), settle(reject));
    });
  }

  return { peek, get, set, shared, size: () => memory.size };
}
