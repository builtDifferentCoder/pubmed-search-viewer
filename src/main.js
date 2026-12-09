// Application Entry Point - PubMed ResearchMiner
import '@phosphor-icons/web/regular';
import '@phosphor-icons/web/bold';
import '@phosphor-icons/web/fill';
import './style.css';
import { config } from './config.js';
import { db } from './db.js';
import { repository } from './repository.js';
import * as offline from './offline.js';
import * as pwa from './pwa.js';
import * as saved from './saved.js';
import * as parsers from './parsers.js';
import * as ncbi from './ncbi.js';
import * as charts from './charts.js';
import * as graph from './graph.js';
import * as builder from './builder.js';
import * as divergence from './divergence.js';
import * as primers from './primers.js';
import * as ui from './ui.js';
import * as help from './help.js';

// Attach all functions and objects to window for tests and runtime compatibility
if (typeof window !== 'undefined') {
    window.config = config;
    window.db = db;
    window.repository = repository;
    Object.assign(window, offline);
    Object.assign(window, pwa);
    Object.assign(window, saved);
    Object.assign(window, parsers);
    Object.assign(window, ncbi);
    Object.assign(window, charts);
    Object.assign(window, graph);
    Object.assign(window, builder);
    Object.assign(window, divergence);
    Object.assign(window, primers);
    Object.assign(window, ui);
    Object.assign(window, help);
    window.onStorageQuotaExceeded = (msg) => {
        ui.showNotification(msg, 'error');
    };
}

async function handleRoute() {
    const hash = window.location.hash || '';
    const primerDetailPage = document.getElementById('primer-detail-page');
    const tabsNavBar = document.getElementById('tabs-nav-bar');

    if (hash.startsWith('#/primers/')) {
        const topicId = hash.replace('#/primers/', '').trim();
        await primers.showPrimerPage(topicId);
    } else if (hash === '#/primers') {
        if (primerDetailPage) primerDetailPage.classList.add('hidden');
        ui.switchTab('primers');
    } else if (hash === '#/graph') {
        if (primerDetailPage) primerDetailPage.classList.add('hidden');
        ui.switchTab('graph');
    } else if (hash === '#/saved') {
        if (primerDetailPage) primerDetailPage.classList.add('hidden');
        ui.switchTab('saved');
    } else {
        if (primerDetailPage && !primerDetailPage.classList.contains('hidden')) {
            primerDetailPage.classList.add('hidden');
            if (tabsNavBar) tabsNavBar.classList.remove('hidden');
            ui.switchTab(ui.currentActiveTab || 'results');
        }
    }
}

function initEventHandlers() {
    const form = document.getElementById('search-form');
    const searchInput = document.getElementById('search-input');
    const clearAllBtn = document.getElementById('clear-all');
    const tabResultsBtn = document.getElementById('tab-results-btn');
    const tabGraphBtn = document.getElementById('tab-graph-btn');
    const tabPrimersBtn = document.getElementById('tab-primers-btn');
    const tabSavedBtn = document.getElementById('tab-saved-btn');

    const graphQuerySelect = document.getElementById('graph-query-select');
    const graphCapSlider = document.getElementById('graph-cap-slider');
    const capDisplay = document.getElementById('cap-display');
    const graphMinWeightToggle = document.getElementById('graph-min-weight-toggle');
    const graphFitBtn = document.getElementById('graph-fit');
    const graphZoomInBtn = document.getElementById('graph-zoom-in');
    const graphZoomOutBtn = document.getElementById('graph-zoom-out');
    const graphRelayoutBtn = document.getElementById('graph-relayout');

    if (form) {
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const query = searchInput ? searchInput.value.trim() : '';
            if (query) ui.performSearch(query, { switchTabOnSuccess: true });
        });
    }

    if (clearAllBtn) {
        clearAllBtn.addEventListener('click', async () => {
            if (!confirm('Delete all stored queries and articles?')) return;
            try {
                await repository.queries.clearAll();
                await ui.renderAll();
            } catch (err) {
                console.error('Clear all error:', err);
                ui.showNotification('Could not clear stored data: ' + err.message);
            }
        });
    }

    if (tabResultsBtn) {
        tabResultsBtn.addEventListener('click', () => {
            if (window.location.hash.startsWith('#/')) window.location.hash = '';
            ui.switchTab('results');
        });
    }
    if (tabGraphBtn) {
        tabGraphBtn.addEventListener('click', () => {
            if (window.location.hash.startsWith('#/')) window.location.hash = '';
            ui.switchTab('graph');
        });
    }
    if (tabPrimersBtn) {
        tabPrimersBtn.addEventListener('click', () => {
            if (window.location.hash.startsWith('#/primers/')) window.location.hash = '#/primers';
            ui.switchTab('primers');
        });
    }
    if (tabSavedBtn) {
        tabSavedBtn.addEventListener('click', () => {
            if (window.location.hash.startsWith('#/')) window.location.hash = '';
            ui.switchTab('saved');
        });
    }

    const mobileTabResultsBtn = document.getElementById('mobile-tab-results-btn');
    const mobileTabGraphBtn = document.getElementById('mobile-tab-graph-btn');
    const mobileTabPrimersBtn = document.getElementById('mobile-tab-primers-btn');
    const mobileTabSavedBtn = document.getElementById('mobile-tab-saved-btn');

    if (mobileTabResultsBtn) {
        mobileTabResultsBtn.addEventListener('click', () => {
            if (window.location.hash.startsWith('#/')) window.location.hash = '';
            ui.switchTab('results');
        });
    }
    if (mobileTabGraphBtn) {
        mobileTabGraphBtn.addEventListener('click', () => {
            if (window.location.hash.startsWith('#/')) window.location.hash = '';
            ui.switchTab('graph');
        });
    }
    if (mobileTabPrimersBtn) {
        mobileTabPrimersBtn.addEventListener('click', () => {
            if (window.location.hash.startsWith('#/primers/')) window.location.hash = '#/primers';
            ui.switchTab('primers');
        });
    }
    if (mobileTabSavedBtn) {
        mobileTabSavedBtn.addEventListener('click', () => {
            if (window.location.hash.startsWith('#/')) window.location.hash = '';
            ui.switchTab('saved');
        });
    }

    if (graphQuerySelect) {
        graphQuerySelect.addEventListener('change', () => {
            const queryId = parseInt(graphQuerySelect.value, 10);
            if (!isNaN(queryId)) graph.renderKeywordsGraph(queryId);
        });
    }

    if (graphCapSlider) {
        graphCapSlider.addEventListener('input', (e) => {
            if (capDisplay) capDisplay.textContent = e.target.value;
        });
        graphCapSlider.addEventListener('change', () => {
            const queryId = parseInt(graphQuerySelect?.value, 10);
            if (!isNaN(queryId)) graph.renderKeywordsGraph(queryId);
        });
    }

    if (graphMinWeightToggle) {
        graphMinWeightToggle.addEventListener('change', () => {
            graphMinWeightToggle.dataset.userInteracted = 'true';
            const queryId = parseInt(graphQuerySelect?.value, 10);
            if (!isNaN(queryId)) graph.renderKeywordsGraph(queryId);
        });
    }

    if (graphFitBtn) {
        graphFitBtn.addEventListener('click', () => {
            if (graph.activeCytoscape) graph.activeCytoscape.fit(undefined, 30);
        });
    }

    if (graphZoomInBtn) {
        graphZoomInBtn.addEventListener('click', () => {
            if (graph.activeCytoscape) {
                graph.activeCytoscape.zoom({
                    level: graph.activeCytoscape.zoom() * 1.25,
                    renderedPosition: { x: graph.activeCytoscape.width() / 2, y: graph.activeCytoscape.height() / 2 }
                });
            }
        });
    }

    if (graphZoomOutBtn) {
        graphZoomOutBtn.addEventListener('click', () => {
            if (graph.activeCytoscape) {
                graph.activeCytoscape.zoom({
                    level: graph.activeCytoscape.zoom() * 0.8,
                    renderedPosition: { x: graph.activeCytoscape.width() / 2, y: graph.activeCytoscape.height() / 2 }
                });
            }
        });
    }

    if (graphRelayoutBtn) {
        graphRelayoutBtn.addEventListener('click', () => {
            if (graph.activeCytoscape) {
                graph.activeCytoscape.layout({
                    name: 'cose',
                    animate: true,
                    animationDuration: 600,
                    nodeRepulsion: graph.coseNodeRepulsion,
                    idealEdgeLength: graph.coseIdealEdgeLength,
                    padding: 30
                }).run();
            }
        });
    }

    const btnReplayTour = document.getElementById('btn-replay-tour');
    if (btnReplayTour) {
        btnReplayTour.addEventListener('click', () => help.initCoachmark(true));
    }
    const btnReplayTourFooter = document.getElementById('btn-replay-tour-footer');
    if (btnReplayTourFooter) {
        btnReplayTourFooter.addEventListener('click', () => help.initCoachmark(true));
    }

    window.addEventListener('hashchange', handleRoute);
}

// App Initialization
async function initApp() {
    initEventHandlers();
    offline.initConnectivityMonitor();
    pwa.initPWA();
    saved.initSavedViewHandlers();
    help.initHelpPopovers();
    builder.BooleanQueryBuilder.init();
    primers.renderPrimersGrid();
    ui.initDebugPanel();
    ui.initPullToRefresh();
    ui.initMobileBottomSheetHandlers();

    // Request persistent storage gracefully in background
    repository.storage.requestPersistence().catch(() => {});

    try {
        await ui.renderAll();
        help.initCoachmark();
        if (window.location.hash) {
            await handleRoute();
        } else {
            const searchInput = document.getElementById('search-input');
            if ((await repository.queries.count()) === 0 && searchInput && searchInput.value.trim()) {
                if (offline.isOnline()) {
                    await ui.performSearch(searchInput.value.trim());
                } else {
                    offline.syncOfflineUI();
                }
            }
        }
    } catch (err) {
        console.error('App init error:', err);
        ui.showNotification('Could not initialize application data: ' + err.message);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}

export default {
    config,
    db,
    repository,
    offline,
    pwa,
    saved,
    parsers,
    ncbi,
    charts,
    graph,
    builder,
    divergence,
    primers,
    ui,
    help
};
