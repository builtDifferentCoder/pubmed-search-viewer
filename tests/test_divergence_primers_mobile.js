const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const assert = require('assert');

// Mock data producing > 10 opposing pairs (cap 10 verification) & primer responses
function getMockResponses() {
    // Generate 10 Positive and 4 Negative articles sharing ['allulose', 'diet', 'ketosis']
    // Also include 1 Negative article sharing only 1 keyword ['allulose'] for N=1 stepper verification
    const posCount = 6;
    const negCount = 3; // 6 * 3 = 18 potential pairs (capped at 10!)
    const articles = [];

    for (let i = 1; i <= posCount; i++) {
        articles.push({
            pmid: `500${i}`,
            title: `Positive trial ${i}: Allulose improves ketogenic parameters`,
            year: 2023,
            type: 'Randomized Controlled Trial',
            conc: 'Allulose was effective and significantly improved ketosis markers.',
            kws: ['allulose', 'diet', 'ketosis', 'metabolism']
        });
    }
    for (let j = 1; j <= negCount; j++) {
        articles.push({
            pmid: `600${j}`,
            title: `Negative trial ${j}: Allulose fails to improve glycemic status`,
            year: 2022,
            type: 'Clinical Trial',
            conc: 'Allulose intervention was ineffective and failed to reduce glucose.',
            kws: ['allulose', 'diet', 'ketosis']
        });
    }
    // Single-keyword Negative paper for N=1 stepper check
    articles.push({
        pmid: '7001',
        title: 'Niche negative paper sharing only allulose',
        year: 2021,
        type: 'Observational Study',
        conc: 'Treatment was ineffective and did not improve outcomes.',
        kws: ['allulose', 'botany']
    });

    const idlist = articles.map(a => a.pmid);
    const esearchJson = {
        header: { type: 'esearch', version: '0.3' },
        esearchresult: {
            count: String(idlist.length),
            retmax: String(idlist.length),
            retstart: '0',
            idlist,
            translationset: [],
            querytranslation: 'allulose diet[All Fields]'
        }
    };

    const result = { uids: idlist };
    idlist.forEach((id, idx) => {
        result[id] = { uid: id, pmcrefcount: 10 + idx };
    });
    const esummaryJson = { header: { type: 'esummary', version: '0.3' }, result };

    const efetchXml = `<?xml version="1.0" encoding="UTF-8" ?>
<PubmedArticleSet>
  ${articles.map(a => `
  <PubmedArticle>
    <MedlineCitation>
      <PMID>${a.pmid}</PMID>
      <Article>
        <Journal><JournalIssue><PubDate><Year>${a.year}</Year></PubDate></JournalIssue></Journal>
        <ArticleTitle>${a.title}</ArticleTitle>
        <PublicationTypeList><PublicationType>${a.type}</PublicationType></PublicationTypeList>
        <Abstract><AbstractText Label="CONCLUSIONS">${a.conc}</AbstractText></Abstract>
      </Article>
      <MeshHeadingList><MeshHeading><DescriptorName>Humans</DescriptorName></MeshHeading></MeshHeadingList>
      <KeywordList>${a.kws.map(k => `<Keyword>${k}</Keyword>`).join('')}</KeywordList>
    </MedlineCitation>
  </PubmedArticle>`).join('\n')}
</PubmedArticleSet>`;

    return { esearchJson, esummaryJson, efetchXml };
}

(async () => {
    console.log('================================================================');
    console.log('  Playwright Mobile Suite: Divergence & Search Primers (390x844)');
    console.log('================================================================');

    const screenshotDir = path.resolve(__dirname, '../docs/screens');
    fs.mkdirSync(screenshotDir, { recursive: true });

    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true
    });
    const page = await context.newPage();

    page.on('dialog', async dialog => { await dialog.accept(); });

    const consoleErrors = [];
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', err => consoleErrors.push(err.toString()));

    const mocks = getMockResponses();
    let efetchCalls = 0;

    await page.route('**eutils.ncbi.nlm.nih.gov/**', async route => {
        const url = route.request().url();
        if (url.includes('esearch.fcgi')) {
            await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mocks.esearchJson) });
        } else if (url.includes('esummary.fcgi')) {
            await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mocks.esummaryJson) });
        } else if (url.includes('efetch.fcgi')) {
            efetchCalls++;
            await route.fulfill({ status: 200, contentType: 'text/xml', body: mocks.efetchXml });
        } else {
            await route.continue();
        }
    });

    const TEST_URL = process.env.TEST_URL || 'http://localhost:4173/';
    await page.goto(TEST_URL, { waitUntil: 'networkidle' });

    // Dismiss coachmark if open
    await page.evaluate(() => {
        if (window.dismissCoachmarkTour) window.dismissCoachmarkTour();
    });
    await page.waitForSelector('.divergence-item', { timeout: 15000 });
    await page.waitForTimeout(400);

    // =========================================================================
    // PART 1: Divergence Accordion, 1-5 Stepper, ARIA Badges, Cap 10 & Load More
    // =========================================================================
    console.log('\n--- Part 1: Divergence Mobile Accordion, 1-5 Stepper, Badges & Load More ---');

    // 1.1 Check 1-5 Stepper default N=2 & ARIA labels on badges
    const nValDefault = await page.locator('.divergence-n-val').first().textContent();
    assert.strictEqual(nValDefault.trim(), '2', 'Min Shared (N) stepper defaults to 2');

    const badgeAria = await page.locator('.divergence-badge').first().getAttribute('aria-label');
    assert.ok(badgeAria && badgeAria.includes('contradictory'), `Divergence badge must have descriptive aria-label, got: ${badgeAria}`);

    const oppBadge = page.locator('.divergence-opposition-badge').first();
    const oppAria = await oppBadge.getAttribute('aria-label');
    const oppHasIcon = (await oppBadge.locator('i').count()) > 0;
    assert.ok(oppAria && oppAria.includes('Opposition level:'), `Opposition badge must have aria-label, got: ${oppAria}`);
    assert.ok(oppHasIcon, 'Opposition badge must render an icon alongside text (not color alone)');

    // Verify cap 10 enforcement + initial 5 cards + "Load more" button instead of page numbers
    const divBadgeText = await page.locator('.divergence-badge').first().textContent();
    assert.ok(divBadgeText.includes('10 pairs'), `Web Worker pairing must enforce cap 10, got "${divBadgeText.trim()}"`);

    let visibleCardsCount = await page.locator('.divergence-item').count();
    assert.strictEqual(visibleCardsCount, 5, `Initially 5 divergence cards shown on mobile (got ${visibleCardsCount})`);

    const pageNumbersVisible = await page.locator('.divergence-next-btn').count();
    assert.strictEqual(pageNumbersVisible, 0, 'Desktop page numbers must NOT show on 390px mobile');

    const loadMoreBtn = page.locator('.divergence-load-more-btn').first();
    assert.ok(await loadMoreBtn.isVisible(), '"Load more" button must be visible on mobile');
    await page.screenshot({ path: path.join(screenshotDir, 'mobile_divergence_panel.png') });

    // Click "Load more" -> reveals all 10
    await loadMoreBtn.click();
    await page.waitForTimeout(300);
    visibleCardsCount = await page.locator('.divergence-item').count();
    assert.strictEqual(visibleCardsCount, 10, `After "Load more", all 10 capped pairs shown (got ${visibleCardsCount})`);

    // Test 1-5 stepper increments & decrements
    const decBtn = page.locator('.divergence-n-dec').first();
    const incBtn = page.locator('.divergence-n-inc').first();
    await decBtn.click(); // N -> 1
    await page.waitForTimeout(200);
    assert.strictEqual((await page.locator('.divergence-n-val').first().textContent()).trim(), '1');
    assert.strictEqual(await decBtn.isDisabled(), true, 'Stepper "-" button disabled at minimum 1');

    // Step up to 4 -> empty state (since max shared keywords is 3)
    await incBtn.click(); // 2
    await incBtn.click(); // 3
    await incBtn.click(); // 4
    await page.waitForTimeout(300);
    assert.strictEqual((await page.locator('.divergence-n-val').first().textContent()).trim(), '4');
    assert.ok((await page.locator('.divergence-body').first().textContent()).includes('No contradictory paper pairs found'));

    // Return N back to 2
    await decBtn.click(); // 3
    await decBtn.click(); // 2
    await page.waitForTimeout(300);

    // Test Accordion collapse/expand
    const divToggle = page.locator('.divergence-toggle-btn').first();
    await divToggle.click();
    assert.strictEqual(await divToggle.getAttribute('aria-expanded'), 'false', 'Divergence accordion collapses');
    await divToggle.click();
    assert.strictEqual(await divToggle.getAttribute('aria-expanded'), 'true', 'Divergence accordion expands');
    console.log('  ✓ Stepper 1-5, ARIA badges, icon+text badge, Load more (cap 10), and accordion verified');

    // =========================================================================
    // PART 2: Card Tap -> Full-Screen Side-by-Side Swipeable Modal + Back Chip
    // =========================================================================
    console.log('\n--- Part 2: Side-by-Side Full-Screen Modal, A|B Segmented Control & View in Graph ---');

    // Tap directly on the card body
    await page.locator('.divergence-item h5').first().click();
    await page.waitForTimeout(350);

    const modal = page.locator('#divergence-compare-modal');
    assert.ok(await modal.isVisible(), 'Full-screen Side-by-Side modal opens on card tap');

    // Verify full-screen width on phone & sticky A|B segmented control visible
    const segControl = page.locator('#modal-ab-segmented');
    assert.ok(await segControl.isVisible(), 'Sticky A|B segmented control must be visible on 390px phone');
    const modalBox = await modal.locator('> div').boundingBox();
    assert.ok(modalBox.width >= 385 && modalBox.height >= 835, `Modal should be full-screen on phone, got ${modalBox.width}x${modalBox.height}`);

    await page.screenshot({ path: path.join(screenshotDir, 'mobile_divergence_modal_a.png') });

    // Switch to Paper B via segmented control
    await page.click('#modal-seg-b');
    await page.waitForTimeout(400);
    assert.strictEqual(await page.locator('#modal-seg-b').getAttribute('aria-selected'), 'true', 'Paper B segment becomes active');

    // Test real 2 columns on tablet (768x1024)
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.waitForTimeout(250);
    assert.strictEqual(await segControl.isHidden(), true, 'A|B segmented control hides on tablet >= 768px');
    const boxA = await page.locator('#modal-paper-a').boundingBox();
    const boxB = await page.locator('#modal-paper-b').boundingBox();
    assert.ok(boxB.x > boxA.x, `On tablet 768px, Paper A (x=${boxA.x}) and Paper B (x=${boxB.x}) must sit side-by-side in 2 columns`);

    // Back to phone viewport and click "View in Graph"
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    await page.click('#modal-highlight-graph-btn');
    await page.waitForTimeout(800);

    assert.strictEqual(await page.evaluate(() => window.currentActiveTab), 'graph', 'View in Graph navigates to Graph tab');
    const backChip = page.locator('#graph-back-to-comparison-btn');
    assert.ok(await backChip.isVisible(), '"Back to comparison" chip must appear in Graph view');

    // Click "Back to comparison" chip -> returns to Results and reopens Side-by-Side modal
    await backChip.click();
    await page.waitForTimeout(400);
    assert.strictEqual(await page.evaluate(() => window.currentActiveTab), 'results');
    assert.ok(await modal.isVisible(), 'Tapping "Back to comparison" chip reopens the Side-by-Side comparison');

    await page.click('#modal-close-btn');
    await page.waitForTimeout(200);
    console.log('  ✓ Swipeable A|B modal, tablet 2-col layout, and Back to comparison chip verified');

    // =========================================================================
    // PART 3: Search Primers Mobile Flow (Cache Age, PTR, Edit->Validate->Save->Run)
    // =========================================================================
    console.log('\n--- Part 3: Search Primers Expandable Rows, Live Validation, Save & Run ---');

    // Seed Longevity cache record timestamp = 3 hours ago to verify "Updated 3h ago" badge
    await page.evaluate(async () => {
        const threeHoursAgo = Date.now() - (3 * 3600 * 1000 + 60000);
        await window.db.primerRuns.put({
            topicId: 'longevity',
            timestamp: threeHoursAgo,
            articles: [],
            queryHitCounts: [
                { label: 'Q1', q: '("Caloric restriction" OR "intermittent fasting") AND ("longevity" OR "healthspan")', note: 'Test', count: 42, returned: 1 }
            ],
            totalCount: 0
        });
    });

    // Navigate via mobile bottom tab to Primers -> open Longevity
    await page.click('#mobile-tab-primers-btn');
    await page.waitForTimeout(300);
    await page.locator('#primers-grid > div').nth(1).click(); // Longevity
    await page.waitForSelector('#primer-cache-age-badge', { timeout: 10000 });

    const cacheAgeText = await page.locator('#primer-cache-age-badge').textContent();
    assert.ok(cacheAgeText.includes('Updated 3h ago'), `Expected "Updated 3h ago", got "${cacheAgeText.trim()}"`);

    // Verify Week 2 help popover works on Primer Detail page
    const detailHelpBtn = page.locator('#primer-detail-page [data-help-id="primers"]');
    assert.ok(await detailHelpBtn.isVisible(), 'Week 2 help button rendered on Primer detail page');
    await detailHelpBtn.click();
    await page.waitForTimeout(200);
    assert.ok(await page.locator('#global-help-popover').isVisible(), 'Primers HelpPopover opens on detail page');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // Test pull-to-refresh gesture on Primer Detail bypassing cache
    efetchCalls = 0;
    await page.evaluate(async () => {
        // Dispatch touch gesture from top (window.scrollY === 0)
        window.scrollTo(0, 0);
        const tStart = new Touch({ identifier: 1, target: document.body, clientX: 180, clientY: 100 });
        const tMove = new Touch({ identifier: 1, target: document.body, clientX: 180, clientY: 280 });
        window.dispatchEvent(new TouchEvent('touchstart', { touches: [tStart], changedTouches: [tStart] }));
        window.dispatchEvent(new TouchEvent('touchmove', { touches: [tMove], changedTouches: [tMove] }));
        window.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [tMove] }));
    });
    await page.waitForTimeout(1800);
    const refreshedAgeText = await page.locator('#primer-cache-age-badge').textContent();
    assert.ok(refreshedAgeText.includes('Updated just now'), `Pull-to-refresh bypassed cache -> "${refreshedAgeText.trim()}"`);
    assert.ok(efetchCalls > 0, 'Pull-to-refresh triggered fresh NCBI E-utility network requests');

    // Open Presets details & expand Q1 row
    await page.click('#primer-detail-page details summary');
    await page.waitForTimeout(200);
    const q1Row = page.locator('.primer-query-row[data-query-index="0"]');
    // Tap header row to expand
    await q1Row.locator('.primer-query-row-header .primer-row-toggle-btn:visible').first().click();
    await page.waitForTimeout(250);

    const expandBody = q1Row.locator('.primer-query-expand-body');
    assert.ok(await expandBody.isVisible(), 'Expandable row opens showing note, editor & actions');

    // Verify syntax coloring spans present in display
    assert.ok((await q1Row.locator('.primer-query-syntax-display span').count()) >= 4, 'Query syntax coloring rendered');

    // Live validation: enter invalid Boolean query
    const editInput = q1Row.locator('.primer-query-edit-input');
    const valMsg = q1Row.locator('.primer-query-validation-msg');
    const bodyRunBtn = q1Row.locator('.primer-row-run-btn');
    const saveBtn = q1Row.locator('.primer-row-save-btn');

    await editInput.fill('("caloric restriction" or "fasting" AND ()');
    await page.waitForTimeout(200);
    const errText = await valMsg.textContent();
    assert.ok(errText.includes('UPPERCASE (OR)'), `Expected UPPERCASE error, got: ${errText}`);
    assert.ok(errText.includes('Empty parentheses group'), `Expected empty group error, got: ${errText}`);
    assert.strictEqual(await bodyRunBtn.isDisabled(), true, 'Run button disabled while query is invalid');
    assert.strictEqual(await saveBtn.isDisabled(), true, 'Save button disabled while query is invalid');

    await page.screenshot({ path: path.join(screenshotDir, 'mobile_primer_edit_invalid.png') });

    // Fix query to valid Boolean syntax
    const customValidQuery = '("caloric restriction" OR "ketogenic diet") AND "longevity"';
    await editInput.fill(customValidQuery);
    await page.waitForTimeout(200);
    assert.ok((await valMsg.textContent()).includes('Valid PubMed Boolean syntax'), 'Valid state message shown after fixing query');
    assert.strictEqual(await bodyRunBtn.isDisabled(), false, 'Run button enabled once valid');

    // Save to "My queries" (IndexedDB savedPrimerQueries via Repository)
    await saveBtn.click();
    await page.waitForTimeout(300);
    const savedCount = await page.evaluate(async (qStr) => {
        const rec = await window.repository.savedPrimerQueries.getByQueryString(qStr);
        return rec ? 1 : 0;
    }, customValidQuery);
    assert.strictEqual(savedCount, 1, 'Edited query saved to IndexedDB savedPrimerQueries ("My queries")');

    await page.screenshot({ path: path.join(screenshotDir, 'mobile_primer_edit_valid.png') });

    // Run edited query -> progress -> lands on Search Results with new query
    await bodyRunBtn.click();
    await page.waitForSelector('#loading-overlay', { state: 'hidden', timeout: 15000 });
    await page.waitForTimeout(400);

    assert.strictEqual(await page.evaluate(() => window.currentActiveTab), 'results', 'Running edited primer query lands on Results');
    const topCardTitle = await page.locator('#queries-container section h3').first().textContent();
    assert.ok(topCardTitle.includes(customValidQuery), `Top query card must match executed edited query, got: ${topCardTitle}`);

    // Verify saved query appears in "My Saved Queries" on Primers tab
    await page.click('#mobile-tab-primers-btn');
    await page.waitForTimeout(300);
    const myQueriesText = await page.locator('#my-queries-container').textContent();
    assert.ok(myQueriesText.includes(customValidQuery), 'Saved query rendered in "My Saved Queries" on Primers overview');

    await page.screenshot({ path: path.join(screenshotDir, 'mobile_primers_my_queries.png') });

    // =========================================================================
    // PART 4: Muscle Hypertrophy Primer at 360px (Card, Route Refresh, Wrap, Edit, Cache)
    // =========================================================================
    console.log('\n--- Part 4: Muscle Hypertrophy Primer Card, #/primers/muscle-hypertrophy & 360px Layout ---');
    await page.setViewportSize({ width: 360, height: 640 });
    await page.waitForTimeout(200);

    const mhCard = page.locator('#primers-grid > div', { hasText: 'Muscle Hypertrophy' });
    assert.ok(await mhCard.isVisible(), 'Muscle Hypertrophy primer card visible at 360px');
    const mhCardText = await mhCard.textContent();
    assert.ok(mhCardText.includes('4 Queries'), `Expected "4 Queries" badge on Muscle Hypertrophy card, got: ${mhCardText}`);

    await page.screenshot({ path: path.join(screenshotDir, 'mobile_primers_grid_360.png') });

    // Navigate directly via hash route and verify reload/refresh preserves #/primers/muscle-hypertrophy
    await page.goto(TEST_URL + '#/primers/muscle-hypertrophy', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#primer-detail-page', { state: 'visible', timeout: 15000 });
    await page.waitForSelector('#primer-cache-age-badge', { timeout: 10000 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#primer-detail-page', { state: 'visible', timeout: 15000 });
    await page.waitForSelector('#primer-cache-age-badge', { timeout: 10000 });

    const mhTitle = await page.locator('#primer-detail-page h2').textContent();
    assert.strictEqual(mhTitle.trim(), 'Muscle Hypertrophy', 'Refresh on #/primers/muscle-hypertrophy renders detail page');

    // Verify primerRuns cache populated for muscle-hypertrophy
    const mhCachedRun = await page.evaluate(async () => {
        return await window.repository.primerRuns.get('muscle-hypertrophy');
    });
    assert.ok(mhCachedRun && mhCachedRun.topicId === 'muscle-hypertrophy', 'muscle-hypertrophy run cached in primerRuns');

    // Expand pre-set queries and expand Q2 (contains wildcards & field tags) at 360px
    await page.click('#primer-detail-page details summary');
    await page.waitForTimeout(200);
    const mhQ2Row = page.locator('.primer-query-row[data-query-index="1"]');
    await mhQ2Row.locator('.primer-query-row-header .primer-row-toggle-btn:visible').first().click();
    await page.waitForTimeout(250);

    const mhSyntaxBox = await mhQ2Row.locator('.primer-query-syntax-display').boundingBox();
    const mhEditInput = mhQ2Row.locator('.primer-query-edit-input');
    const mhEditBox = await mhEditInput.boundingBox();
    const mhValMsg = await mhQ2Row.locator('.primer-query-validation-msg').textContent();
    assert.ok(mhValMsg.includes('Valid PubMed Boolean syntax'), `Expected valid syntax for Q2, got: ${mhValMsg}`);

    const overflowCheck = await page.evaluate(() => ({
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth
    }));
    assert.ok(overflowCheck.docScrollWidth <= overflowCheck.innerWidth, `Expected no horizontal overflow at 360px, got scrollWidth=${overflowCheck.docScrollWidth}, innerWidth=${overflowCheck.innerWidth}`);
    assert.ok(mhSyntaxBox.width <= 340 && mhEditBox.width <= 340, `Query row widgets must fit inside 360px container (got syntax=${mhSyntaxBox.width}, input=${mhEditBox.width})`);

    // Confirm query row stays editable
    const origQ2Val = await mhEditInput.inputValue();
    await mhEditInput.fill(origQ2Val + ' AND "humans"[MeSH]');
    await page.waitForTimeout(150);
    assert.ok((await mhQ2Row.locator('.primer-query-validation-msg').textContent()).includes('Valid PubMed Boolean syntax'), 'Edited Muscle Hypertrophy query validates cleanly');
    await mhQ2Row.locator('.primer-row-reset-btn').click();
    await page.waitForTimeout(150);
    assert.strictEqual(await mhEditInput.inputValue(), origQ2Val, 'Reset restores exact verbatim Q2 query');

    await page.screenshot({ path: path.join(screenshotDir, 'mobile_muscle_hypertrophy_360.png'), fullPage: false });

    console.log('\nTotal console errors:', consoleErrors.length);
    if (consoleErrors.length > 0) console.error('Console errors:', consoleErrors);
    assert.strictEqual(consoleErrors.length, 0, 'Zero console errors expected');

    await browser.close();
    console.log('\n================================================================');
    console.log('✓ All Mobile Divergence & Search Primers E2E Tests Passed!');
    console.log('================================================================');
})();
