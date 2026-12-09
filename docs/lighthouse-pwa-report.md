# Lighthouse & PWA Installability Report (Week 6)

**Target URL:** `http://localhost:4173/`  
**Form Factor:** Mobile (390x844, DPR: 3)  
**Lighthouse Version:** 13.7.0

## Lighthouse Category Scores

| Category | Score | Notes |
| :--- | :--- | :--- |
| **Best Practices** | **100%** | HTTPS/manifest/CSP clean, zero console errors |
| **Accessibility** | **92%** | ARIA labels on badges, 44px touch targets, semantic HTML |
| **SEO** | **91%** | Meta viewport, description, crawlable semantics |
| **Performance** | **62%** | Bundled local assets + Cytoscape/Chart.js runtime |

## Chromium PWA Installability Verification (CDP `Page.getAppManifest` & `Page.getInstallabilityErrors`)

| Check | Status | Details |
| :--- | :--- | :--- |
| **App Manifest** | **PASS (0 errors)** | `manifest.webmanifest` parsed with zero errors |
| **Installability** | **PASS (0 errors)** | Meets Chrome/Android/iOS PWA installability criteria |
| **Service Worker** | **PASS (`active` & controlling)** | Workbox `sw.js` precaches 25 entries (4,835.51 KiB) |
| **Icons** | **PASS** | `192x192` (`any`), `512x512` (`any`), `512x512` (`maskable`), `180x180` (`apple-touch-icon.png`) |
| **Standalone Display & Start URL** | **PASS** | `display: "standalone"`, `start_url: "./"`, 4 app shortcuts |
| **Offline Navigation & Caching** | **PASS** | `NavigationRoute` -> `index.html`; NCBI E-utilities configured `NetworkOnly` |

## Artifacts
- JSON Report: [`lighthouse-pwa-report.report.json`](./lighthouse-pwa-report.report.json)
- HTML Report: [`lighthouse-pwa-report.report.html`](./lighthouse-pwa-report.report.html)
- Mobile Install & Airplane Mode Guide: [`CLIENT_MOBILE_TESTING_GUIDE.md`](./CLIENT_MOBILE_TESTING_GUIDE.md)
