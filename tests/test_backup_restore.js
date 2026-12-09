const { chromium } = require('playwright');
const assert = require('assert');

(async () => {
    console.log('================================================================');
    console.log('    Backup -> Wipe -> Restore Round-Trip & Schema Validation    ');
    console.log('================================================================');

    const TEST_URL = process.env.TEST_URL || 'http://localhost:4173/';
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();

    page.on('dialog', async d => await d.accept());

    // Abort network requests so test executes fast and purely against local DB
    await page.route('**eutils.ncbi.nlm.nih.gov/**', route => route.abort());

    await page.goto(TEST_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.repository !== 'undefined', { timeout: 10000 });

    const roundTrip = await page.evaluate(async () => {
        const repo = window.repository;

        // Clear DB cleanly
        await repo.queries.clearAll();
        await repo.primerRuns.clear();
        await repo.savedPrimerQueries.clear();

        // 1. Seed rich multi-table dataset
        const q1Id = await repo.queries.saveSearchResult('allulose diet', 2, [
            { pmid: '101', title: 'Allulose Paper 1', pubYear: 2023, dateStr: '2023', keywordsNorm: ['allulose', 'diet'], conclusionType: 'Positive', hasConclusion: 1, citations: 10 },
            { pmid: '102', title: 'Allulose Paper 2', pubYear: 2022, dateStr: '2022', keywordsNorm: ['allulose', 'ketosis'], conclusionType: 'Negative', hasConclusion: 1, citations: 5 }
        ]);
        const q2Id = await repo.queries.saveSearchResult('metformin aging', 1, [
            { pmid: '201', title: 'Metformin Study', pubYear: 2024, dateStr: '2024', keywordsNorm: ['metformin', 'aging'], conclusionType: 'Positive', hasConclusion: 1, citations: 22 }
        ]);
        await repo.primerRuns.put({
            topicId: 'longevity',
            timestamp: 1700000000000,
            articles: [{ pmid: '301', title: 'Longevity Trial' }],
            queryHitCounts: [],
            totalCount: 1
        });
        await repo.savedPrimerQueries.save({
            topicId: 'longevity',
            title: 'Longevity Q1 Custom',
            q: '("Caloric restriction" OR "fasting") AND "longevity"'
        });

        // 2. Export JSON backup
        const exported = await repo.backup.exportAll();

        // 3. Validate bad schema error handling
        let badSchemaErr = '';
        try {
            repo.backup.validateBackupPayload({ schemaVersion: 999, queries: [], articles: [], primerRuns: [] });
        } catch (e) {
            badSchemaErr = e.message;
        }

        // 4. WIPE entire DB
        await repo.queries.clearAll();
        await repo.primerRuns.clear();
        await repo.savedPrimerQueries.clear();

        const countsAfterWipe = {
            queries: await repo.queries.count(),
            articles: (await window.db.articles.count()),
            primerRuns: (await repo.primerRuns.list()).length,
            savedPrimerQueries: (await repo.savedPrimerQueries.list()).length
        };

        // 5. Restore (Overwrite mode) via JSON text parser UI helper
        const backupJsonStr = JSON.stringify(exported);
        const overwriteStats = await window.importBackupJsonText(backupJsonStr, 'overwrite');

        const queriesAfterRestore = await repo.queries.list();
        const q1Restored = queriesAfterRestore.find(q => q.term === 'allulose diet');
        const q2Restored = queriesAfterRestore.find(q => q.term === 'metformin aging');
        const q1Arts = q1Restored ? await repo.articles.getByQueryId(q1Restored.id) : [];
        const q2Arts = q2Restored ? await repo.articles.getByQueryId(q2Restored.id) : [];
        const restoredPrimer = await repo.primerRuns.get('longevity');
        const restoredSavedPrimer = await repo.savedPrimerQueries.list();

        // 6. Test Merge Dedupe-by-Term (importing same backup again in merge mode should skip existing terms)
        const mergeStats = await window.importBackupJsonText(backupJsonStr, 'merge');
        const queryCountAfterMerge = await repo.queries.count();

        return {
            exportedMeta: {
                schemaVersion: exported.schemaVersion,
                hasExportedAt: Boolean(exported.exportedAt),
                qCount: exported.queries.length,
                aCount: exported.articles.length,
                pCount: exported.primerRuns.length
            },
            badSchemaErr,
            countsAfterWipe,
            overwriteStats,
            q1ArtsCount: q1Arts.length,
            q2ArtsCount: q2Arts.length,
            primerMatch: restoredPrimer?.articles?.[0]?.pmid === '301',
            savedPrimerCount: restoredSavedPrimer.length,
            mergeStats,
            queryCountAfterMerge
        };
    });

    console.log('Backup -> Wipe -> Restore Results:', JSON.stringify(roundTrip, null, 2));

    assert.strictEqual(roundTrip.exportedMeta.schemaVersion, 1, 'Backup schemaVersion must equal 1');
    assert.strictEqual(roundTrip.exportedMeta.hasExportedAt, true, 'Backup must include exportedAt ISO timestamp');
    assert.strictEqual(roundTrip.exportedMeta.qCount, 2, '2 queries exported');
    assert.strictEqual(roundTrip.exportedMeta.aCount, 3, '3 articles exported');
    assert.strictEqual(roundTrip.exportedMeta.pCount, 1, '1 primerRun exported');
    assert.ok(roundTrip.badSchemaErr.includes('Unsupported'), 'Schema validator must reject unsupported schemaVersion');

    assert.deepStrictEqual(roundTrip.countsAfterWipe, {
        queries: 0, articles: 0, primerRuns: 0, savedPrimerQueries: 0
    }, 'All tables wiped to zero before restore');

    assert.strictEqual(roundTrip.q1ArtsCount, 2, 'Query 1 articles accurately remapped and restored');
    assert.strictEqual(roundTrip.q2ArtsCount, 1, 'Query 2 articles accurately remapped and restored');
    assert.strictEqual(roundTrip.primerMatch, true, 'Primer runs restored');
    assert.strictEqual(roundTrip.savedPrimerCount, 1, 'savedPrimerQueries restored');

    assert.strictEqual(roundTrip.mergeStats.skippedDuplicates, 2, 'Merge mode dedupes identical query terms');
    assert.strictEqual(roundTrip.queryCountAfterMerge, 2, 'No duplicate queries created on merge');

    await browser.close();
    console.log('\n✓ Backup -> Wipe -> Restore Round-Trip Test Passed!');
})();
