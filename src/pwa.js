// Service Worker Registration & Update Toast Flow via vite-plugin-pwa / workbox
import { registerSW } from 'virtual:pwa-register';

let triggerSwUpdate = null;

export function showPwaUpdateToast(onReload = null) {
    if (typeof document === 'undefined') return;
    let toast = document.getElementById('pwa-update-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'pwa-update-toast';
        document.body.appendChild(toast);
    }

    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.className = 'fixed top-4 right-4 z-50 bg-slate-900 text-white px-4 py-3 rounded-xl shadow-2xl border border-blue-500/60 flex items-center gap-3 text-xs max-w-sm animate-in fade-in slide-in-from-top duration-200';
    toast.innerHTML = `
        <i class="ph-fill ph-sparkle text-blue-400 text-lg flex-shrink-0" aria-hidden="true"></i>
        <div class="flex-1 min-w-0">
            <div class="font-bold text-white">Update available &mdash; reload</div>
            <div class="text-[11px] text-slate-300">A newer version of ResearchMiner is ready.</div>
        </div>
        <button id="pwa-update-reload-btn" type="button" class="min-h-[40px] px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg flex-shrink-0 transition-colors cursor-pointer">
            Reload
        </button>
        <button id="pwa-update-dismiss-btn" type="button" class="text-slate-400 hover:text-white p-1 font-bold text-sm leading-none cursor-pointer" aria-label="Dismiss update notification">&times;</button>
    `;

    const reloadBtn = toast.querySelector('#pwa-update-reload-btn');
    if (reloadBtn) {
        reloadBtn.onclick = async () => {
            if (typeof onReload === 'function') {
                await onReload();
            } else if (typeof triggerSwUpdate === 'function') {
                await triggerSwUpdate(true);
            } else {
                window.location.reload();
            }
        };
    }

    const dismissBtn = toast.querySelector('#pwa-update-dismiss-btn');
    if (dismissBtn) {
        dismissBtn.onclick = () => toast.classList.add('hidden');
    }

    toast.classList.remove('hidden');
}

export function initPWA() {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;

    try {
        triggerSwUpdate = registerSW({
            immediate: true,
            onNeedRefresh() {
                showPwaUpdateToast(() => triggerSwUpdate && triggerSwUpdate(true));
            },
            onOfflineReady() {
                window.__pwaOfflineReady = true;
            },
            onRegisterError(err) {
                console.warn('Service worker registration skipped/failed:', err);
            }
        });
        return triggerSwUpdate;
    } catch (e) {
        console.warn('PWA init skipped:', e);
        return null;
    }
}

if (typeof window !== 'undefined') {
    window.showPwaUpdateToast = showPwaUpdateToast;
}
