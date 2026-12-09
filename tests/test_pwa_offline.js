const { chromium } = require('playwright');
const assert = require('assert');

function getMockResponses() {
    const idlist = ['9001', '9002', '9003'];
    const esearchJson = {
        header: { type: 'esearch', version: '0.3' },
        esearchresult: { count: '3', retmax: '3', retstart: '0', idlist, translationset: [] }
    };
    const esummaryJson = {
        header: { type: 'esummary', version: '0.3' },
        result: {
            uids: idlist,
            '9001': { uid: '9001', pmcrefcount: 14 },
            '9002': { uid: '9002', pmcrefcount: 6 },
            '9003': { uid: '9003', pmcrefcount: 2 }
        }
    };
    const efetchXml = `<?xml version="1.0" encoding="UTF-8" ?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation>
      <PMID>9001</PMID>
      <Article>
        <Journal><JournalIssue><PubDate><Year>2023</Year></PubDate></JournalIssue></Journal>
        <ArticleTitle>Allulose improves ketogenesis in randomized trial</ArticleTitle>
        <PublicationTypeList><PublicationType>Randomized Controlled Trial</PublicationType></PublicationTypeList>
        <Abstract><AbstractText Label="CONCLUSIONS">Allulose was effective and significantly improved glycemic balance.</AbstractText></Abstract>
      </Article>
      <KeywordList><Keyword>allulose</Keyword><Keyword>diet</Keyword><Keyword>ketosis</Keyword></KeywordList>
    </MedlineCitation>
  </PubmedArticle>
  <PubmedArticle>
    <MedlineCitation>
      <PMID>9002</PMID>
      <Article>
        <Journal><JournalIssue><PubDate><Year>2022</Year></PubDate></JournalIssue></Journal>
        <ArticleTitle>Allulose fails to modify ketogenic markers</ArticleTitle>
        <PublicationTypeList><PublicationType>Clinical Trial</PublicationType></PublicationTypeList>
        <Abstract><AbstractText Label="CONCLUSIONS">Treatment was ineffective and failed to alter ketone levels.</AbstractText></Abstract>
      </Article>
      <KeywordList><Keyword>allulose</Keyword><Keyword>diet</Keyword><Keyword>ketosis</Keyword></KeywordList>
    </MedlineCitation>
  </PubmedArticle>
  <PubmedArticle>
    <MedlineCitation>
      <PMID>9003</PMID>
      <Article>
        <Journal><JournalIssue><PubDate><Year>2021</Year></PubDate></JournalIssue></Journal>
        <ArticleTitle>Ketosis metabolism overview</ArticleTitle>
        <PublicationTypeList><PublicationType>Review</PublicationType></PublicationTypeList>
        <Abstract><AbstractText Label="CONCLUSIONS">Beneficial metabolic adaptations noted.</AbstractText></Abstract>
      </Article>
      <KeywordList><Keyword>ketosis</Keyword><Keyword>metabolism</Keyword></KeywordList>
    </MedlineCitation>
  </PubmedArticle>
</PubmedArticleSet>`;
    return { esearchJson, esummaryJson, efetchXml };
}

(async () => {
    console.log('================================================================');
    console.log('   Playwright PWA, Service Worker & Airplane Mode (Offline) Suite');
    console.log('================================================================');

    const TEST_URL = process.env.TEST_URL || 'http://localhost:4173/';
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true
    });
    const page = await context.newPage();

    page.on('dialog', async d => await d.accept());

    const consoleErrors = [];
    page.on('pageerror', err => consoleErrors.push(err.toString()));

    const mocks = getMockResponses();
    const mockNcbiHandler = async route => {
        const url = route.request().url();
        if (url.includes('esearch.fcgi')) {
            await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mocks.esearchJson) });
        } else if (url.includes('esummary.fcgi')) {
            await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mocks.esummaryJson) });
        } else if (url.includes('efetch.fcgi')) {
            await route.fulfill({ status: 200, contentType: 'text/xml', body: mocks.efetchXml });
        } else {
            await route.continue();
        }
    };
    await context.route('**eutils.ncbi.nlm.nih.gov/**', mockNcbiHandler);

    console.log('\n--- 1. Online Load: Manifest, Icons, Service Worker & Update Toast ---');
    await page.goto(TEST_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => {
        if (window.dismissCoachmark) window.dismissCoachmark();
    });
    await page.waitForSelector('#queries-container section', { timeout: 15000 });

    // Check manifest link & fetch manifest.webmanifest
    const manifestCheck = await page.evaluate(async () => {
        const link = document.querySelector('link[rel="manifest"]');
        if (!link) return { error: 'No <link rel="manifest"> found' };
        const res = await fetch(link.href);
        const manifest = await res.json();
        return {
            status: res.status,
            name: manifest.name,
            shortName: manifest.short_name,
            display: manifest.display,
            startUrl: manifest.start_url,
            icons: manifest.icons,
            shortcutsCount: (manifest.shortcuts || []).length
        };
    });
    console.log('Manifest check:', manifestCheck);
    assert.strictEqual(manifestCheck.status, 200, 'manifest.webmanifest loads with 200');
    assert.strictEqual(manifestCheck.display, 'standalone', 'Manifest display is standalone');
    assert.ok(manifestCheck.icons.some(i => i.sizes === '192x192'), '192x192 icon declared');
    assert.ok(manifestCheck.icons.some(i => i.sizes === '512x512' && i.purpose === 'any'), '512x512 icon declared');
    assert.ok(manifestCheck.icons.some(i => i.sizes === '512x512' && i.purpose === 'maskable'), '512x512 maskable icon declared');
    assert.ok(manifestCheck.shortcutsCount >= 3, 'App shortcuts configured');

    // Wait for Service Worker registration to activate
    const swStatus = await page.evaluate(async () => {
        if (!('serviceWorker' in navigator)) return { supported: false };
        const reg = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise((_, rej) => setTimeout(() => rej(new Error('SW ready timeout')), 10000))
        ]);
        return {
            supported: true,
            hasActive: Boolean(reg.active),
            scope: reg.scope,
            scriptURL: reg.active?.scriptURL || ''
        };
    });
    console.log('Service Worker registration:', swStatus);
    assert.strictEqual(swStatus.hasActive, true, 'Service Worker must activate cleanly');

    // Verify "Update available — reload" toast flow
    await page.evaluate(() => window.showPwaUpdateToast(() => { window.__reloadedTriggered = true; }));
    const toastText = await page.locator('#pwa-update-toast').textContent();
    assert.ok(toastText.includes('Update available'), 'PWA update toast shows "Update available — reload"');
    await page.click('#pwa-update-reload-btn');
    assert.strictEqual(await page.evaluate(() => window.__reloadedTriggered), true, 'Reload callback invoked on toast click');
    await page.click('#pwa-update-dismiss-btn');

    // Also render Keywords Graph once before going offline to test layout cache, or render fresh offline too
    await page.click('#mobile-tab-graph-btn');
    await page.waitForTimeout(700);
    await page.click('#mobile-tab-results-btn');
    await page.waitForTimeout(300);

    // =========================================================================
    // 2. AIRPLANE MODE: context.setOffline(true) + Full Page Reload Offline
    // =========================================================================
    console.log('\n--- 2. Entering Airplane Mode (context.setOffline(true)) & Reloading ---');
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#queries-container section', { timeout: 15000 });
    await page.waitForTimeout(400);

    // Offline banner & Disabled network actions ("Needs internet")
    const offlineBannerVisible = await page.locator('#offline-banner').isVisible();
    assert.strictEqual(offlineBannerVisible, true, 'Persistent offline banner must appear when offline');

    const searchBtnDisabled = await page.locator('#search-submit-btn').isDisabled();
    const needsNetVisible = await page.locator('#search-needs-internet-pill').isVisible();
    assert.strictEqual(searchBtnDisabled, true, 'Search submit button disabled offline');
    assert.strictEqual(needsNetVisible, true, '"Needs internet" pill shown offline');

    // Verify Results & Divergence still work offline
    const divCountOffline = await page.locator('.divergence-item').count();
    assert.ok(divCountOffline >= 1, `Divergence pairs still computed & rendered offline (${divCountOffline})`);

    await page.locator('.divergence-item h5').first().click();
    await page.waitForTimeout(300);
    assert.ok(await page.locator('#divergence-compare-modal').isVisible(), 'Side-by-side modal works offline');
    await page.click('#modal-close-btn');
    await page.waitForTimeout(200);

    // Verify Keywords Graph works offline
    await page.click('#mobile-tab-graph-btn');
    await page.waitForTimeout(700);
    const graphNodeCountOffline = await page.evaluate(() => window.activeCytoscape?.nodes()?.length || 0);
    console.log('Graph node count offline:', graphNodeCountOffline);
    assert.ok(graphNodeCountOffline >= 3, 'Keywords Graph renders from saved IndexedDB data offline');

    // Verify Saved screen, storage estimate, per-query size, filter, Re-run disabled & delete + Undo
    console.log('\n--- 3. Saved Screen Offline: Filter, Per-Query Size, Rerun Gating & Delete/Undo ---');
    await page.click('#mobile-tab-saved-btn');
    await page.waitForSelector('#saved-queries-list .saved-query-item', { timeout: 10000 });

    const usageText = await page.locator('#storage-usage-text').textContent();
    console.log('Storage estimate readout:', usageText);
    assert.ok(usageText.length > 5, 'Storage usage estimate rendered');

    const savedRowText = await page.locator('.saved-query-item').first().textContent();
    assert.ok(/\b\d+(\.\d+)?\s*(B|KB|MB)\b/.test(savedRowText), `Per-query byte size shown: ${savedRowText}`);
    assert.strictEqual(await page.locator('.saved-query-rerun-btn').first().isDisabled(), true, 'Saved query Re-run button disabled offline');

    // Filter test
    await page.fill('#saved-filter-input', 'nonexistent-term-xyz');
    await page.waitForTimeout(150);
    assert.strictEqual(await page.locator('.saved-query-item').count(), 0, 'Filter narrows list cleanly');
    await page.fill('#saved-filter-input', '');
    await page.waitForTimeout(150);
    assert.strictEqual(await page.locator('.saved-query-item').count(), 1, 'Clearing filter restores list');

    // Delete with Undo
    await page.click('.saved-query-delete-btn');
    await page.waitForTimeout(250);
    assert.strictEqual(await page.locator('.saved-query-item').count(), 0, 'Query removed immediately upon delete');
    assert.ok(await page.locator('#undo-toast').isVisible(), 'Undo toast appears after delete');

    await page.click('#undo-toast-action-btn');
    await page.waitForTimeout(300);
    assert.strictEqual(await page.locator('.saved-query-item').count(), 1, 'Clicking Undo restores deleted query and articles');

    // Clear cache button
    await page.click('#saved-clear-cache-btn');
    await page.waitForTimeout(200);
    assert.strictEqual(await page.locator('.saved-query-item').count(), 1, 'Clear cache preserves stored user queries');

    // =========================================================================
    // 4. Restore Online & Test Failed-Fetch Fallback
    // =========================================================================
    console.log('\n--- 4. Returning Online & Verifying Failed-Fetch Fallback ---');
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(300);

    assert.strictEqual(await page.locator('#offline-banner').isHidden(), true, 'Offline banner hides when back online');
    assert.strictEqual(await page.locator('#search-submit-btn').isDisabled(), false, 'Search button re-enables online');

    // Simulate network failure on NCBI request -> fallback marks offline & shows clear message
    await context.unroute('**eutils.ncbi.nlm.nih.gov/**', mockNcbiHandler);
    await context.route('**eutils.ncbi.nlm.nih.gov/**', route => route.abort('internetdisconnected'));

    await page.evaluate(() => window.performSearch('metformin'));
    await page.waitForTimeout(400);
    assert.ok(await page.locator('#offline-banner').isVisible(), 'Failed fetch triggers offline fallback banner');
    const notifText = await page.locator('#notification-area').textContent();
    assert.ok(/needs internet|offline/i.test(notifText), `Clear offline error message displayed: ${notifText}`);

    console.log('\nPage errors during offline test:', consoleErrors.length);
    assert.strictEqual(consoleErrors.length, 0, 'Zero uncaught page errors expected');

    await browser.close();
    console.log('\n================================================================');
    console.log('✓ All PWA, Airplane Mode Offline & Saved Storage Tests Passed!');
    console.log('================================================================');
})();
