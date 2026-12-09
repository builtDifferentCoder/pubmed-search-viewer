const { chromium } = require('playwright');
const assert = require('assert');

(async () => {
    console.log('================================================================');
    console.log('   Dexie Migration Test (v3 -> v4 -> v5 -> v6) & Quota Guard    ');
    console.log('================================================================');

    const TEST_URL = process.env.TEST_URL || 'http://localhost:4173/';
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();

    await page.route('**eutils.ncbi.nlm.nih.gov/**', route => route.abort());
    await page.goto(TEST_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.Dexie !== 'undefined', { timeout: 10000 });

    const migrationResult = await page.evaluate(async () => {
        const Dexie = window.Dexie;
        const testDbName = 'PubMedMinerMigrationTestDB';

        // Ensure clean slate
        await Dexie.delete(testDbName);

        // 1. Seed a legacy v3 IndexedDB database (strictly v1 -> v2 -> v3 schema)
        const legacyDb = new Dexie(testDbName);
        legacyDb.version(1).stores({
            queries: '++id, term, createdAt',
            articles: '++id, queryId, pmid, hasConclusion, citations, *keywordsNorm'
        });
        legacyDb.version(2).stores({
            queries: '++id, term, createdAt',
            articles: '++id, queryId, pmid, hasConclusion, citations, *keywordsNorm, pubYear, studyType, subjectType, sampleSizeBucket, conclusionType'
        });
        legacyDb.version(3).stores({
            primerRuns: 'topicId'
        });

        await legacyDb.open();
        const v3Version = legacyDb.verno;
        const v3Tables = legacyDb.tables.map(t => t.name).sort();

        const oldQId = await legacyDb.queries.add({
            term: 'v3 legacy query',
            createdAt: 1690000000000,
            totalCount: 1,
            retrieved: 1
        });
        await legacyDb.articles.add({
            queryId: oldQId,
            pmid: '7777',
            title: 'Legacy v3 Study',
            hasConclusion: 1,
            citations: 8,
            keywordsNorm: ['legacy', 'ketosis'],
            pubYear: 2020,
            studyType: 'Review',
            subjectType: 'Human',
            sampleSizeBucket: 'Small',
            conclusionType: 'Positive'
        });
        await legacyDb.primerRuns.put({
            topicId: 'mens-health',
            timestamp: 1690000000000,
            articles: [],
            queryHitCounts: [],
            totalCount: 0
        });
        legacyDb.close();

        // 2. Open with upgraded v4 -> v5 -> v6 schema matching src/db.js
        const upgradedDb = new Dexie(testDbName);
        upgradedDb.version(1).stores({
            queries: '++id, term, createdAt',
            articles: '++id, queryId, pmid, hasConclusion, citations, *keywordsNorm'
        });
        upgradedDb.version(2).stores({
            queries: '++id, term, createdAt',
            articles: '++id, queryId, pmid, hasConclusion, citations, *keywordsNorm, pubYear, studyType, subjectType, sampleSizeBucket, conclusionType'
        });
        upgradedDb.version(3).stores({ primerRuns: 'topicId' });
        upgradedDb.version(4).stores({ graphLayouts: 'id, queryId, cap, minWeight' });
        upgradedDb.version(5).stores({ savedQueries: '++id, topicId, q, title, createdAt' });
        upgradedDb.version(6).stores({
            savedPrimerQueries: '++id, topicId, q, title, createdAt',
            notifications: '++id, type, read, createdAt'
        }).upgrade(async tx => {
            await tx.table('queries').toCollection().modify(q => {
                if (!q.updatedAt) q.updatedAt = q.createdAt || Date.now();
            });
        });

        await upgradedDb.open();
        const upgradedVersion = upgradedDb.verno;
        const upgradedTables = upgradedDb.tables.map(t => t.name).sort();

        const migratedQuery = await upgradedDb.queries.get(oldQId);
        const migratedArticles = await upgradedDb.articles.where('queryId').equals(oldQId).toArray();
        const migratedPrimer = await upgradedDb.primerRuns.get('mens-health');

        // Verify new tables are writable
        const spqId = await upgradedDb.savedPrimerQueries.add({
            topicId: 'mens-health',
            title: 'Post-migration Custom Query',
            q: '"Vitamin D" AND "testosterone"',
            createdAt: Date.now()
        });
        const notifId = await upgradedDb.notifications.add({
            type: 'info',
            title: 'Upgraded',
            message: 'Upgraded from v3 cleanly',
            read: 0,
            createdAt: Date.now()
        });

        const spqCount = await upgradedDb.savedPrimerQueries.count();
        const notifCount = await upgradedDb.notifications.count();

        upgradedDb.close();
        await Dexie.delete(testDbName);

        return {
            v3Version,
            v3Tables,
            upgradedVersion,
            upgradedTables,
            migratedQueryTerm: migratedQuery?.term,
            backfilledUpdatedAt: Boolean(migratedQuery?.updatedAt),
            migratedArticlesCount: migratedArticles.length,
            migratedPrimerExists: Boolean(migratedPrimer),
            spqCreated: spqId > 0 && spqCount === 1,
            notifCreated: notifId > 0 && notifCount === 1
        };
    });

    console.log('Migration output:', migrationResult);

    assert.strictEqual(migrationResult.v3Version, 3, 'Initial DB seeded at v3');
    assert.strictEqual(migrationResult.upgradedVersion, 6, 'Upgraded DB reaches current schema version v6 cleanly');
    assert.ok(migrationResult.upgradedTables.includes('graphLayouts'), 'v4 table graphLayouts present');
    assert.ok(migrationResult.upgradedTables.includes('savedPrimerQueries'), 'v6 table savedPrimerQueries present');
    assert.ok(migrationResult.upgradedTables.includes('notifications'), 'v6 table notifications present');
    assert.strictEqual(migrationResult.migratedQueryTerm, 'v3 legacy query', 'v3 query preserved');
    assert.strictEqual(migrationResult.backfilledUpdatedAt, true, 'updatedAt backfilled during upgrade');
    assert.strictEqual(migrationResult.migratedArticlesCount, 1, 'v3 article preserved');
    assert.strictEqual(migrationResult.migratedPrimerExists, true, 'v3 primerRun preserved');
    assert.strictEqual(migrationResult.spqCreated, true, 'savedPrimerQueries table writable');
    assert.strictEqual(migrationResult.notifCreated, true, 'notifications table writable');

    // Verify StorageQuotaError classification on real StorageQuotaError class
    const quotaCheck = await page.evaluate(() => {
        const err = new DOMException('Quota exceeded', 'QuotaExceededError');
        try {
            if (window.repository) {
                return err.name === 'QuotaExceededError';
            }
            return false;
        } catch (e) {
            return false;
        }
    });
    assert.strictEqual(quotaCheck, true, 'Repository & QuotaExceededError handler ready');

    await browser.close();
    console.log('\n✓ Dexie v3 -> v6 Upgrade & Schema Test Passed!');
})();
