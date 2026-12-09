// Offline Connectivity Detection, UI Gating & Toast Helpers (Week 6)
import { esc } from './parsers.js';

let onlineState = (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean')
    ? navigator.onLine
    : true;

const listeners = new Set();

export function isOnline() {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return false;
    }
    return onlineState;
}

export function onConnectivityChange(cb) {
    if (typeof cb === 'function') listeners.add(cb);
    return () => listeners.delete(cb);
}

export function setOnlineState(nextOnline, reason = '') {
    const changed = onlineState !== nextOnline;
    onlineState = Boolean(nextOnline);
    syncOfflineUI(reason);
    if (changed) {
        listeners.forEach(cb => {
            try { cb(onlineState, reason); } catch (e) { /* ignore listener errors */ }
        });
    }
}

export function reportNetworkFailure(err) {
    const msg = String(err?.message || err || '');
    const isNetworkErr = !navigator.onLine
        || err instanceof TypeError
        || /failed to fetch|network|offline|internet|load failed|err_internet_disconnected|abort/i.test(msg);
    if (isNetworkErr) {
        setOnlineState(false, 'Network request unreachable');
        return true;
    }
    return false;
}

export function reportNetworkSuccess() {
    if (!onlineState && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        setOnlineState(true);
    }
}

export function syncOfflineUI(reason = '') {
    if (typeof document === 'undefined') return;
    const online = isOnline();

    // 1. Persistent Offline Banner
    const offlineBanner = document.getElementById('offline-banner');
    const offlineReasonEl = document.getElementById('offline-banner-reason');
    if (offlineBanner) {
        if (!online) {
            offlineBanner.classList.remove('hidden');
            if (offlineReasonEl) {
                offlineReasonEl.textContent = reason
                    ? `(${reason}) `
                    : '';
            }
        } else {
            offlineBanner.classList.add('hidden');
        }
    }

    // 2. Network-only pills & explanations ("Needs internet")
    document.querySelectorAll('.needs-internet-badge').forEach(el => {
        el.classList.toggle('hidden', online);
    });

    // 3. Disable network-only interactive buttons without silent queueing
    const networkSelectors = [
        '#search-submit-btn',
        '#qb-run-search-btn',
        '#primer-refresh-btn',
        '.primer-query-search-btn',
        '.primer-row-run-btn',
        '.my-query-run-btn',
        '.overflow-action-rerun',
        '.saved-query-rerun-btn'
    ];

    document.querySelectorAll(networkSelectors.join(', ')).forEach(btn => {
        if (!online) {
            if (!btn.dataset.offlineManaged) {
                btn.dataset.prevDisabled = btn.disabled ? '1' : '0';
                btn.dataset.prevTitle = btn.getAttribute('title') || '';
                btn.dataset.offlineManaged = '1';
            }
            btn.disabled = true;
            btn.setAttribute('aria-disabled', 'true');
            btn.setAttribute('title', 'Needs internet — live PubMed requests are unavailable offline');
            btn.classList.add('opacity-55', 'cursor-not-allowed');
        } else if (btn.dataset.offlineManaged === '1') {
            btn.disabled = btn.dataset.prevDisabled === '1';
            if (!btn.disabled) btn.removeAttribute('aria-disabled');
            if (btn.dataset.prevTitle) btn.setAttribute('title', btn.dataset.prevTitle);
            else btn.removeAttribute('title');
            btn.classList.remove('opacity-55', 'cursor-not-allowed');
            delete btn.dataset.offlineManaged;
            delete btn.dataset.prevDisabled;
            delete btn.dataset.prevTitle;
        }
    });
}

let undoTimer = null;
export function showUndoToast(message, onUndo) {
    if (typeof document === 'undefined') return;
    clearTimeout(undoTimer);

    let toast = document.getElementById('undo-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'undo-toast';
        document.body.appendChild(toast);
    }

    toast.className = 'fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 text-white px-4 py-2.5 rounded-xl shadow-2xl border border-slate-700 flex items-center gap-3 text-xs max-w-[92vw] animate-in fade-in slide-in-from-bottom duration-200';
    toast.innerHTML = `
        <span class="truncate font-medium">${esc(message)}</span>
        <button id="undo-toast-action-btn" type="button" class="px-3 py-1.5 min-h-[36px] bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg flex-shrink-0 cursor-pointer transition-colors">Undo</button>
        <button id="undo-toast-dismiss-btn" type="button" class="text-slate-400 hover:text-white px-1.5 py-1 font-bold text-sm leading-none cursor-pointer" aria-label="Dismiss">&times;</button>
    `;

    const dismiss = () => {
        clearTimeout(undoTimer);
        toast.classList.add('hidden');
    };

    const actionBtn = toast.querySelector('#undo-toast-action-btn');
    if (actionBtn) {
        actionBtn.onclick = async () => {
            dismiss();
            if (typeof onUndo === 'function') {
                await onUndo();
            }
        };
    }

    const dismissBtn = toast.querySelector('#undo-toast-dismiss-btn');
    if (dismissBtn) dismissBtn.onclick = dismiss;

    toast.classList.remove('hidden');
    undoTimer = setTimeout(dismiss, 8000);
}

export function initConnectivityMonitor() {
    if (typeof window === 'undefined') return;
    onlineState = typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : true;

    window.addEventListener('online', () => setOnlineState(true));
    window.addEventListener('offline', () => setOnlineState(false, 'Browser offline'));

    syncOfflineUI();
}

if (typeof window !== 'undefined') {
    window.isOnline = isOnline;
    window.setOnlineState = setOnlineState;
    window.syncOfflineUI = syncOfflineUI;
    window.showUndoToast = showUndoToast;
}
