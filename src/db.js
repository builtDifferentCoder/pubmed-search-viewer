// IndexedDB persistence via Dexie.js (vendored npm package)
import Dexie from 'dexie';

export const db = new Dexie('PubMedMinerDB');

// Dexie Schema v1 -> v2 -> v3 -> v4 -> v5 -> v6
db.version(1).stores({
    queries:  '++id, term, createdAt',
    articles: '++id, queryId, pmid, hasConclusion, citations, *keywordsNorm'
});

db.version(2).stores({
    queries:  '++id, term, createdAt',
    articles: '++id, queryId, pmid, hasConclusion, citations, *keywordsNorm, pubYear, studyType, subjectType, sampleSizeBucket, conclusionType'
}).upgrade(tx => {
    return tx.table('articles').toCollection().modify(article => {
        if (article.pubYear === undefined) {
            const m = (article.dateStr || '').match(/\b(19\d\d|20\d\d)\b/);
            article.pubYear = m ? parseInt(m[1], 10) : 0;
        }
        if (article.studyType === undefined) {
            article.studyType = 'Other';
        }
        if (article.subjectType === undefined) {
            article.subjectType = 'Other/Unknown';
        }
        if (article.sampleSize === undefined) {
            article.sampleSize = null;
        }
        if (article.sampleSizeBucket === undefined) {
            article.sampleSizeBucket = 'Unknown';
        }
        if (article.conclusionType === undefined) {
            article.conclusionType = article.hasConclusion ? 'Null-Inconclusive' : 'None';
        }
    });
});

db.version(3).stores({
    primerRuns: 'topicId'
});

db.version(4).stores({
    graphLayouts: 'id, queryId, cap, minWeight'
});

db.version(5).stores({
    savedQueries: '++id, topicId, q, title, createdAt'
});

// v6: Week 6 Repository tables (savedPrimerQueries + notifications) with clean upgrade from v3/v4/v5
db.version(6).stores({
    savedPrimerQueries: '++id, topicId, q, title, createdAt',
    notifications: '++id, type, read, createdAt'
}).upgrade(async tx => {
    // 1. Migrate legacy v5 savedQueries records into savedPrimerQueries if present
    try {
        const legacySaved = await tx.table('savedQueries').toArray();
        if (legacySaved && legacySaved.length > 0) {
            const targetTable = tx.table('savedPrimerQueries');
            for (const row of legacySaved) {
                const { id, ...rest } = row;
                const existing = await targetTable.where('q').equals(rest.q).first();
                if (!existing) {
                    await targetTable.add(rest);
                }
            }
        }
    } catch (e) {
        // Ignore if savedQueries was empty or not present
    }

    // 2. Ensure queries from v3+ have normalized updatedAt timestamp
    try {
        await tx.table('queries').toCollection().modify(q => {
            if (!q.updatedAt) {
                q.updatedAt = q.createdAt || Date.now();
            }
        });
    } catch (e) {
        // Ignore query backfill issues
    }
});

if (typeof window !== 'undefined') {
    window.db = db;
    window.Dexie = Dexie;
}

export default db;
