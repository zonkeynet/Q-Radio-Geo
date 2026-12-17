// An atomic IndexedDB transaction commits bytes, receipt and anti-rollback watermark together.
// Eviction removes payloads only: watermarks survive, so another tab cannot install an older snapshot.
export const CACHE_BUDGET = 64 * 1024 * 1024;
export const rollback = () => Object.assign(new Error('data_rollback'), { code: 'data_rollback' });
export function newer(statement, mark) {
    return !mark || statement.version > mark.version || statement.version === mark.version && statement.target.sha256 === mark.sha256;
}
const markOf = s => ({ version: s.version, sha256: s.target.sha256, length: s.target.length, at: Date.now() });
export class MemoryDataCache {
    records = new Map(); marks = new Map();
    async read(id) { return { record: this.records.get(id), minimum: this.marks.get(id) }; }
    async write(id, record, statement) {
        if (!newer(statement, this.marks.get(id))) throw rollback();
        this.marks.set(id, markOf(statement)); this.records.set(id, record);
        let total = [...this.records.values()].reduce((n, r) => n + r.bytes.length, 0);
        for (const [other, value] of this.records) if (total > CACHE_BUDGET && other !== id) { total -= value.bytes.length; this.records.delete(other); }
    }
}
export class IndexedDataCache {
    constructor(factory = globalThis.indexedDB) { this.factory = factory; }
    open() {
        return this.pending ??= new Promise((resolve, reject) => {
            if (!this.factory) { reject(Error('data_storage_unavailable')); return; }
            const request = this.factory.open('qglobe-datasets-v1', 1);
            request.onupgradeneeded = () => { request.result.createObjectStore('records'); request.result.createObjectStore('marks'); };
            request.onerror = () => reject(Error('data_storage_unavailable'));
            request.onblocked = () => reject(Error('data_storage_blocked'));
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => { db.close(); this.pending = null; };
                resolve(db);
            };
        });
    }
    async read(id) {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(['records', 'marks'], 'readonly');
            const record = tx.objectStore('records').get(id), mark = tx.objectStore('marks').get(id);
            tx.oncomplete = () => resolve({ record: record.result, minimum: mark.result });
            tx.onabort = tx.onerror = () => reject(Error('data_storage_unavailable'));
        });
    }
    async write(id, record, statement) {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(['records', 'marks'], 'readwrite'), marks = tx.objectStore('marks'), records = tx.objectStore('records');
            let conflict = false;
            const all = marks.getAll(), ids = marks.getAllKeys();
            all.onsuccess = () => { ids.onsuccess = commit; if (ids.readyState === 'done') commit(); };
            let committed = false;
            function commit() {
                if (committed) return; committed = true;
                const entries = ids.result.map((key, i) => [key, all.result[i]]), current = entries.find(([key]) => key === id)?.[1];
                if (!newer(statement, current)) { conflict = true; tx.abort(); return; }
                marks.put(markOf(statement), id); records.put(record, id);
                let total = statement.target.length + entries.filter(([key]) => key !== id).reduce((n, [, m]) => n + (m.length || 0), 0);
                for (const [key, mark] of entries.filter(([key]) => key !== id).sort((a, b) => a[1].at - b[1].at)) {
                    if (total <= CACHE_BUDGET) break;
                    total -= mark.length || 0; records.delete(key); marks.put({ ...mark, length: 0 }, key);
                }
            }
            tx.oncomplete = () => resolve();
            tx.onabort = tx.onerror = () => reject(conflict ? rollback() : Error('data_storage_unavailable'));
        });
    }
}
