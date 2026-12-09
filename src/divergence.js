// Contradiction / Divergence Mapping Engine (Phase 2 + Mobile Swipeable & Web Worker)
import { config, DEFAULT_OPPOSING_CONFIG, COLOR_MAPS } from './config.js';
import { repository } from './repository.js';
import { esc } from './parsers.js';
import { renderHelpButton } from './help.js';

let activeComparisonContext = null;

export function getOpposition(tagA, tagB, opposingConfig = config.DEFAULT_OPPOSING_CONFIG || DEFAULT_OPPOSING_CONFIG) {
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

export function findDivergentPairs(articles, options = {}) {
    const minSharedKeywords = options.minSharedKeywords ?? 2;
    const opposingConfig = options.opposingConfig || config.DEFAULT_OPPOSING_CONFIG || DEFAULT_OPPOSING_CONFIG;
    const maxPairs = options.maxPairs ?? (config.MAX_DIVERGENCE_PAIRS || 10);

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

// Run pairing off the main thread in a Web Worker with safe fallback
export async function findDivergentPairsAsync(articles, options = {}) {
    const cleanOptions = {
        minSharedKeywords: options.minSharedKeywords ?? 2,
        maxPairs: options.maxPairs ?? (config.MAX_DIVERGENCE_PAIRS || 10),
        opposingConfig: options.opposingConfig || config.DEFAULT_OPPOSING_CONFIG || DEFAULT_OPPOSING_CONFIG
    };

    if (typeof Worker !== 'undefined') {
        try {
            const pairs = await new Promise((resolve, reject) => {
                const worker = new Worker(new URL('./divergenceWorker.js', import.meta.url), { type: 'module' });
                const requestId = `div_${Date.now()}_${Math.random()}`;
                const timer = setTimeout(() => {
                    worker.terminate();
                    reject(new Error('Divergence worker timeout'));
                }, 3000);

                worker.onmessage = (evt) => {
                    const msg = evt.data || {};
                    if (msg.payload?.requestId !== requestId) return;
                    clearTimeout(timer);
                    worker.terminate();
                    if (msg.type === 'COMPLETE') {
                        resolve(msg.payload.pairs || []);
                    } else {
                        reject(new Error(msg.error || 'Worker error'));
                    }
                };

                worker.onerror = (err) => {
                    clearTimeout(timer);
                    worker.terminate();
                    reject(err);
                };

                worker.postMessage({
                    type: 'FIND_DIVERGENT_PAIRS',
                    payload: { requestId, articles, options: cleanOptions }
                });
            });
            return pairs;
        } catch (err) {
            console.warn('Divergence worker fallback to main thread:', err);
        }
    }
    return findDivergentPairs(articles, cleanOptions);
}

export function getConclusionBadgeIcon(tag) {
    const clean = (tag || '').toLowerCase();
    if (clean === 'positive' || clean === 'supports') return 'ph-bold ph-check-circle';
    if (clean === 'negative' || clean === 'refutes') return 'ph-bold ph-x-circle';
    if (clean.includes('null') || clean.includes('inconclusive')) return 'ph-bold ph-minus-circle';
    return 'ph-bold ph-circle-dashed';
}

export function getOppositionIcon(strength) {
    if (strength >= 1.0) return 'ph-bold ph-warning-octagon';
    if (strength >= 0.7) return 'ph-bold ph-scales';
    return 'ph-bold ph-arrows-left-right';
}

export function renderOppositionBadgeHtml(pair, extraClasses = '') {
    const isDirect = pair.oppositionStrength >= 1.0;
    const cls = isDirect
        ? 'bg-rose-100 text-rose-800 border border-rose-300'
        : 'bg-amber-100 text-amber-800 border border-amber-300';
    const iconCls = getOppositionIcon(pair.oppositionStrength);
    return `<span class="divergence-opposition-badge inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold ${cls} ${esc(extraClasses)}" aria-label="Opposition level: ${esc(pair.oppositionLabel)}">
        <i class="${iconCls}" aria-hidden="true"></i>
        <span>${esc(pair.oppositionLabel)}</span>
    </span>`;
}

export function renderConclusionTagBadgeHtml(tag, paperLabel = '') {
    const colorMaps = config.COLOR_MAPS || COLOR_MAPS;
    const color = colorMaps.conclusion[tag] || '#94a3b8';
    const iconCls = getConclusionBadgeIcon(tag);
    const ariaText = paperLabel ? `${paperLabel} conclusion: ${tag}` : `Conclusion: ${tag}`;
    return `<span class="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded" style="background:${color}20; color:${color}; border: 1px solid ${color}40;" aria-label="${esc(ariaText)}">
        <i class="${iconCls}" aria-hidden="true"></i>
        <span>${esc(tag)}</span>
    </span>`;
}

export function renderPaperDetailsHtml(paper, tag, sharedKeywords) {
    const colorMaps = config.COLOR_MAPS || COLOR_MAPS;
    const typeColor = colorMaps.conclusion[tag] || '#94a3b8';
    const iconCls = getConclusionBadgeIcon(tag);
    const sharedLower = (sharedKeywords || []).map(k => k.toLowerCase());
    const kwPills = (paper.keywordsNorm || []).map(k => {
        const isShared = sharedLower.includes(k.toLowerCase());
        return `<span class="px-2 py-0.5 rounded text-[11px] ${isShared ? 'bg-blue-100 text-blue-800 font-bold border border-blue-300' : 'bg-slate-100 text-slate-600'}">${esc(k)}</span>`;
    }).join(' ');

    return `
        <div class="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <span class="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded" style="background:${typeColor}20; color:${typeColor}; border: 1px solid ${typeColor}40;" aria-label="Conclusion type: ${esc(tag)}">
                <i class="${iconCls}" aria-hidden="true"></i>
                <span>${esc(tag)} Conclusion</span>
            </span>
            <a href="https://pubmed.ncbi.nlm.nih.gov/${esc(paper.pmid)}/" target="_blank" rel="noopener noreferrer" class="text-xs text-blue-600 hover:underline font-mono flex items-center gap-1">
                PMID: ${esc(paper.pmid)} <i class="ph ph-arrow-square-out text-sm" aria-hidden="true"></i>
            </a>
        </div>
        <h4 class="text-sm font-bold text-slate-900 leading-snug">${esc(paper.title)}</h4>
        <div class="flex items-center gap-2 flex-wrap text-[11px] text-slate-500">
            <span>${esc(paper.dateStr || paper.pubYear || '')}</span>
            <span>&middot;</span>
            <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">${esc(paper.studyType || 'Other')}</span>
            <span>&middot;</span>
            <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">${paper.sampleSize ? `n = ${paper.sampleSize}` : 'Sample: ' + esc(paper.sampleSizeBucket || 'Unknown')}</span>
            <span>&middot;</span>
            <span>${paper.citations || 0} citations</span>
        </div>
        <div class="mt-1">
            <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Conclusion Statement:</div>
            <div class="text-xs text-slate-800 bg-slate-50 p-3 rounded-lg border border-slate-200 font-medium leading-relaxed">
                ${esc(paper.conclusion || 'No explicit conclusion section found.')}
            </div>
        </div>
        ${paper.abstract && paper.abstract !== paper.conclusion ? `
        <div class="mt-1">
            <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Full Abstract:</div>
            <div class="text-xs text-slate-600 max-h-48 overflow-y-auto bg-slate-50/50 p-2.5 rounded border border-slate-100 leading-relaxed custom-scrollbar">
                ${esc(paper.abstract)}
            </div>
        </div>` : ''}
        <div class="mt-auto pt-2">
            <div class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Keywords (shared highlighted):</div>
            <div class="flex items-center gap-1 flex-wrap">${kwPills || '<span class="text-xs text-slate-400 italic">None</span>'}</div>
        </div>
    `;
}

export function openDivergenceCompareModal(pair, queryId) {
    const modal = document.getElementById('divergence-compare-modal');
    const colA = document.getElementById('modal-paper-a');
    const colB = document.getElementById('modal-paper-b');
    const banner = document.getElementById('modal-shared-keywords-banner');
    const highlightBtn = document.getElementById('modal-highlight-graph-btn');
    const closeBtn = document.getElementById('modal-close-btn');
    const track = document.getElementById('modal-papers-track');
    const segA = document.getElementById('modal-seg-a');
    const segB = document.getElementById('modal-seg-b');
    const segATag = document.getElementById('modal-seg-a-tag');
    const segBTag = document.getElementById('modal-seg-b-tag');

    if (!modal) return;
    activeComparisonContext = { pair, queryId };

    if (banner) {
        banner.innerHTML = `
            <span class="font-bold text-slate-700">Shared (${pair.sharedCount}):</span>
            ${pair.sharedKeywords.map(k => `<span class="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-semibold text-xs border border-blue-200">${esc(k)}</span>`).join(' ')}
            <span class="mx-1 text-slate-300 hidden sm:inline">|</span>
            ${renderOppositionBadgeHtml(pair)}
            ${renderHelpButton('divergence_opposition_badge')}`;
    }

    if (colA) colA.innerHTML = renderPaperDetailsHtml(pair.paperA, pair.tagA, pair.sharedKeywords);
    if (colB) colB.innerHTML = renderPaperDetailsHtml(pair.paperB, pair.tagB, pair.sharedKeywords);

    if (segATag) segATag.textContent = pair.tagA;
    if (segBTag) segBTag.textContent = pair.tagB;

    function updateSegmentedState(activeTarget) {
        if (!segA || !segB) return;
        if (activeTarget === 'a') {
            segA.setAttribute('aria-selected', 'true');
            segB.setAttribute('aria-selected', 'false');
            segA.className = 'flex-1 min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-all flex items-center justify-center gap-1.5 bg-blue-600 text-white border-blue-600 shadow-xs cursor-pointer';
            segB.className = 'flex-1 min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-all flex items-center justify-center gap-1.5 bg-slate-100 text-slate-700 border-slate-200 cursor-pointer';
        } else {
            segA.setAttribute('aria-selected', 'false');
            segB.setAttribute('aria-selected', 'true');
            segA.className = 'flex-1 min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-all flex items-center justify-center gap-1.5 bg-slate-100 text-slate-700 border-slate-200 cursor-pointer';
            segB.className = 'flex-1 min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-all flex items-center justify-center gap-1.5 bg-blue-600 text-white border-blue-600 shadow-xs cursor-pointer';
        }
    }

    if (track) {
        track.scrollLeft = 0;
        updateSegmentedState('a');

        track.onscroll = () => {
            if (window.innerWidth >= 768) return;
            const midpoint = track.clientWidth / 2;
            updateSegmentedState(track.scrollLeft >= midpoint ? 'b' : 'a');
        };
    }

    if (segA && track) {
        segA.onclick = () => {
            updateSegmentedState('a');
            track.scrollTo({ left: 0, behavior: 'smooth' });
        };
    }

    if (segB && track) {
        segB.onclick = () => {
            updateSegmentedState('b');
            const targetLeft = colB ? colB.offsetLeft : track.clientWidth;
            track.scrollTo({ left: targetLeft, behavior: 'smooth' });
        };
    }

    const closeModal = () => {
        modal.classList.add('hidden');
        document.body.classList.remove('overflow-hidden');
    };

    if (highlightBtn) {
        highlightBtn.onclick = () => {
            closeModal();
            highlightConnectingPath(queryId, pair.sharedKeywords, { pair, queryId });
        };
    }

    if (closeBtn) {
        closeBtn.onclick = closeModal;
    }

    modal.onclick = (e) => {
        if (e.target === modal) closeModal();
    };

    modal.classList.remove('hidden');
    document.body.classList.add('overflow-hidden');
}

export async function highlightConnectingPath(queryId, sharedKeywords, comparisonContext = null) {
    if (comparisonContext) {
        activeComparisonContext = comparisonContext;
    }

    if (window.switchTab) window.switchTab('graph');
    const graphQuerySelect = document.getElementById('graph-query-select');
    if (graphQuerySelect && graphQuerySelect.value !== String(queryId)) {
        graphQuerySelect.value = String(queryId);
        if (window.renderKeywordsGraph) await window.renderKeywordsGraph(queryId);
    }

    // Show "Back to comparison" chip inside graph wrapper when coming from a comparison
    const backChip = document.getElementById('graph-back-to-comparison-btn');
    if (backChip) {
        if (activeComparisonContext && activeComparisonContext.pair) {
            backChip.classList.remove('hidden');
            backChip.onclick = () => {
                backChip.classList.add('hidden');
                const ctx = activeComparisonContext;
                if (window.switchTab) window.switchTab('results');
                if (ctx && ctx.pair) {
                    openDivergenceCompareModal(ctx.pair, ctx.queryId);
                }
            };
        } else {
            backChip.classList.add('hidden');
        }
    }

    setTimeout(() => {
        const cy = window.activeCytoscape;
        if (!cy) return;

        const sharedLower = (sharedKeywords || []).map(k => k.toLowerCase().trim());
        const targetNodes = cy.nodes().filter(n => sharedLower.includes(n.data('id').toLowerCase().trim()));

        if (targetNodes.length > 0) {
            cy.elements().removeClass('highlighted dimmed');
            cy.elements().addClass('dimmed');

            const targetEdges = targetNodes.edgesWith(targetNodes);
            targetNodes.removeClass('dimmed').addClass('highlighted');
            targetEdges.removeClass('dimmed').addClass('highlighted');

            cy.fit(targetNodes, 80);
            if (window.showNotification) {
                window.showNotification(`Highlighted connecting path for ${sharedKeywords.length} shared keywords: ${sharedKeywords.join(', ')}`, 'info');
            }
        } else {
            if (window.showNotification) {
                window.showNotification(`Shared keywords not in current graph view (check Top Keywords cap slider).`, 'warning');
            }
        }
    }, 150);
}

export async function renderDivergencePanel(card, queryId, currentN = 2, page = 1, mobileVisibleCount = null) {
    const body = card.querySelector('.divergence-body');
    const badge = card.querySelector('.divergence-badge');
    const badgeText = card.querySelector('.divergence-badge-text');
    if (!body) return;

    const articles = await repository.articles.getByQueryId(queryId);
    const cap = config.MAX_DIVERGENCE_PAIRS || 10;
    const pairs = await findDivergentPairsAsync(articles, { minSharedKeywords: currentN, maxPairs: cap });

    if (badge) {
        const label = `${pairs.length} pair${pairs.length === 1 ? '' : 's'}`;
        if (badgeText) badgeText.textContent = label;
        else badge.textContent = label;
        badge.setAttribute('aria-label', `${pairs.length} contradictory paper pairs found`);
        if (pairs.length > 0) {
            badge.className = 'divergence-badge px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap flex-shrink-0';
        } else {
            badge.className = 'divergence-badge px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap flex-shrink-0';
        }
    }

    if (pairs.length === 0) {
        body.innerHTML = `
            <div class="p-4 bg-white border border-slate-200 rounded-lg text-center text-xs text-slate-500">
                <i class="ph ph-check-circle text-2xl text-emerald-500 mb-1 inline-block" aria-hidden="true"></i>
                <p class="font-medium text-slate-700">No contradictory paper pairs found</p>
                <p class="text-[11px] text-slate-400 mt-0.5">No pairs in this query result set share at least ${currentN} keyword${currentN === 1 ? '' : 's'} with opposing conclusion tags.</p>
            </div>`;
        return;
    }

    const pageSize = config.DIVERGENCE_PAGE_SIZE || 5;
    const isMobile = typeof window !== 'undefined' && window.innerWidth < (config.MOBILE_BREAKPOINT || 768);
    const totalPages = Math.ceil(pairs.length / pageSize);
    const currentPage = Math.max(1, Math.min(page, totalPages));

    let displayedPairs;
    let startIndex = 0;
    let effectiveVisibleCount = pageSize;

    if (isMobile) {
        effectiveVisibleCount = Math.min(pairs.length, mobileVisibleCount || pageSize);
        displayedPairs = pairs.slice(0, effectiveVisibleCount);
        startIndex = 0;
    } else {
        startIndex = (currentPage - 1) * pageSize;
        displayedPairs = pairs.slice(startIndex, currentPage * pageSize);
    }

    let html = '<div class="flex flex-col gap-2.5">';

    displayedPairs.forEach((pair, localIdx) => {
        const globalIdx = startIndex + localIdx;

        html += `
        <div class="divergence-item border border-slate-200 bg-white hover:border-blue-300 rounded-lg p-3 shadow-xs flex flex-col gap-2 transition-all cursor-pointer active:scale-[0.99]" data-pair-idx="${globalIdx}" role="button" tabindex="0" aria-label="Compare Paper A (${esc(pair.tagA)}) vs Paper B (${esc(pair.tagB)}), ${pair.sharedCount} shared keywords">
            <div class="flex items-center justify-between gap-2 flex-wrap text-xs">
                <div class="flex items-center gap-1.5 flex-wrap" aria-label="Shared keywords (${pair.sharedCount}): ${esc(pair.sharedKeywords.join(', '))}">
                    <span class="text-[11px] font-bold uppercase tracking-wider text-slate-500"><i class="ph ph-tag" aria-hidden="true"></i> Shared (${pair.sharedCount}):</span>
                    ${pair.sharedKeywords.map(k => `<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium text-[11px] border border-slate-200">${esc(k)}</span>`).join('')}
                </div>
                <div class="flex items-center gap-1.5 flex-wrap">
                    ${renderOppositionBadgeHtml(pair)}
                    ${renderHelpButton('divergence_opposition_badge')}
                    <button type="button" class="divergence-compare-btn min-h-[36px] sm:min-h-0 px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-md font-medium text-xs flex items-center gap-1 transition-colors cursor-pointer" data-global-idx="${globalIdx}">
                        <i class="ph ph-columns" aria-hidden="true"></i> <span>Side-by-Side</span>
                    </button>
                    <button type="button" class="divergence-graph-btn min-h-[36px] sm:min-h-0 px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-md font-medium text-xs flex items-center gap-1 transition-colors cursor-pointer" data-global-idx="${globalIdx}">
                        <i class="ph ph-graph" aria-hidden="true"></i> <span>View in Graph</span>
                    </button>
                </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-1 border-t border-slate-100">
                <!-- Paper A -->
                <div class="p-2.5 rounded bg-slate-50/60 border border-slate-100 flex flex-col gap-1">
                    <div class="flex items-center justify-between gap-2">
                        <div class="flex items-center gap-1.5">
                            <span class="text-[10px] font-extrabold text-slate-400 uppercase">Paper A</span>
                            ${renderConclusionTagBadgeHtml(pair.tagA, 'Paper A')}
                        </div>
                        <span class="text-[11px] text-slate-400">PMID: <a href="https://pubmed.ncbi.nlm.nih.gov/${esc(pair.paperA.pmid)}/" target="_blank" rel="noopener noreferrer" class="text-blue-600 hover:underline font-mono">${esc(pair.paperA.pmid)}</a> &middot; ${esc(pair.paperA.pubYear || 'Unknown')}</span>
                    </div>
                    <h5 class="font-semibold text-slate-800 line-clamp-2">${esc(pair.paperA.title)}</h5>
                    <p class="text-[11px] text-slate-500 italic line-clamp-2 mt-auto">"${esc(pair.paperA.conclusion || pair.paperA.abstract || '')}"</p>
                </div>

                <!-- Paper B -->
                <div class="p-2.5 rounded bg-slate-50/60 border border-slate-100 flex flex-col gap-1">
                    <div class="flex items-center justify-between gap-2">
                        <div class="flex items-center gap-1.5">
                            <span class="text-[10px] font-extrabold text-slate-400 uppercase">Paper B</span>
                            ${renderConclusionTagBadgeHtml(pair.tagB, 'Paper B')}
                        </div>
                        <span class="text-[11px] text-slate-400">PMID: <a href="https://pubmed.ncbi.nlm.nih.gov/${esc(pair.paperB.pmid)}/" target="_blank" rel="noopener noreferrer" class="text-blue-600 hover:underline font-mono">${esc(pair.paperB.pmid)}</a> &middot; ${esc(pair.paperB.pubYear || 'Unknown')}</span>
                    </div>
                    <h5 class="font-semibold text-slate-800 line-clamp-2">${esc(pair.paperB.title)}</h5>
                    <p class="text-[11px] text-slate-500 italic line-clamp-2 mt-auto">"${esc(pair.paperB.conclusion || pair.paperB.abstract || '')}"</p>
                </div>
            </div>
        </div>`;
    });

    html += '</div>';

    if (isMobile) {
        if (pairs.length > effectiveVisibleCount) {
            html += `
            <div class="pt-2 flex flex-col items-center gap-1.5 border-t border-slate-200">
                <button type="button" class="divergence-load-more-btn w-full min-h-[44px] px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer">
                    <i class="ph-bold ph-plus-circle text-blue-600" aria-hidden="true"></i>
                    <span>Load more (${pairs.length - effectiveVisibleCount} remaining, cap ${cap})</span>
                </button>
                <span class="text-[11px] text-slate-500">Showing ${effectiveVisibleCount} of ${pairs.length} pairs (max ${cap})</span>
            </div>`;
        } else if (pairs.length > 0) {
            html += `
            <div class="pt-1.5 text-center text-[11px] text-slate-400">
                Showing all ${pairs.length} divergent pair${pairs.length === 1 ? '' : 's'} (cap ${cap})
            </div>`;
        }
    } else if (totalPages > 1) {
        html += `
        <div class="flex items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-200">
            <span class="text-[11px]">Showing ${(currentPage - 1) * pageSize + 1}&ndash;${Math.min(currentPage * pageSize, pairs.length)} of ${pairs.length} divergent pairs</span>
            <div class="flex items-center gap-1.5">
                <button type="button" class="divergence-prev-btn px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer" ${currentPage === 1 ? 'disabled' : ''}>Previous</button>
                <span class="font-medium px-1">Page ${currentPage} of ${totalPages}</span>
                <button type="button" class="divergence-next-btn px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer" ${currentPage === totalPages ? 'disabled' : ''}>Next</button>
            </div>
        </div>`;
    }

    body.innerHTML = html;

    // Clicking card opens Side-by-Side comparison
    body.querySelectorAll('.divergence-item').forEach(itemEl => {
        itemEl.addEventListener('click', (e) => {
            if (e.target.closest('a, .help-popover-btn, .divergence-graph-btn, .divergence-compare-btn')) return;
            const idx = parseInt(itemEl.dataset.pairIdx, 10);
            if (pairs[idx]) {
                openDivergenceCompareModal(pairs[idx], queryId);
            }
        });
        itemEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                if (e.target.closest('a, button')) return;
                e.preventDefault();
                const idx = parseInt(itemEl.dataset.pairIdx, 10);
                if (pairs[idx]) openDivergenceCompareModal(pairs[idx], queryId);
            }
        });
    });

    body.querySelectorAll('.divergence-compare-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const idx = parseInt(btn.dataset.globalIdx, 10);
            if (pairs[idx]) {
                openDivergenceCompareModal(pairs[idx], queryId);
            }
        });
    });

    body.querySelectorAll('.divergence-graph-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const idx = parseInt(btn.dataset.globalIdx, 10);
            if (pairs[idx]) {
                highlightConnectingPath(queryId, pairs[idx].sharedKeywords, { pair: pairs[idx], queryId });
            }
        });
    });

    const loadMoreBtn = body.querySelector('.divergence-load-more-btn');
    if (loadMoreBtn) {
        loadMoreBtn.addEventListener('click', () => {
            renderDivergencePanel(card, queryId, currentN, 1, effectiveVisibleCount + pageSize);
        });
    }

    const prevBtn = body.querySelector('.divergence-prev-btn');
    if (prevBtn) {
        prevBtn.addEventListener('click', () => {
            renderDivergencePanel(card, queryId, currentN, currentPage - 1);
        });
    }

    const nextBtn = body.querySelector('.divergence-next-btn');
    if (nextBtn) {
        nextBtn.addEventListener('click', () => {
            renderDivergencePanel(card, queryId, currentN, currentPage + 1);
        });
    }
}

export function initDivergencePanelForCard(card, queryId) {
    const nSelect = card.querySelector('.divergence-n-select');
    const nDecBtn = card.querySelector('.divergence-n-dec');
    const nIncBtn = card.querySelector('.divergence-n-inc');
    const nValEl = card.querySelector('.divergence-n-val');
    const toggleBtn = card.querySelector('.divergence-toggle-btn');
    const body = card.querySelector('.divergence-body');

    const minN = config.DIVERGENCE_MIN_N || 1;
    const maxN = config.DIVERGENCE_MAX_N || 5;
    let currentN = 2;
    let currentPage = 1;

    function syncNUI(val) {
        currentN = Math.max(minN, Math.min(maxN, val));
        currentPage = 1;
        if (nValEl) nValEl.textContent = String(currentN);
        if (nSelect) nSelect.value = String(currentN);
        if (nDecBtn) nDecBtn.disabled = currentN <= minN;
        if (nIncBtn) nIncBtn.disabled = currentN >= maxN;
        renderDivergencePanel(card, queryId, currentN, currentPage);
    }

    if (nDecBtn) {
        nDecBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (currentN > minN) syncNUI(currentN - 1);
        });
    }

    if (nIncBtn) {
        nIncBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (currentN < maxN) syncNUI(currentN + 1);
        });
    }

    if (nSelect) {
        nSelect.addEventListener('change', () => {
            const parsed = parseInt(nSelect.value, 10) || 2;
            syncNUI(parsed);
        });
    }

    if (toggleBtn && body) {
        toggleBtn.addEventListener('click', () => {
            const isHidden = body.classList.toggle('hidden');
            toggleBtn.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
            const caret = toggleBtn.querySelector('.divergence-caret') || toggleBtn.querySelector('i');
            if (caret) {
                caret.style.transform = isHidden ? 'rotate(-90deg)' : 'rotate(0deg)';
            }
        });
    }

    // Initialize button disabled states without redundant double-render
    if (nValEl) nValEl.textContent = String(currentN);
    if (nDecBtn) nDecBtn.disabled = currentN <= minN;
    if (nIncBtn) nIncBtn.disabled = currentN >= maxN;

    renderDivergencePanel(card, queryId, currentN, currentPage);
}

if (typeof window !== 'undefined') {
    window.getOpposition = getOpposition;
    window.findDivergentPairs = findDivergentPairs;
    window.findDivergentPairsAsync = findDivergentPairsAsync;
    window.renderPaperDetailsHtml = renderPaperDetailsHtml;
    window.openDivergenceCompareModal = openDivergenceCompareModal;
    window.highlightConnectingPath = highlightConnectingPath;
    window.renderDivergencePanel = renderDivergencePanel;
    window.initDivergencePanelForCard = initDivergencePanelForCard;
}
