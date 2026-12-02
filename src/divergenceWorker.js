// Web Worker for off-main-thread Contradiction / Divergence Pairing
// Ground Rule 3: Heavy pairwise analysis runs off the UI thread.

const FALLBACK_OPPOSING_CONFIG = [
    { tags: ['Positive', 'Negative'], strength: 1.0, label: 'Direct Opposition (Positive vs. Negative)' },
    { tags: ['Positive', 'Null-Inconclusive'], strength: 0.7, label: 'Positive vs. Null/Inconclusive' },
    { tags: ['Negative', 'Null-Inconclusive'], strength: 0.6, label: 'Negative vs. Null/Inconclusive' },
    { tags: ['Supports', 'Refutes'], strength: 1.0, label: 'Supports vs. Refutes' }
];

function getOpposition(tagA, tagB, opposingConfig = FALLBACK_OPPOSING_CONFIG) {
    if (!tagA || !tagB || tagA === 'None' || tagB === 'None') {
        return { isOpposing: false, strength: 0, label: '' };
    }
    const cleanA = tagA.trim().toLowerCase();
    const cleanB = tagB.trim().toLowerCase();
    if (cleanA === cleanB) {
        return { isOpposing: false, strength: 0, label: '' };
    }

    for (const rule of opposingConfig) {
        const r0 = rule.tags[0].trim().toLowerCase();
        const r1 = rule.tags[1].trim().toLowerCase();
        if ((cleanA === r0 && cleanB === r1) || (cleanA === r1 && cleanB === r0)) {
            return {
                isOpposing: true,
                strength: rule.strength || 1.0,
                label: rule.label || `${rule.tags[0]} vs ${rule.tags[1]}`
            };
        }
    }
    return { isOpposing: false, strength: 0, label: '' };
}

function findDivergentPairsInWorker(articles, options = {}) {
    const minSharedKeywords = options.minSharedKeywords ?? 2;
    const opposingConfig = options.opposingConfig || FALLBACK_OPPOSING_CONFIG;
    const maxPairs = options.maxPairs ?? 10;

    if (!articles || articles.length < 2) return [];

    const pairs = [];

    for (let i = 0; i < articles.length; i++) {
        const a = articles[i];
        if (!a.conclusionType || a.conclusionType === 'None') continue;

        const kwsA = new Set((a.keywordsNorm || []).map(k => k.trim().toLowerCase()).filter(Boolean));
        if (kwsA.size === 0) continue;

        for (let j = i + 1; j < articles.length; j++) {
            const b = articles[j];
            if (!b.conclusionType || b.conclusionType === 'None') continue;

            const opposition = getOpposition(a.conclusionType, b.conclusionType, opposingConfig);
            if (!opposition.isOpposing) continue;

            const kwsB = (b.keywordsNorm || []).map(k => k.trim().toLowerCase()).filter(Boolean);
            const shared = [];
            const seen = new Set();
            for (const k of kwsB) {
                if (kwsA.has(k) && !seen.has(k)) {
                    shared.push(k);
                    seen.add(k);
                }
            }

            if (shared.length >= minSharedKeywords) {
                shared.sort();
                pairs.push({
                    paperA: a,
                    paperB: b,
                    sharedKeywords: shared,
                    sharedCount: shared.length,
                    tagA: a.conclusionType,
                    tagB: b.conclusionType,
                    oppositionStrength: opposition.strength,
                    oppositionLabel: opposition.label,
                    score: shared.length * 10 + opposition.strength
                });
            }
        }
    }

    pairs.sort((p1, p2) => {
        if (p2.sharedCount !== p1.sharedCount) {
            return p2.sharedCount - p1.sharedCount;
        }
        return p2.oppositionStrength - p1.oppositionStrength;
    });

    return pairs.slice(0, maxPairs);
}

self.onmessage = function (evt) {
    const { type, payload } = evt.data || {};
    if (type !== 'FIND_DIVERGENT_PAIRS' || !payload) return;

    const { requestId, articles, options } = payload;
    try {
        const pairs = findDivergentPairsInWorker(articles, options);
        self.postMessage({
            type: 'COMPLETE',
            payload: { requestId, pairs }
        });
    } catch (err) {
        self.postMessage({
            type: 'ERROR',
            payload: { requestId },
            error: err.message || 'Divergence pairing worker failed'
        });
    }
};
