const assert = require('assert');
const fs = require('fs');
const path = require('path');

(async () => {
    console.log('====================================================');
    console.log('Unit Tests: Boolean Validation, Syntax Highlight & Primers JSON');
    console.log('====================================================');

    const { validateBooleanQuery, highlightBooleanSyntax } = await import('../src/parsers.js');

    // 1. Verify primers.json structure
    console.log('\nTest 1: Verify src/primers.json schema & integrity');
    const primersPath = path.join(__dirname, '../src/primers.json');
    assert.ok(fs.existsSync(primersPath), 'src/primers.json must exist');
    const primerTopics = JSON.parse(fs.readFileSync(primersPath, 'utf8'));
    assert.ok(Array.isArray(primerTopics) && primerTopics.length >= 2, 'primerTopics must contain at least 2 topics');
    primerTopics.forEach(topic => {
        assert.ok(typeof topic.id === 'string' && topic.id.length > 0, 'Topic id required');
        assert.ok(typeof topic.title === 'string' && topic.title.length > 0, 'Topic title required');
        assert.ok(typeof topic.description === 'string' && topic.description.length > 0, 'Topic description required');
        assert.ok(Array.isArray(topic.queries) && topic.queries.length > 0, `Topic ${topic.id} must have queries`);
        topic.queries.forEach((qObj, idx) => {
            assert.ok(typeof qObj.q === 'string' && qObj.q.length > 0, `${topic.id} Q${idx + 1} missing q`);
            assert.ok(typeof qObj.note === 'string' && qObj.note.length > 0, `${topic.id} Q${idx + 1} missing note`);
            const v = validateBooleanQuery(qObj.q);
            assert.strictEqual(v.valid, true, `Preset query "${qObj.q}" must pass validation: ${v.errors.join('; ')}`);
        });
    });
    console.log(`  ✓ Verified ${primerTopics.length} primer topics and all preset Boolean queries`);

    // 2. Valid Boolean queries
    console.log('\nTest 2: Valid Boolean queries');
    const validQueries = [
        'allulose',
        'allulose diet',
        '"caloric restriction"',
        '("Caloric restriction" OR "intermittent fasting") AND ("longevity" OR "healthspan")',
        '("Vitamin D" OR "Zinc") AND "testosterone" NOT "prostate"',
        '((A OR B) AND (C OR D)) NOT E',
        '"vitamin and zinc" AND "absorption"', // lowercase 'and' inside quotes is valid phrase text!
        '"not applicable" OR "control"',
        'metformin AND (aging OR longevity)'
    ];

    validQueries.forEach(q => {
        const res = validateBooleanQuery(q);
        assert.strictEqual(res.valid, true, `Expected VALID for: ${q}, got errors: ${res.errors.join('; ')}`);
        assert.strictEqual(res.errors.length, 0);
    });
    console.log(`  ✓ Passed all ${validQueries.length} valid query cases`);

    // 3. Invalid Boolean queries
    console.log('\nTest 3: Invalid Boolean queries & clear inline error messages');
    const invalidCases = [
        { q: '', expectMatch: /empty/i, desc: 'Empty string' },
        { q: '   ', expectMatch: /empty/i, desc: 'Whitespace only' },
        { q: '"caloric restriction', expectMatch: /unclosed quotation/i, desc: 'Unclosed opening quote' },
        { q: 'allulose AND "diet', expectMatch: /unclosed quotation/i, desc: 'Unclosed trailing quote' },
        { q: '""', expectMatch: /empty quotation/i, desc: 'Empty quotes' },
        { q: '("longevity" OR "healthspan"', expectMatch: /unbalanced parentheses|unclosed opening/i, desc: 'Unclosed opening parenthesis' },
        { q: '"longevity" OR "healthspan")', expectMatch: /unexpected closing parenthesis/i, desc: 'Unmatched closing parenthesis' },
        { q: ')(', expectMatch: /closing parenthesis/i, desc: 'Reversed parentheses' },
        { q: 'allulose and diet', expectMatch: /UPPERCASE \(AND\)/i, desc: 'Lowercase and operator' },
        { q: '"longevity" or "healthspan"', expectMatch: /UPPERCASE \(OR\)/i, desc: 'Lowercase or operator' },
        { q: 'ketosis not fasting', expectMatch: /UPPERCASE \(NOT\)/i, desc: 'Lowercase not operator' },
        { q: 'allulose And diet', expectMatch: /UPPERCASE \(AND\)/i, desc: 'Mixed-case And operator' },
        { q: 'allulose AND ()', expectMatch: /empty parentheses group/i, desc: 'Empty group ()' },
        { q: '("allulose" OR (   ))', expectMatch: /empty parentheses group/i, desc: 'Whitespace-only group (   )' },
        { q: 'AND allulose', expectMatch: /requires a term before/i, desc: 'Leading operator AND' },
        { q: 'allulose OR', expectMatch: /missing a term after/i, desc: 'Trailing operator OR' },
        { q: 'allulose AND OR diet', expectMatch: /consecutive operators/i, desc: 'Consecutive operators AND OR' }
    ];

    invalidCases.forEach(tc => {
        const res = validateBooleanQuery(tc.q);
        assert.strictEqual(res.valid, false, `Expected INVALID for [${tc.desc}]: "${tc.q}"`);
        assert.ok(res.errors.length > 0, `Expected error message for [${tc.desc}]`);
        const combined = res.errors.join(' ');
        assert.ok(tc.expectMatch.test(combined), `Expected error for [${tc.desc}] to match ${tc.expectMatch}, got "${combined}"`);
    });
    console.log(`  ✓ Passed all ${invalidCases.length} invalid query cases with clear error messages`);

    // 4. Syntax highlighting safety & coloring spans
    console.log('\nTest 4: Syntax highlighting & XSS escaping');
    const highlighted = highlightBooleanSyntax('("A" OR "B") AND <script> NOT "C"');
    assert.ok(highlighted.includes('OR</span>'), 'OR highlighted');
    assert.ok(highlighted.includes('AND</span>'), 'AND highlighted');
    assert.ok(highlighted.includes('NOT</span>'), 'NOT highlighted');
    assert.ok(highlighted.includes('&lt;script&gt;'), 'HTML tags safely escaped');
    assert.ok(!highlighted.includes('<script>'), 'No raw script tag injected');
    console.log('  ✓ Syntax highlighting & XSS escaping verified');

    console.log('\n====================================================');
    console.log('✓ All Boolean Validation & Primers JSON unit tests passed!');
    console.log('====================================================');
})();
