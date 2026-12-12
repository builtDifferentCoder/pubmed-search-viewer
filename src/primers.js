// Search Primers Multi-Query Orchestration, Hash Routing, Live Validation & Caching
import { config } from './config.js';
import { repository } from './repository.js';
import { esearchPmids, hydrate } from './ncbi.js';
import { esc, validateBooleanQuery, highlightBooleanSyntax } from './parsers.js';
import { renderHelpButton } from './help.js';
import { isOnline, syncOfflineUI } from './offline.js';
import PRIMER_TOPICS from './primers.json';

export { PRIMER_TOPICS };

export let currentPrimerTopicId = null;

export function formatCacheAge(timestamp, now = Date.now()) {
    if (!timestamp || isNaN(timestamp)) return 'Freshly fetched';
    const diffMs = Math.max(0, now - timestamp);
    const mins = Math.floor(diffMs / 60000);
    const hours = Math.floor(diffMs / 3600000);
    const days = Math.floor(diffMs / 86400000);

    if (mins < 1) return 'Updated just now';
    if (mins < 60) return `Updated ${mins}m ago`;
    if (hours < 24) return `Updated ${hours}h ago`;
    return `Updated ${days}d ago`;
}

export async function saveToMyQueries(queryStr, topicId = '', label = '') {
    const cleanQ = String(queryStr || '').trim();
    const validation = validateBooleanQuery(cleanQ);
    if (!validation.valid) {
        throw new Error(validation.errors[0] || 'Invalid Boolean query');
    }
    return await repository.savedPrimerQueries.save({
        topicId: topicId || 'custom',
        title: label || cleanQ.slice(0, 48),
        q: cleanQ
    });
}

export async function deleteSavedQuery(id) {
    await repository.savedPrimerQueries.delete(id);
}

export async function executePrimerQueryString(queryStr, disableButtons = []) {
    const searchInput = document.getElementById('search-input');
    const cleanQ = String(queryStr || '').trim();
    const validation = validateBooleanQuery(cleanQ);
    if (!validation.valid) {
        if (window.showNotification) {
            window.showNotification(`Invalid Boolean query: ${validation.errors[0]}`, 'error');
        }
        return false;
    }

    disableButtons.forEach(b => { if (b) b.disabled = true; });
    if (searchInput) searchInput.value = cleanQ;
    if (window.showLoading) window.showLoading(`Searching PubMed for "${cleanQ}"...`);

    try {
        const success = window.performSearch ? await window.performSearch(cleanQ, { switchTabOnSuccess: true }) : false;
        if (success) {
            window.location.hash = '#/';
        }
        return success;
    } catch (err) {
        console.error('Primer query search execution error:', err);
        if (window.showNotification) window.showNotification(`Search error: ${err.message}`, 'error');
        return false;
    } finally {
        disableButtons.forEach(b => { if (b) b.disabled = false; });
        if (window.hideLoading) window.hideLoading();
    }
}

export async function fetchPrimerArticles(topic, bypassCache = false) {
    let staleOrFreshCached = null;
    try {
        staleOrFreshCached = await repository.primerRuns.get(topic.id);
    } catch (e) {
        console.warn('Error reading primer cache:', e);
    }

    if (!bypassCache && staleOrFreshCached && (Date.now() - staleOrFreshCached.timestamp) < config.PRIMER_CACHE_TTL_MS) {
        return { ...staleOrFreshCached, isCached: true };
    }

    if (!isOnline()) {
        if (!bypassCache && staleOrFreshCached) {
            return { ...staleOrFreshCached, isCached: true, offlineStale: true };
        }
        throw new Error('Needs internet: live PubMed primer queries require internet connectivity.');
    }

    const pmidMap = new Map();
    const queryHitCounts = [];
    const queries = topic.queries;

    for (let i = 0; i < queries.length; i++) {
        const qObj = queries[i];
        const qNum = i + 1;
        const label = `Q${qNum}`;

        const loadingEl = document.getElementById('primer-loading-msg');
        if (loadingEl) {
            loadingEl.textContent = `Running query ${qNum} of ${queries.length}: ${label}...`;
        }

        if (i > 0) {
            await new Promise(r => setTimeout(r, config.PRIMER_REQUEST_GAP_MS));
        }

        const { pmids, totalCount } = await esearchPmids(qObj.q, config.PRIMER_MAX_PER_QUERY, true);
        queryHitCounts.push({
            label,
            q: qObj.q,
            note: qObj.note,
            count: totalCount,
            returned: pmids.length
        });

        pmids.forEach(pmid => {
            if (!pmidMap.has(pmid)) {
                pmidMap.set(pmid, []);
            }
            pmidMap.get(pmid).push({ label, note: qObj.note, index: qNum });
        });
    }

    const unionPmids = Array.from(pmidMap.keys());
    let articles = [];

    if (unionPmids.length > 0) {
        const loadingEl = document.getElementById('primer-loading-msg');
        if (loadingEl) {
            loadingEl.textContent = `Hydrating ${unionPmids.length} unique articles via NCBI E-utilities...`;
        }

        articles = await hydrate(unionPmids, true);
        articles.forEach(art => {
            art.matchedQueries = pmidMap.get(art.pmid) || [];
        });

        articles.sort((a, b) => {
            const matchDiff = (b.matchedQueries?.length || 0) - (a.matchedQueries?.length || 0);
            if (matchDiff !== 0) return matchDiff;
            return (b.citations || 0) - (a.citations || 0);
        });
    }

    const runRecord = {
        topicId: topic.id,
        timestamp: Date.now(),
        articles,
        queryHitCounts,
        totalCount: unionPmids.length
    };

    try {
        await repository.primerRuns.put(runRecord);
    } catch (e) {
        console.warn('Failed to cache primer run:', e);
        if (e?.code === 'QUOTA_EXCEEDED' && window.showNotification) {
            window.showNotification(e.message, 'error');
        }
    }

    return { ...runRecord, isCached: false };
}

export async function renderMyQueriesSection() {
    const container = document.getElementById('my-queries-container');
    if (!container) return;

    let saved = [];
    try {
        saved = await repository.savedPrimerQueries.list();
    } catch (e) {
        console.warn('Failed to load savedPrimerQueries:', e);
    }

    if (!saved || saved.length === 0) {
        container.classList.add('hidden');
        container.innerHTML = '';
        return;
    }

    container.classList.remove('hidden');
    container.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-xl p-5 shadow-sm flex flex-col gap-3">
            <div class="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div class="flex items-center gap-2">
                    <span class="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center text-sm font-bold">
                        <i class="ph-fill ph-bookmark-simple" aria-hidden="true"></i>
                    </span>
                    <div>
                        <h3 class="text-sm font-bold text-slate-900">My Saved Queries</h3>
                        <p class="text-[11px] text-slate-500">Custom &amp; edited Boolean queries saved locally in IndexedDB.</p>
                    </div>
                </div>
                <span class="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-semibold whitespace-nowrap flex-shrink-0" aria-label="${saved.length} saved queries">${saved.length} saved</span>
            </div>
            <div class="divide-y divide-slate-100">
                ${saved.map(sq => `
                    <div class="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div class="min-w-0 flex-1">
                            <code class="block font-mono text-[11px] bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-slate-800 break-all">${highlightBooleanSyntax(sq.q)}</code>
                            <div class="text-[10px] text-slate-400 mt-1 flex items-center gap-2">
                                <span>Saved ${esc(new Date(sq.createdAt).toLocaleString())}</span>
                                ${sq.topicId ? `<span>&bull; From ${esc(sq.topicId)}</span>` : ''}
                            </div>
                        </div>
                        <div class="flex items-center gap-1.5 flex-shrink-0">
                            <button type="button" class="my-query-run-btn min-h-[38px] px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg flex items-center gap-1 transition-colors cursor-pointer" data-q="${esc(sq.q)}">
                                <i class="ph-bold ph-play" aria-hidden="true"></i> Run
                            </button>
                            <button type="button" class="my-query-delete-btn min-h-[38px] min-w-[38px] p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg border border-slate-200 transition-colors flex items-center justify-center cursor-pointer" data-id="${sq.id}" aria-label="Delete saved query">
                                <i class="ph ph-trash" aria-hidden="true"></i>
                            </button>
                        </div>
                    </div>
                `).join('')}
            </div>
        </div>
    `;

    container.querySelectorAll('.my-query-run-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            executePrimerQueryString(btn.dataset.q, [btn]);
        });
    });

    container.querySelectorAll('.my-query-delete-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
            const id = parseInt(btn.dataset.id, 10);
            if (!isNaN(id)) {
                await deleteSavedQuery(id);
                await renderMyQueriesSection();
            }
        });
    });

    syncOfflineUI();
}

export function renderPrimersGrid() {
    const grid = document.getElementById('primers-grid');
    if (!grid) return;
    grid.innerHTML = PRIMER_TOPICS.map(topic => `
        <div class="bg-white border border-slate-200 rounded-xl p-6 shadow-sm hover:shadow-md hover:border-blue-300 transition-all flex flex-col justify-between cursor-pointer group" onclick="window.location.hash='#/primers/${esc(topic.id)}'">
            <div>
                <div class="flex items-center justify-between mb-3">
                    <div class="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center text-xl group-hover:bg-blue-600 group-hover:text-white transition-colors">
                        <i class="ph-fill ph-compass" aria-hidden="true"></i>
                    </div>
                    <span class="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200" aria-label="${topic.queries.length} curated queries">${topic.queries.length} Queries</span>
                </div>
                <h3 class="text-lg font-bold text-slate-900 group-hover:text-blue-600 transition-colors">${esc(topic.title)}</h3>
                <p class="text-sm text-slate-600 mt-2 leading-relaxed">${esc(topic.description)}</p>
            </div>
            <div class="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-blue-600 group-hover:text-blue-700">
                <span>Open Domain Primer</span>
                <i class="ph-bold ph-arrow-right group-hover:translate-x-1 transition-transform" aria-hidden="true"></i>
            </div>
        </div>
    `).join('');

    renderMyQueriesSection();
}

export async function showPrimerPage(topicId, bypassCache = false) {
    currentPrimerTopicId = topicId;
    if (typeof window !== 'undefined') window.currentPrimerTopicId = topicId;

    const topic = PRIMER_TOPICS.find(t => t.id === topicId);
    const tabsNavBar = document.getElementById('tabs-nav-bar');
    const primerDetailPage = document.getElementById('primer-detail-page');

    if (tabsNavBar) tabsNavBar.classList.add('hidden');
    const tabViews = [
        document.getElementById('tab-results-view'),
        document.getElementById('tab-graph-view'),
        document.getElementById('tab-primers-view')
    ];
    tabViews.forEach(v => v?.classList.add('hidden'));

    if (primerDetailPage) primerDetailPage.classList.remove('hidden');

    if (!topic) {
        if (primerDetailPage) {
            primerDetailPage.innerHTML = `
                <div class="bg-white border border-slate-200 rounded-xl p-8 text-center">
                    <i class="ph ph-warning-circle text-4xl text-amber-500 mb-3" aria-hidden="true"></i>
                    <h3 class="text-lg font-semibold text-slate-800">Topic Not Found</h3>
                    <p class="text-sm text-slate-500 mt-1 mb-4">No search primer found matching "${esc(topicId)}".</p>
                    <a href="#/primers" class="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors">
                        <i class="ph ph-arrow-left" aria-hidden="true"></i> Return to Search Primers
                    </a>
                </div>`;
        }
        return;
    }

    if (primerDetailPage) {
        primerDetailPage.innerHTML = `
            <div class="flex flex-col gap-5">
                <!-- Primer Pull-to-Refresh Indicator -->
                <div id="primer-ptr-indicator" class="hidden -mt-3 mb-1 flex items-center justify-center gap-2 text-xs font-semibold text-blue-600 transition-all select-none py-1">
                    <i id="primer-ptr-icon" class="ph ph-arrow-down text-base transition-transform duration-200" aria-hidden="true"></i>
                    <span id="primer-ptr-text">Pull down to refresh primer...</span>
                </div>

                <div class="flex flex-wrap items-center justify-between gap-3">
                    <a href="#/primers" class="inline-flex items-center gap-2 min-h-[44px] sm:min-h-0 text-sm font-semibold text-blue-600 hover:text-blue-800 transition-colors">
                        <i class="ph-bold ph-arrow-left" aria-hidden="true"></i> Back to Search Primers
                    </a>
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-xs text-slate-500 bg-slate-200 px-3 py-1 rounded-full flex items-center gap-1 shadow-inner" aria-label="Past 5 years filter active">
                            <i class="ph ph-calendar-blank" aria-hidden="true"></i> Past 5 Years Filter
                        </span>
                        <button id="primer-refresh-btn" type="button" class="min-h-[44px] sm:min-h-0 text-xs font-semibold text-slate-700 hover:text-blue-600 bg-white border border-slate-200 hover:border-blue-300 px-3 py-1.5 rounded-lg flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer" title="Refresh & bypass cache" aria-label="Refresh primer results and bypass cache">
                            <i class="ph ph-arrows-clockwise text-sm" aria-hidden="true"></i> Refresh
                        </button>
                    </div>
                </div>

                <div class="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-sm">
                    <div class="flex flex-wrap items-start justify-between gap-4">
                        <div>
                            <div class="flex items-center gap-1.5">
                                <span class="text-xs font-bold uppercase tracking-wider text-blue-600 bg-blue-50 px-2.5 py-1 rounded border border-blue-200">Domain Primer</span>
                                ${renderHelpButton('primers')}
                            </div>
                            <h2 class="text-xl sm:text-2xl font-bold text-slate-900 mt-2">${esc(topic.title)}</h2>
                            <p class="text-sm text-slate-600 mt-1 max-w-3xl leading-relaxed">${esc(topic.description)}</p>
                        </div>
                        <div id="primer-header-stats" class="flex flex-wrap items-center gap-2 text-xs">
                            <span class="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-medium" aria-label="Maximum ${config.PRIMER_MAX_PER_QUERY} results per query">Cap: ${config.PRIMER_MAX_PER_QUERY} / query</span>
                        </div>
                    </div>

                    <details class="mt-5 border border-slate-200 rounded-xl bg-slate-50/70 overflow-hidden group">
                        <summary class="px-4 py-3 text-xs font-semibold text-slate-700 cursor-pointer flex items-center justify-between hover:bg-slate-100/70 transition-colors select-none min-h-[44px]">
                            <span class="flex items-center gap-2">
                                <i class="ph-fill ph-list-magnifying-glass text-blue-600 text-sm" aria-hidden="true"></i>
                                <span>${topic.queries.length} Pre-set Queries (Tap row to Edit, Validate &amp; Save)</span>
                            </span>
                            <span class="text-slate-400 group-open:rotate-180 transition-transform">
                                <i class="ph-bold ph-caret-down text-xs" aria-hidden="true"></i>
                            </span>
                        </summary>
                        <div class="p-3 sm:p-4 border-t border-slate-200 flex flex-col gap-3 bg-white">
                            ${topic.queries.map((q, idx) => `
                                <div class="primer-query-row border border-slate-200 rounded-xl bg-slate-50/50 overflow-hidden transition-all" data-query-index="${idx}" data-default-q="${esc(q.q)}">
                                    <!-- Row Header -->
                                    <div class="primer-query-row-header p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 cursor-pointer hover:bg-slate-100/60 transition-colors">
                                        <div class="flex-1 min-w-0 flex flex-col gap-1.5">
                                            <div class="flex items-center justify-between gap-2">
                                                <div class="flex items-center gap-2">
                                                    <span class="font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800 text-[11px]" aria-label="Query ${idx + 1}">Q${idx + 1}</span>
                                                    <span id="primer-q-hit-${idx + 1}" class="text-slate-600 font-medium text-[11px]" aria-label="Query ${idx + 1} hit count">
                                                        Pending fetch...
                                                    </span>
                                                </div>
                                                <button type="button" class="primer-row-toggle-btn sm:hidden w-9 h-9 rounded-lg hover:bg-slate-200 text-slate-500 flex items-center justify-center transition-colors cursor-pointer" aria-expanded="false" aria-label="Expand query ${idx + 1} actions and editor">
                                                    <i class="ph-bold ph-caret-down text-sm transition-transform" aria-hidden="true"></i>
                                                </button>
                                            </div>
                                            <code class="primer-query-syntax-display block font-mono text-slate-800 bg-white border border-slate-200 px-2.5 py-1.5 rounded-lg text-[11px] leading-relaxed break-words [overflow-wrap:anywhere] max-w-full">${highlightBooleanSyntax(q.q)}</code>
                                        </div>
                                        <div class="flex items-center gap-2 flex-shrink-0 justify-end">
                                            <button type="button" class="primer-query-search-btn min-h-[40px] sm:min-h-[32px] bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 sm:py-1 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 shadow-sm flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer" data-topic-id="${esc(topic.id)}" data-query-index="${idx}" title="Run this query in Search Results" aria-label="Run query Q${idx + 1} in Search Results">
                                                <i class="ph-bold ph-magnifying-glass text-xs" aria-hidden="true"></i>
                                                <span>Run</span>
                                            </button>
                                            <button type="button" class="primer-row-toggle-btn hidden sm:inline-flex w-8 h-8 rounded-lg hover:bg-slate-200 text-slate-500 items-center justify-center transition-colors cursor-pointer" aria-expanded="false" aria-label="Expand query ${idx + 1} actions and editor" title="Expand to Edit or Save">
                                                <i class="ph-bold ph-caret-down text-sm transition-transform" aria-hidden="true"></i>
                                            </button>
                                        </div>
                                    </div>

                                    <!-- Expandable Row Details: Note, Live Boolean Editor, Actions -->
                                    <div class="primer-query-expand-body hidden border-t border-slate-200 bg-white p-3.5 flex flex-col gap-3">
                                        <p class="text-slate-600 text-xs italic flex items-start gap-1.5">
                                            <i class="ph-fill ph-info text-blue-500 text-sm flex-shrink-0 mt-0.5" aria-hidden="true"></i>
                                            <span>${esc(q.note)}</span>
                                        </p>

                                        <!-- Live Editable Boolean Query Field -->
                                        <div class="flex flex-col gap-1.5">
                                            <div class="flex items-center justify-between gap-2">
                                                <label for="primer-edit-input-${idx}" class="text-[11px] font-bold uppercase tracking-wider text-slate-500">Edit Boolean Query:</label>
                                                <button type="button" class="primer-row-reset-btn text-[11px] font-semibold text-slate-500 hover:text-blue-600 cursor-pointer" title="Restore original query">Reset default</button>
                                            </div>
                                            <textarea id="primer-edit-input-${idx}" rows="4" class="primer-query-edit-input w-full min-w-0 font-mono text-xs p-2.5 rounded-lg border border-slate-300 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-900 resize-y" aria-label="Editable Boolean query for Q${idx + 1}">${esc(q.q)}</textarea>
                                            <div class="primer-query-validation-msg text-xs flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200" role="status" aria-live="polite">
                                                <i class="ph-fill ph-check-circle text-sm flex-shrink-0 mt-0.5" aria-hidden="true"></i>
                                                <span>Valid PubMed Boolean syntax</span>
                                            </div>
                                        </div>

                                        <!-- Action Bar (44px tap targets) -->
                                        <div class="flex flex-wrap items-center gap-2 pt-1">
                                            <button type="button" class="primer-row-run-btn min-h-[44px] sm:min-h-[36px] flex-1 sm:flex-none px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold text-xs rounded-lg flex items-center justify-center gap-1.5 shadow-2xs transition-colors cursor-pointer">
                                                <i class="ph-bold ph-play" aria-hidden="true"></i>
                                                <span>Run Query</span>
                                            </button>
                                            <button type="button" class="primer-row-edit-focus-btn min-h-[44px] sm:min-h-[36px] px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-xs rounded-lg flex items-center justify-center gap-1.5 border border-slate-200 transition-colors cursor-pointer">
                                                <i class="ph ph-pencil-simple" aria-hidden="true"></i>
                                                <span>Edit</span>
                                            </button>
                                            <button type="button" class="primer-row-save-btn min-h-[44px] sm:min-h-[36px] px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 disabled:cursor-not-allowed text-indigo-700 font-semibold text-xs rounded-lg flex items-center justify-center gap-1.5 border border-indigo-200 transition-colors cursor-pointer">
                                                <i class="ph-bold ph-bookmark-simple" aria-hidden="true"></i>
                                                <span>Save to "My queries"</span>
                                            </button>
                                            <button type="button" disabled class="primer-row-share-btn min-h-[44px] sm:min-h-[36px] px-3 py-1.5 bg-slate-50 text-slate-400 font-medium text-xs rounded-lg flex items-center justify-center gap-1 border border-slate-200 cursor-not-allowed opacity-60" title="Share query (Coming soon)" aria-label="Share query (coming soon)">
                                                <i class="ph ph-share-network" aria-hidden="true"></i>
                                                <span>Share</span>
                                                <span class="text-[9px] uppercase px-1 bg-slate-200 text-slate-600 rounded font-bold">Soon</span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    </details>
                </div>

                <div id="primer-hit-counts-strip" class="hidden bg-blue-50/70 border border-blue-200/80 px-4 py-2.5 rounded-lg text-xs text-slate-700 flex items-center flex-wrap gap-x-4 gap-y-1"></div>

                <div id="primer-results-container" class="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                    <div class="p-12 flex flex-col items-center justify-center text-slate-600">
                        <div class="spinner mb-4"></div>
                        <p class="font-medium text-sm animate-pulse" id="primer-loading-msg">Executing sequential NCBI queries with rate limiting...</p>
                    </div>
                </div>
            </div>`;

        const refreshBtn = primerDetailPage.querySelector('#primer-refresh-btn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => {
                showPrimerPage(topicId, true);
            });
        }

        // Wire up expandable query rows, live Boolean validation, Edit, Save, and Run
        const allSearchBtns = Array.from(primerDetailPage.querySelectorAll('.primer-query-search-btn'));
        primerDetailPage.querySelectorAll('.primer-query-row').forEach(rowEl => {
            const headerEl = rowEl.querySelector('.primer-query-row-header');
            const toggleBtns = rowEl.querySelectorAll('.primer-row-toggle-btn');
            const expandBody = rowEl.querySelector('.primer-query-expand-body');
            const syntaxDisplay = rowEl.querySelector('.primer-query-syntax-display');
            const editInput = rowEl.querySelector('.primer-query-edit-input');
            const validationMsg = rowEl.querySelector('.primer-query-validation-msg');
            const quickRunBtn = rowEl.querySelector('.primer-query-search-btn');
            const bodyRunBtn = rowEl.querySelector('.primer-row-run-btn');
            const editFocusBtn = rowEl.querySelector('.primer-row-edit-focus-btn');
            const saveBtn = rowEl.querySelector('.primer-row-save-btn');
            const resetBtn = rowEl.querySelector('.primer-row-reset-btn');
            const defaultQ = rowEl.dataset.defaultQ || '';

            function toggleExpand(force) {
                const isCurrentlyHidden = expandBody.classList.contains('hidden');
                const shouldOpen = typeof force === 'boolean' ? force : isCurrentlyHidden;
                if (shouldOpen) {
                    expandBody.classList.remove('hidden');
                } else {
                    expandBody.classList.add('hidden');
                }
                toggleBtns.forEach(tb => {
                    tb.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
                    const icon = tb.querySelector('i');
                    if (icon) icon.style.transform = shouldOpen ? 'rotate(180deg)' : 'rotate(0deg)';
                });
            }

            if (headerEl) {
                headerEl.addEventListener('click', (e) => {
                    if (e.target.closest('.primer-query-search-btn')) return;
                    toggleExpand();
                });
            }

            function validateAndSync() {
                const val = editInput ? editInput.value : defaultQ;
                const res = validateBooleanQuery(val);

                if (syntaxDisplay) {
                    syntaxDisplay.innerHTML = highlightBooleanSyntax(val.trim() || defaultQ);
                }

                if (validationMsg) {
                    if (res.valid) {
                        validationMsg.className = 'primer-query-validation-msg text-xs flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200';
                        validationMsg.innerHTML = `<i class="ph-fill ph-check-circle text-sm flex-shrink-0 mt-0.5" aria-hidden="true"></i><span>Valid PubMed Boolean syntax</span>`;
                    } else {
                        validationMsg.className = 'primer-query-validation-msg text-xs flex flex-col gap-1 px-2.5 py-2 rounded-lg bg-rose-50 text-rose-800 border border-rose-300';
                        validationMsg.innerHTML = res.errors.map(err => `
                            <div class="flex items-start gap-1.5">
                                <i class="ph-fill ph-warning-circle text-sm flex-shrink-0 mt-0.5 text-rose-600" aria-hidden="true"></i>
                                <span>${esc(err)}</span>
                            </div>
                        `).join('');
                    }
                }

                if (bodyRunBtn) bodyRunBtn.disabled = !res.valid;
                if (quickRunBtn) quickRunBtn.disabled = !res.valid;
                if (saveBtn) saveBtn.disabled = !res.valid;
                if (editInput) {
                    editInput.classList.toggle('border-rose-400', !res.valid);
                    editInput.classList.toggle('focus:ring-rose-500', !res.valid);
                }
                return res;
            }

            if (editInput) {
                editInput.addEventListener('input', validateAndSync);
            }

            if (editFocusBtn && editInput) {
                editFocusBtn.addEventListener('click', () => {
                    toggleExpand(true);
                    editInput.focus();
                });
            }

            if (resetBtn && editInput) {
                resetBtn.addEventListener('click', () => {
                    editInput.value = defaultQ;
                    validateAndSync();
                });
            }

            const runHandler = async (e) => {
                e.stopPropagation();
                e.preventDefault();
                const currentVal = editInput ? editInput.value.trim() : defaultQ;
                const check = validateBooleanQuery(currentVal);
                if (!check.valid) {
                    toggleExpand(true);
                    return;
                }
                await executePrimerQueryString(currentVal, [...allSearchBtns, bodyRunBtn]);
            };

            if (quickRunBtn) quickRunBtn.addEventListener('click', runHandler);
            if (bodyRunBtn) bodyRunBtn.addEventListener('click', runHandler);

            if (saveBtn) {
                saveBtn.addEventListener('click', async () => {
                    const currentVal = editInput ? editInput.value.trim() : defaultQ;
                    const check = validateBooleanQuery(currentVal);
                    if (!check.valid) return;
                    const qIdx = parseInt(rowEl.dataset.queryIndex, 10) + 1;
                    await saveToMyQueries(currentVal, topic.id, `${topic.title} Q${qIdx}`);
                    const origHtml = saveBtn.innerHTML;
                    saveBtn.innerHTML = `<i class="ph-bold ph-check text-emerald-600" aria-hidden="true"></i> <span class="text-emerald-700">Saved!</span>`;
                    setTimeout(() => { saveBtn.innerHTML = origHtml; }, 1600);
                    if (window.showNotification) {
                        window.showNotification('Saved query to "My queries" (IndexedDB).', 'info');
                    }
                });
            }
        });

        syncOfflineUI();

        try {
            const run = await fetchPrimerArticles(topic, bypassCache);
            const statsEl = primerDetailPage.querySelector('#primer-header-stats');
            const hitStrip = primerDetailPage.querySelector('#primer-hit-counts-strip');
            const resultsContainer = primerDetailPage.querySelector('#primer-results-container');

            const cacheAgeText = formatCacheAge(run.timestamp);

            if (statsEl) {
                statsEl.innerHTML = `
                    <span class="px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-medium" aria-label="${run.articles.length} unique articles retrieved">${run.articles.length} unique articles</span>
                    <span id="primer-cache-age-badge" class="px-2.5 py-1 rounded-full ${run.isCached ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'} border font-medium inline-flex items-center gap-1" aria-label="Cache status: ${esc(cacheAgeText)}">
                        <i class="ph-bold ph-clock" aria-hidden="true"></i>
                        <span>${esc(cacheAgeText)}</span>
                    </span>
                `;
            }

            (run.queryHitCounts || []).forEach((h, idx) => {
                const hitEl = primerDetailPage.querySelector(`#primer-q-hit-${idx + 1}`);
                if (hitEl) {
                    hitEl.innerHTML = `<span class="text-blue-700 font-semibold">${h.count} hits</span> <span class="text-slate-400">(${h.returned} retrieved)</span>`;
                    hitEl.setAttribute('aria-label', `${h.label}: ${h.count} hits, ${h.returned} retrieved`);
                }
            });

            if (hitStrip && run.queryHitCounts && run.queryHitCounts.length > 0) {
                hitStrip.innerHTML = `
                    <div class="flex items-center gap-1.5 font-semibold text-slate-800">
                        <i class="ph-fill ph-check-circle text-emerald-600" aria-hidden="true"></i> Query Hits:
                    </div>
                    ${run.queryHitCounts.map(h => `<span><span class="font-bold text-blue-700">${esc(h.label)}:</span> ${h.count} hits <span class="text-slate-400">(${h.returned} retrieved)</span></span>`).join('<span class="text-slate-300">&bull;</span>')}
                `;
                hitStrip.classList.remove('hidden');
            }

            if (resultsContainer && window.tableHtml) {
                resultsContainer.innerHTML = window.tableHtml(run.articles);
                resultsContainer.addEventListener('click', (e) => {
                    const cell = e.target.closest('.conc-cell');
                    if (cell) cell.classList.toggle('line-clamp-3');
                });
            }
        } catch (err) {
            console.error('Error loading primer:', err);
            const resultsContainer = primerDetailPage.querySelector('#primer-results-container');
            if (resultsContainer) {
                resultsContainer.innerHTML = `
                    <div class="p-8 text-center text-red-600">
                        <i class="ph ph-warning-circle text-4xl mb-3 text-red-400" aria-hidden="true"></i>
                        <p class="text-base font-semibold">Error Loading Primer Articles</p>
                        <p class="text-sm mt-1 text-slate-600">${esc(err.message)}</p>
                        <button id="primer-retry-btn" class="mt-4 bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg text-xs font-medium transition-colors">
                            Retry
                        </button>
                    </div>`;
                const retryBtn = resultsContainer.querySelector('#primer-retry-btn');
                if (retryBtn) {
                    retryBtn.addEventListener('click', () => showPrimerPage(topicId, true));
                }
            }
        } finally {
            syncOfflineUI();
        }
    }
}

if (typeof window !== 'undefined') {
    window.PRIMER_TOPICS = PRIMER_TOPICS;
    window.fetchPrimerArticles = fetchPrimerArticles;
    window.showPrimerPage = showPrimerPage;
    window.renderPrimersGrid = renderPrimersGrid;
    window.formatCacheAge = formatCacheAge;
    window.saveToMyQueries = saveToMyQueries;
    window.deleteSavedQuery = deleteSavedQuery;
    window.renderMyQueriesSection = renderMyQueriesSection;
}
