// Data-Access Repository Interface & Dexie Implementation (Week 6 -> Week 9 Migration Ready)
import { config, CITE_BUCKETS } from './config.js';
import { db } from './db.js';

export const BACKUP_SCHEMA_VERSION = 1;

export class StorageQuotaError extends Error {
    constructor(message = 'Device storage quota exceeded. Export a backup, clear cache, or remove saved queries to free space.', cause = null) {
        super(message);
        this.name = 'StorageQuotaError';
        this.code = 'QUOTA_EXCEEDED';
        this.cause = cause;
    }
}

export function isQuotaError(err) {
    if (!err) return false;
    return err.name === 'QuotaExceededError'
        || err.code === 22
        || err.code === 1014
        || /quota/i.test(err.message || '')
        || /quota/i.test(err.inner?.message || '');
}

async function withQuotaGuard(fn, fallbackContext = 'database operation') {
    try {
        return await fn();
    } catch (err) {
        if (isQuotaError(err)) {
            const qErr = new StorageQuotaError(
                `Storage full during ${fallbackContext}. Please clear cache or delete unused queries on the Saved tab.`,
                err
            );
            if (typeof window !== 'undefined' && typeof window.onStorageQuotaExceeded === 'function') {
                window.onStorageQuotaExceeded(qErr.message);
            }
            throw qErr;
        }
        throw err;
    }
}

export function createDexieRepository(dbInstance = db) {
    const repo = {
        backend: 'dexie',
        db: dbInstance,

        queries: {
            async list({ search = '', sortBy = 'createdAt' } = {}) {
                let all = await dbInstance.queries.orderBy('createdAt').reverse().toArray();
                if (search && search.trim()) {
                    const needle = search.trim().toLowerCase();
                    all = all.filter(q => (q.term || '').toLowerCase().includes(needle));
                }
                if (sortBy === 'term') {
                    all.sort((a, b) => (a.term || '').localeCompare(b.term || ''));
                }
                return all;
            },

            async get(id) {
                return await dbInstance.queries.get(id);
            },

            async getByTerm(term) {
                return await dbInstance.queries.where('term').equals(term).first();
            },

            async count() {
                return await dbInstance.queries.count();
            },

            async saveSearchResult(queryTerm, totalCount, articles) {
                return await withQuotaGuard(async () => {
                    let newQueryId;
                    await dbInstance.transaction('rw', dbInstance.queries, dbInstance.articles, dbInstance.graphLayouts, async () => {
                        const existing = await dbInstance.queries.where('term').equals(queryTerm).toArray();
                        for (const oldQ of existing) {
                            await dbInstance.articles.where('queryId').equals(oldQ.id).delete();
                            await dbInstance.graphLayouts.where('queryId').equals(oldQ.id).delete();
                            await dbInstance.queries.delete(oldQ.id);
                        }
                        const now = Date.now();
                        newQueryId = await dbInstance.queries.add({
                            term: queryTerm,
                            createdAt: now,
                            updatedAt: now,
                            totalCount,
                            retrieved: articles.length
                        });
                        if (articles.length > 0) {
                            await dbInstance.articles.bulkAdd(articles.map(a => ({ ...a, queryId: newQueryId })));
                        }
                    });
                    return newQueryId;
                }, 'saving search results');
            },

            async deleteWithArticles(queryId) {
                let deletedSnapshot = null;
                await dbInstance.transaction('rw', dbInstance.queries, dbInstance.articles, dbInstance.graphLayouts, async () => {
                    const query = await dbInstance.queries.get(queryId);
                    if (!query) return;
                    const articles = await dbInstance.articles.where('queryId').equals(queryId).toArray();
                    deletedSnapshot = { query, articles };
                    await dbInstance.articles.where('queryId').equals(queryId).delete();
                    await dbInstance.graphLayouts.where('queryId').equals(queryId).delete();
                    await dbInstance.queries.delete(queryId);
                });
                return deletedSnapshot;
            },

            async restoreSnapshot(snapshot) {
                if (!snapshot || !snapshot.query) return null;
                return await withQuotaGuard(async () => {
                    let restoredId;
                    await dbInstance.transaction('rw', dbInstance.queries, dbInstance.articles, async () => {
                        const { id, ...qData } = snapshot.query;
                        // Avoid duplicate same-term collision before restoring
                        const existing = await dbInstance.queries.where('term').equals(qData.term).toArray();
                        for (const oldQ of existing) {
                            await dbInstance.articles.where('queryId').equals(oldQ.id).delete();
                            await dbInstance.queries.delete(oldQ.id);
                        }
                        restoredId = await dbInstance.queries.add(qData);
                        const arts = (snapshot.articles || []).map(a => {
                            const { id: _artId, ...artData } = a;
                            return { ...artData, queryId: restoredId };
                        });
                        if (arts.length > 0) {
                            await dbInstance.articles.bulkAdd(arts);
                        }
                    });
                    return restoredId;
                }, 'restoring deleted query');
            },

            async estimateQueryBytes(queryId) {
                const query = await dbInstance.queries.get(queryId);
                const articles = await dbInstance.articles.where('queryId').equals(queryId).toArray();
                const json = JSON.stringify({ query, articles });
                return new Blob([json]).size;
            },

            async clearAll() {
                await dbInstance.transaction('rw', dbInstance.queries, dbInstance.articles, dbInstance.graphLayouts, async () => {
                    await dbInstance.queries.clear();
                    await dbInstance.articles.clear();
                    await dbInstance.graphLayouts.clear();
                });
            }
        },

        articles: {
            async getByQueryId(queryId) {
                return await dbInstance.articles.where('queryId').equals(queryId).toArray();
            },

            async filterByQueryId(queryId, filter) {
                let rows;
                if (!filter || filter.field === 'all') {
                    rows = await dbInstance.articles.where('queryId').equals(queryId).toArray();
                } else if (filter.field === 'citations') {
                    const bucket = CITE_BUCKETS.find(b => b.id === filter.value);
                    rows = await dbInstance.articles.where('queryId').equals(queryId)
                        .and(a => bucket ? bucket.test(a.citations || 0) : true).toArray();
                } else if (filter.field === 'keywordsNorm') {
                    rows = await dbInstance.articles.where('keywordsNorm').equals(filter.value)
                        .and(a => a.queryId === queryId).toArray();
                } else {
                    rows = await dbInstance.articles.where('queryId').equals(queryId)
                        .and(a => a[filter.field] === filter.value).toArray();
                }
                return rows.sort((a, b) => (b.citations || 0) - (a.citations || 0));
            }
        },

        primerRuns: {
            async get(topicId) {
                return await dbInstance.primerRuns.get(topicId);
            },
            async put(runRecord) {
                return await withQuotaGuard(() => dbInstance.primerRuns.put(runRecord), 'caching primer run');
            },
            async list() {
                return await dbInstance.primerRuns.toArray();
            },
            async clear() {
                await dbInstance.primerRuns.clear();
            }
        },

        savedPrimerQueries: {
            async list() {
                const rows = await dbInstance.savedPrimerQueries.orderBy('createdAt').reverse().toArray();
                return rows;
            },
            async save({ topicId = 'custom', title = '', q }) {
                return await withQuotaGuard(async () => {
                    const cleanQ = String(q || '').trim();
                    const existing = await dbInstance.savedPrimerQueries.where('q').equals(cleanQ).first();
                    const record = {
                        topicId,
                        title: title || cleanQ.slice(0, 48),
                        q: cleanQ,
                        createdAt: Date.now()
                    };
                    if (existing) {
                        await dbInstance.savedPrimerQueries.update(existing.id, record);
                        return existing.id;
                    }
                    return await dbInstance.savedPrimerQueries.add(record);
                }, 'saving custom primer query');
            },
            async getByQueryString(qStr) {
                return await dbInstance.savedPrimerQueries.where('q').equals(qStr).first();
            },
            async delete(id) {
                await dbInstance.savedPrimerQueries.delete(id);
            },
            async clear() {
                await dbInstance.savedPrimerQueries.clear();
            }
        },

        graphLayouts: {
            async get(cacheKey) {
                if (!dbInstance.graphLayouts) return null;
                return await dbInstance.graphLayouts.get(cacheKey);
            },
            async put(layoutRecord) {
                if (!dbInstance.graphLayouts) return;
                return await withQuotaGuard(() => dbInstance.graphLayouts.put(layoutRecord), 'caching graph layout');
            },
            async delete(cacheKey) {
                if (!dbInstance.graphLayouts) return;
                await dbInstance.graphLayouts.delete(cacheKey);
            },
            async clear() {
                if (!dbInstance.graphLayouts) return;
                await dbInstance.graphLayouts.clear();
            }
        },

        notifications: {
            async list({ unreadOnly = false } = {}) {
                const items = await dbInstance.notifications.orderBy('createdAt').reverse().toArray();
                return unreadOnly ? items.filter(n => !n.read) : items;
            },
            async add({ type = 'info', title = '', message = '' }) {
                return await dbInstance.notifications.add({
                    type,
                    title,
                    message,
                    read: 0,
                    createdAt: Date.now()
                });
            },
            async markRead(id) {
                await dbInstance.notifications.update(id, { read: 1 });
            },
            async clear() {
                await dbInstance.notifications.clear();
            }
        },

        backup: {
            async exportAll() {
                const [queries, articles, primerRuns, savedPrimerQueries] = await Promise.all([
                    dbInstance.queries.toArray(),
                    dbInstance.articles.toArray(),
                    dbInstance.primerRuns.toArray(),
                    dbInstance.savedPrimerQueries.toArray()
                ]);
                return {
                    schemaVersion: BACKUP_SCHEMA_VERSION,
                    dbVersion: dbInstance.verno || 6,
                    appVersion: config.APP_VERSION || '0.4.0',
                    exportedAt: new Date().toISOString(),
                    queries,
                    articles,
                    primerRuns,
                    savedPrimerQueries
                };
            },

            validateBackupPayload(payload) {
                if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
                    throw new Error('Invalid backup format: root must be a JSON object.');
                }
                if (typeof payload.schemaVersion !== 'number' || payload.schemaVersion < 1 || payload.schemaVersion > BACKUP_SCHEMA_VERSION) {
                    throw new Error(`Unsupported or missing backup schemaVersion (${payload.schemaVersion}). Expected schemaVersion: ${BACKUP_SCHEMA_VERSION}.`);
                }
                if (!Array.isArray(payload.queries) || !Array.isArray(payload.articles) || !Array.isArray(payload.primerRuns)) {
                    throw new Error('Malformed backup: queries[], articles[], and primerRuns[] arrays are required.');
                }
                return true;
            },

            async importAll(payload, { mode = 'merge' } = {}) {
                this.validateBackupPayload(payload);

                return await withQuotaGuard(async () => {
                    const stats = {
                        mode,
                        importedQueries: 0,
                        skippedDuplicates: 0,
                        importedArticles: 0,
                        importedPrimerRuns: 0,
                        importedSavedPrimerQueries: 0
                    };

                    const tables = [
                        dbInstance.queries,
                        dbInstance.articles,
                        dbInstance.primerRuns,
                        dbInstance.savedPrimerQueries
                    ];

                    await dbInstance.transaction('rw', tables, async () => {
                        if (mode === 'overwrite') {
                            await dbInstance.queries.clear();
                            await dbInstance.articles.clear();
                            await dbInstance.primerRuns.clear();
                            await dbInstance.savedPrimerQueries.clear();
                        }

                        // Map old queryId -> new queryId while deduping by term
                        const idMap = new Map();
                        const existingQueries = await dbInstance.queries.toArray();
                        const existingTerms = new Set(existingQueries.map(q => (q.term || '').trim().toLowerCase()));

                        for (const q of payload.queries) {
                            const oldId = q.id;
                            const cleanTerm = (q.term || '').trim();
                            if (!cleanTerm) continue;

                            const normTerm = cleanTerm.toLowerCase();
                            if (mode === 'merge' && existingTerms.has(normTerm)) {
                                stats.skippedDuplicates++;
                                continue;
                            }

                            const { id: _id, ...qFields } = q;
                            const newId = await dbInstance.queries.add({
                                ...qFields,
                                term: cleanTerm,
                                createdAt: q.createdAt || Date.now(),
                                updatedAt: q.updatedAt || q.createdAt || Date.now()
                            });
                            existingTerms.add(normTerm);
                            if (oldId !== undefined) idMap.set(oldId, newId);
                            stats.importedQueries++;
                        }

                        // Group articles for mapped queries only
                        const articlesToInsert = [];
                        for (const art of payload.articles) {
                            const mappedQueryId = idMap.get(art.queryId);
                            if (mappedQueryId === undefined) continue;
                            const { id: _artId, ...artFields } = art;
                            articlesToInsert.push({ ...artFields, queryId: mappedQueryId });
                        }
                        if (articlesToInsert.length > 0) {
                            await dbInstance.articles.bulkAdd(articlesToInsert);
                            stats.importedArticles = articlesToInsert.length;
                        }

                        // Primer runs (dedupe by topicId primary key)
                        for (const pr of payload.primerRuns) {
                            if (!pr || !pr.topicId) continue;
                            if (mode === 'merge') {
                                const existingPr = await dbInstance.primerRuns.get(pr.topicId);
                                if (existingPr && existingPr.timestamp >= (pr.timestamp || 0)) {
                                    continue;
                                }
                            }
                            await dbInstance.primerRuns.put(pr);
                            stats.importedPrimerRuns++;
                        }

                        // Optional savedPrimerQueries (dedupe by q)
                        const spqList = Array.isArray(payload.savedPrimerQueries) ? payload.savedPrimerQueries : [];
                        const existingSaved = await dbInstance.savedPrimerQueries.toArray();
                        const existingQStrings = new Set(existingSaved.map(s => (s.q || '').trim()));
                        for (const spq of spqList) {
                            const cleanQ = (spq?.q || '').trim();
                            if (!cleanQ) continue;
                            if (mode === 'merge' && existingQStrings.has(cleanQ)) continue;
                            const { id: _spqId, ...spqFields } = spq;
                            await dbInstance.savedPrimerQueries.add({ ...spqFields, q: cleanQ });
                            existingQStrings.add(cleanQ);
                            stats.importedSavedPrimerQueries++;
                        }
                    });

                    return stats;
                }, 'importing backup JSON');
            }
        },

        storage: {
            async requestPersistence() {
                if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.persist !== 'function') {
                    return { supported: false, persisted: false };
                }
                try {
                    const alreadyPersisted = typeof navigator.storage.persisted === 'function'
                        ? await navigator.storage.persisted()
                        : false;
                    if (alreadyPersisted) return { supported: true, persisted: true };
                    const granted = await navigator.storage.persist();
                    return { supported: true, persisted: granted };
                } catch (e) {
                    console.warn('navigator.storage.persist() failed:', e);
                    return { supported: true, persisted: false };
                }
            },

            async getEstimate() {
                if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.estimate !== 'function') {
                    return { supported: false, usage: 0, quota: 0, percent: 0 };
                }
                try {
                    const est = await navigator.storage.estimate();
                    const usage = est.usage || 0;
                    const quota = est.quota || 0;
                    const percent = quota > 0 ? Math.min(100, (usage / quota) * 100) : 0;
                    return { supported: true, usage, quota, percent };
                } catch (e) {
                    console.warn('navigator.storage.estimate() failed:', e);
                    return { supported: true, usage: 0, quota: 0, percent: 0 };
                }
            },

            async clearCaches() {
                await Promise.all([
                    dbInstance.primerRuns.clear(),
                    dbInstance.graphLayouts ? dbInstance.graphLayouts.clear() : Promise.resolve()
                ]);
                // Clear runtime caches (keep SW precache or let user reload cleanly)
                if (typeof caches !== 'undefined') {
                    try {
                        const keys = await caches.keys();
                        for (const k of keys) {
                            if (!k.includes('workbox-precache')) {
                                await caches.delete(k);
                            }
                        }
                    } catch (e) { /* ignore cache API cleanup errors */ }
                }
            }
        }
    };

    return repo;
}

export const repository = createDexieRepository(db);

if (typeof window !== 'undefined') {
    window.repository = repository;
    window.StorageQuotaError = StorageQuotaError;
}

export default repository;
