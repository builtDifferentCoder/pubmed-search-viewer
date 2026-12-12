const assert = require('assert');
const fs = require('fs');
const path = require('path');

(async () => {
    console.log('====================================================');
    console.log('Unit Tests: Boolean Validation, Syntax Highlight & Primers JSON');
    console.log('====================================================');

    const { validateBooleanQuery, highlightBooleanSyntax } = await import('../src/parsers.js');
    const { esearchPmids } = await import('../src/ncbi.js');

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

    // 5. Muscle Hypertrophy primer verbatim queries, field tags, wildcards, and NCBI encoding roundtrip
    console.log('\nTest 5: Muscle Hypertrophy verbatim queries, field-tag highlighting & NCBI encoding roundtrip');
    const expectedMuscleHypertrophy = [
        {
            note: 'Ergogenic Supplements for Muscle Hypertrophy',
            q: '("Dietary Supplements"[MeSH] OR "creatine"[tiab] OR "beta-hydroxy-beta-methylbutyrate"[tiab] OR "HMB"[tiab] OR "protein supplementation"[tiab] OR "essential amino acids"[tiab] OR "leucine"[tiab] OR "omega-3"[tiab] OR "citrulline"[tiab]) AND ("Hypertrophy"[MeSH] OR "muscle hypertrophy"[tiab] OR "lean body mass"[tiab] OR "muscle mass"[tiab] OR "cross-sectional area"[tiab]) AND ("Resistance Training"[MeSH] OR "resistance training"[tiab]) AND ("significantly increased"[tiab] OR "enhanced"[tiab] OR "greater gains"[tiab] OR "effective"[tiab]) AND ("Randomized Controlled Trial"[pt] OR "Meta-Analysis"[pt] OR "Systematic Review"[pt])'
        },
        {
            note: 'Thermal, Frequency and Sports Medicine Adjuvants',
            q: '("Hyperthermia, Induced"[MeSH] OR "heat therapy"[tiab] OR "sauna"[tiab] OR "photobiomodulation"[tiab] OR "low-level light therapy"[tiab] OR "Electric Stimulation Therapy"[MeSH] OR "neuromuscular electrical stimulation"[tiab] OR "whole-body vibration"[tiab] OR "Blood Flow Restriction Therapy"[MeSH] OR "blood flow restriction"[tiab]) AND ("muscle hypertrophy"[tiab] OR "skeletal muscle"[tiab] OR "muscle mass"[tiab] OR "muscle thickness"[tiab] OR "protein synthesis"[tiab]) AND ("enhanc*"[tiab] OR "increas*"[tiab] OR "promot*"[tiab] OR "improv*"[tiab] OR "attenuat* atrophy"[tiab]) AND ("Clinical Trial"[pt] OR "Randomized Controlled Trial"[pt] OR "Systematic Review"[pt] OR "Meta-Analysis"[pt])'
        },
        {
            note: 'Advanced Resistance Training Techniques for Hypertrophy',
            q: '("Resistance Training"[MeSH] OR "resistance training"[tiab]) AND ("lengthened partials"[tiab] OR "long muscle length"[tiab] OR "stretch-mediated"[tiab] OR "eccentric overload"[tiab] OR "drop set*"[tiab] OR "rest-pause"[tiab] OR "cluster set*"[tiab] OR "training volume"[tiab] OR "training frequency"[tiab] OR "time under tension"[tiab]) AND ("muscle hypertrophy"[tiab] OR "muscle thickness"[tiab] OR "cross-sectional area"[tiab] OR "hypertrophic"[tiab]) AND ("superior"[tiab] OR "greater"[tiab] OR "significantly"[tiab] OR "effective"[tiab] OR "optimal"[tiab]) AND ("Randomized Controlled Trial"[pt] OR "Meta-Analysis"[pt] OR "Systematic Review"[pt])'
        },
        {
            note: 'Mind-Body Techniques for Cortisol, Mood & Motivation',
            q: '("Mind-Body Therapies"[MeSH] OR "Meditation"[MeSH] OR "mindfulness"[tiab] OR "breathwork"[tiab] OR "slow breathing"[tiab] OR "progressive muscle relaxation"[tiab] OR "heart rate variability biofeedback"[tiab] OR "guided imagery"[tiab]) AND ("Hydrocortisone"[MeSH] OR "cortisol"[tiab]) AND ("mood"[tiab] OR "positive affect"[tiab] OR "motivation"[tiab] OR "stress resilience"[tiab] OR "well-being"[tiab]) AND ("reduced"[tiab] OR "decreased"[tiab] OR "lowered"[tiab] OR "improved"[tiab] OR "enhanced"[tiab]) AND ("Randomized Controlled Trial"[pt] OR "Meta-Analysis"[pt] OR "Systematic Review"[pt])'
        }
    ];

    const mhTopic = primerTopics.find(t => t.id === 'muscle-hypertrophy');
    assert.ok(mhTopic, 'muscle-hypertrophy topic must exist in src/primers.json');
    assert.strictEqual(mhTopic.title, 'Muscle Hypertrophy');
    assert.strictEqual(
        mhTopic.description,
        'Evidence on supplements, adjuvant therapies, training techniques, and mind-body methods for building muscle.'
    );
    assert.strictEqual(mhTopic.queries.length, 4, 'muscle-hypertrophy must have exactly 4 queries');

    const capturedRequests = [];
    const origFetch = global.fetch;
    global.fetch = async (url, opts = {}) => {
        capturedRequests.push({ url, method: opts.method || 'GET', body: opts.body || '' });
        return {
            ok: true,
            status: 200,
            json: async () => ({ esearchresult: { idlist: ['12345'], count: '1' } })
        };
    };

    try {
        for (let idx = 0; idx < expectedMuscleHypertrophy.length; idx++) {
            const expected = expectedMuscleHypertrophy[idx];
            const actual = mhTopic.queries[idx];
            assert.strictEqual(actual.note, expected.note, `Q${idx + 1} note mismatch`);
            assert.strictEqual(actual.q, expected.q, `Q${idx + 1} verbatim q mismatch`);

            const validation = validateBooleanQuery(actual.q);
            assert.strictEqual(validation.valid, true, `Muscle Hypertrophy Q${idx + 1} failed validation: ${validation.errors.join('; ')}`);

            const hl = highlightBooleanSyntax(actual.q);
            assert.ok(hl.includes('[MeSH]</span>') || hl.includes('[tiab]</span>'), `Field tags styled for Q${idx + 1}`);
            if (actual.q.includes('*')) {
                assert.ok(hl.includes('>*</span>'), `Wildcard * styled for Q${idx + 1}`);
            }

            // Encode / decode roundtrip check + POST transport check via esearchPmids
            const encodedDirect = encodeURIComponent(actual.q);
            assert.strictEqual(decodeURIComponent(encodedDirect), actual.q, `Q${idx + 1} encodeURIComponent roundtrip mismatch`);

            await esearchPmids(actual.q, 0, false);
            const req = capturedRequests[capturedRequests.length - 1];
            assert.strictEqual(req.method, 'POST', `Long Muscle Hypertrophy Q${idx + 1} must switch to POST`);
            const decodedPostTerm = new URLSearchParams(req.body).get('term');
            assert.strictEqual(decodedPostTerm, actual.q, `Q${idx + 1} POST body term must decode back identically`);
        }
    } finally {
        global.fetch = origFetch;
    }
    console.log('  ✓ Verified muscle-hypertrophy verbatim queries, validator, highlighter, and POST encoding roundtrip');

    console.log('\n====================================================');
    console.log('✓ All Boolean Validation & Primers JSON unit tests passed!');
    console.log('====================================================');
})();
