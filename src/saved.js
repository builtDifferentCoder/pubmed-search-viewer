// Saved Queries Screen, Storage Hardening (Persist/Estimate/Clear Cache) & Backup/Restore (JSON Schema v1)
import { repository } from './repository.js';
import { esc } from './parsers.js';
import { isOnline, showUndoToast, syncOfflineUI } from './offline.js';

export function formatBytes(bytes) {
    if (!bytes || bytes <= 0 || isNaN(bytes)) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    const val = bytes / Math.pow(1024, i);
    return `${val < 10 && i > 0 ? val.toFixed(1) : Math.round(val)} ${units[i]}`;
}

export async function refreshStorageSummary() {
    const usageTextEl = document.getElementById('storage-usage-text');
    const usageBarEl = document.getElementById('storage-usage-bar');
    const persistStatusEl = document.getElementById('storage-persist-status');
    const reqPersistBtn = document.getElementById('request-persist-btn');

    const est = await repository.storage.getEstimate();
    if (usageTextEl) {
        if (!est.supported) {
            usageTextEl.textContent = 'Storage estimate unavailable in this browser';
        } else {
            usageTextEl.textContent = `${formatBytes(est.usage)} used of ${formatBytes(est.quota)} (${est.percent.toFixed(1)}%)`;
        }
    }
    if (usageBarEl) {
        usageBarEl.style.width = `${Math.max(est.usage > 0 ? 2 : 0, Math.min(100, est.percent))}%`;
    }

    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persisted === 'function') {
        try {
            const persisted = await navigator.storage.persisted();
            if (persistStatusEl) {
                persistStatusEl.className = persisted
                    ? 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200';
                persistStatusEl.innerHTML = persisted
                    ? '<i class="ph-fill ph-shield-check" aria-hidden="true"></i> Persistent storage granted'
                    : '<i class="ph ph-shield-warning" aria-hidden="true"></i> Best-effort storage';
            }
            if (reqPersistBtn) {
                reqPersistBtn.classList.toggle('hidden', persisted);
            }
        } catch (e) { /* ignore */ }
    }
}

export async function renderSavedView() {
    const listEl = document.getElementById('saved-queries-list');
    const countBadge = document.getElementById('saved-queries-count');
    const filterInput = document.getElementById('saved-filter-input');
    if (!listEl) return;

    await refreshStorageSummary();

    const search = filterInput ? filterInput.value : '';
    const queries = await repository.queries.list({ search });

    if (countBadge) {
        countBadge.textContent = `${queries.length} ${queries.length === 1 ? 'query' : 'queries'}`;
        countBadge.setAttribute('aria-label', `${queries.length} saved queries shown`);
    }

    if (queries.length === 0) {
        listEl.innerHTML = `
            <div class="p-8 text-center text-slate-500 bg-slate-50/70 rounded-xl border border-dashed border-slate-200 text-xs">
                <i class="ph ph-folder-open text-3xl text-slate-300 mb-2 inline-block" aria-hidden="true"></i>
                <p class="font-semibold text-slate-700">${search ? 'No saved queries match your filter' : 'No saved searches yet'}</p>
                <p class="text-slate-400 mt-1">${search ? 'Try clearing the filter text.' : 'Run a PubMed search or import a JSON backup to get started.'}</p>
            </div>
        `;
        syncOfflineUI();
        return;
    }

    const sizes = await Promise.all(queries.map(q => repository.queries.estimateQueryBytes(q.id)));

    listEl.innerHTML = queries.map((q, idx) => {
        const sizeStr = formatBytes(sizes[idx]);
        const online = isOnline();
        return `
            <div class="saved-query-item relative bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-transform duration-150 select-none" data-query-id="${q.id}">
                <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2 flex-wrap">
                        <h4 class="text-sm font-bold text-slate-900 break-words">"${esc(q.term)}"</h4>
                        <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-mono font-semibold" aria-label="Storage size ${esc(sizeStr)}">${esc(sizeStr)}</span>
                    </div>
                    <div class="text-xs text-slate-500 mt-1 flex items-center gap-2 flex-wrap">
                        <span>${q.retrieved || 0} articles</span>
                        <span>&bull;</span>
                        <span>Saved ${esc(new Date(q.createdAt).toLocaleString())}</span>
                    </div>
                </div>
                <div class="flex items-center gap-2 flex-wrap flex-shrink-0">
                    <button type="button" class="saved-query-open-btn min-h-[40px] sm:min-h-[34px] px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-xs rounded-lg flex items-center gap-1.5 border border-slate-200 transition-colors cursor-pointer" data-query-id="${q.id}">
                        <i class="ph ph-chart-bar" aria-hidden="true"></i> <span>Open</span>
                    </button>
                    <button type="button" class="saved-query-rerun-btn min-h-[40px] sm:min-h-[34px] px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-lg flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer" data-term="${esc(q.term)}" ${online ? '' : 'disabled'}>
                        <i class="ph ph-arrows-clockwise" aria-hidden="true"></i> <span>Re-run</span>
                    </button>
                    <span class="needs-internet-badge ${online ? 'hidden' : ''} text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">Needs internet</span>
                    <button type="button" class="saved-query-delete-btn min-h-[40px] min-w-[40px] sm:min-h-[34px] sm:min-w-[34px] p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg border border-slate-200 transition-colors flex items-center justify-center cursor-pointer" data-query-id="${q.id}" aria-label="Delete saved query ${esc(q.term)}" title="Delete (with Undo)">
                        <i class="ph ph-trash text-base" aria-hidden="true"></i>
                    </button>
                </div>
            </div>
        `;
    }).join('');

    async function handleDeleteWithUndo(qId) {
        const snapshot = await repository.queries.deleteWithArticles(qId);
        await renderSavedView();
        if (window.renderAll) await window.renderAll();

        if (snapshot && snapshot.query) {
            showUndoToast(`Deleted "${snapshot.query.term}"`, async () => {
                await repository.queries.restoreSnapshot(snapshot);
                await renderSavedView();
                if (window.renderAll) await window.renderAll();
            });
        }
    }

    listEl.querySelectorAll('.saved-query-open-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const qId = parseInt(btn.dataset.queryId, 10);
            if (window.switchTab) window.switchTab('results');
            setTimeout(() => {
                const target = document.getElementById(`query-card-${qId}`);
                if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 60);
        });
    });

    listEl.querySelectorAll('.saved-query-rerun-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const term = btn.dataset.term;
            if (term && window.performSearch) {
                window.performSearch(term, { switchTabOnSuccess: true });
            }
        });
    });

    listEl.querySelectorAll('.saved-query-delete-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
            const qId = parseInt(btn.dataset.queryId, 10);
            if (!isNaN(qId)) await handleDeleteWithUndo(qId);
        });
    });

    // Horizontal Swipe-Left-to-Delete Gesture on Touch Devices
    listEl.querySelectorAll('.saved-query-item').forEach(rowEl => {
        let touchStartX = 0;
        let touchStartY = 0;
        let swiping = false;

        rowEl.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
            swiping = true;
        }, { passive: true });

        rowEl.addEventListener('touchmove', (e) => {
            if (!swiping || e.touches.length !== 1) return;
            const dx = e.touches[0].clientX - touchStartX;
            const dy = e.touches[0].clientY - touchStartY;
            if (Math.abs(dy) > Math.abs(dx)) {
                swiping = false;
                rowEl.style.transform = '';
                return;
            }
            if (dx < -10) {
                rowEl.style.transform = `translateX(${Math.max(dx, -110)}px)`;
            }
        }, { passive: true });

        rowEl.addEventListener('touchend', async (e) => {
            if (!swiping) return;
            swiping = false;
            const touchEndX = e.changedTouches[0]?.clientX ?? touchStartX;
            const dx = touchEndX - touchStartX;
            rowEl.style.transform = '';
            if (dx < -75) {
                const qId = parseInt(rowEl.dataset.queryId, 10);
                if (!isNaN(qId)) await handleDeleteWithUndo(qId);
            }
        }, { passive: true });
    });

    syncOfflineUI();
}

export async function exportBackupJson() {
    const payload = await repository.backup.exportAll();
    const jsonStr = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `pubmed-miner-backup-${dateStamp}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return payload;
}

export async function importBackupJsonText(jsonText, mode = 'merge') {
    let parsed;
    try {
        parsed = JSON.parse(jsonText);
    } catch (e) {
        throw new Error('Invalid JSON file: could not parse backup.');
    }

    repository.backup.validateBackupPayload(parsed);

    if (mode === 'overwrite') {
        const confirmed = confirm(
            `Overwrite all existing saved searches and cached primers with this backup from ${parsed.exportedAt || 'unknown date'} (${parsed.queries.length} queries)?`
        );
        if (!confirmed) return null;
    }

    const stats = await repository.backup.importAll(parsed, { mode });
    await renderSavedView();
    if (window.renderAll) await window.renderAll();
    if (window.renderPrimersGrid) window.renderPrimersGrid();
    return stats;
}

export function initSavedViewHandlers() {
    const filterInput = document.getElementById('saved-filter-input');
    const reqPersistBtn = document.getElementById('request-persist-btn');
    const clearCacheBtn = document.getElementById('saved-clear-cache-btn');
    const exportBtn = document.getElementById('backup-export-btn');
    const importInput = document.getElementById('backup-import-input');
    const importModeSelect = document.getElementById('backup-import-mode');

    if (filterInput) {
        filterInput.addEventListener('input', () => renderSavedView());
    }

    if (reqPersistBtn) {
        reqPersistBtn.addEventListener('click', async () => {
            const res = await repository.storage.requestPersistence();
            await refreshStorageSummary();
            if (window.showNotification) {
                window.showNotification(
                    res.persisted
                        ? 'Persistent storage enabled — browser will retain your offline data.'
                        : 'Browser kept best-effort storage (common on some mobile platforms until installed).',
                    'info'
                );
            }
        });
    }

    if (clearCacheBtn) {
        clearCacheBtn.addEventListener('click', async () => {
            if (!confirm('Clear cached primer runs & graph layouts? (Your stored queries and articles will remain intact.)')) return;
            await repository.storage.clearCaches();
            await refreshStorageSummary();
            if (window.showNotification) {
                window.showNotification('Cleared cached primer runs, graph layouts, and runtime caches.', 'info');
            }
        });
    }

    if (exportBtn) {
        exportBtn.addEventListener('click', async () => {
            try {
                const exported = await exportBackupJson();
                if (window.showNotification) {
                    window.showNotification(`Exported backup (${exported.queries.length} queries, ${exported.articles.length} articles).`, 'info');
                }
            } catch (err) {
                if (window.showNotification) window.showNotification(`Export failed: ${err.message}`, 'error');
            }
        });
    }

    if (importInput) {
        importInput.addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
                const text = await file.text();
                const mode = importModeSelect ? importModeSelect.value : 'merge';
                const stats = await importBackupJsonText(text, mode);
                if (stats && window.showNotification) {
                    window.showNotification(
                        `Imported ${stats.importedQueries} queries (${stats.importedArticles} articles, ${stats.skippedDuplicates} duplicates skipped).`,
                        'info'
                    );
                }
            } catch (err) {
                if (window.showNotification) window.showNotification(`Import failed: ${err.message}`, 'error');
            } finally {
                importInput.value = '';
            }
        });
    }
}

if (typeof window !== 'undefined') {
    window.renderSavedView = renderSavedView;
    window.exportBackupJson = exportBackupJson;
    window.importBackupJsonText = importBackupJsonText;
    window.formatBytes = formatBytes;
}
