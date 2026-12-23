// Offline support for «فني السيارة»: network first, cached copy when offline.
const CACHE = 'car-tech-v24';
const FILES = ['index.html', 'car-tech/app.css', 'car-tech/icon.svg', 'car-tech/nosleep.mp4', 'car-tech/manifest.webmanifest',
  'car-tech/js/common/util.js', 'car-tech/js/common/store.js', 'car-tech/js/common/relay.js', 'car-tech/js/live/cast.js', 'car-tech/js/hw/transport.js', 'car-tech/js/hw/elm.js', 'car-tech/js/protocol/obd.js', 'car-tech/js/protocol/uds.js', 'car-tech/js/protocol/safety.js', 'car-tech/js/protocol/lufi.js', 'car-tech/js/makes/index.js', 'car-tech/js/makes/generic.js', 'car-tech/js/makes/gm/index.js', 'car-tech/js/makes/hyundai/index.js', 'car-tech/js/makes/gm/enhanced.js', 'car-tech/js/makes/gm/wiring.js', 'car-tech/js/makes/gm/dtc.js', 'car-tech/js/makes/gm/limits.js', 'car-tech/js/makes/gm/codes.js', 'car-tech/js/makes/gm/electric.js', 'car-tech/js/analysis/knowledge.js', 'car-tech/js/analysis/links.js', 'car-tech/js/scan/core.js', 'car-tech/js/vehicle/vin.js', 'car-tech/js/vehicle/vehicle.js', 'car-tech/js/vehicle/mods.js', 'car-tech/js/vehicle/program.js', 'car-tech/js/live/session.js', 'car-tech/js/live/poll.js', 'car-tech/js/analysis/analyst.js', 'car-tech/js/analysis/diag.js', 'car-tech/js/analysis/dtcdb.js', 'car-tech/js/analysis/session-findings.js', 'car-tech/js/analysis/verdict.js', 'car-tech/js/ai/ai.js', 'car-tech/js/reports/scan-report.js', 'car-tech/js/reports/session-report.js', 'car-tech/js/ui/app.js', 'car-tech/js/ui/voice.js', 'car-tech/js/ui/backup.js', 'car-tech/js/ui/nav.js', 'car-tech/js/ui/widgets.js', 'car-tech/js/ui/views-core.js', 'car-tech/js/ui/views-live.js', 'car-tech/js/ui/views-tools.js', 'car-tech/js/ui/views-wiring.js', 'car-tech/js/ui/views-analyst.js'];
// a file that did not arrive fails the install: the browser keeps the old worker, and its complete copy stays for offline use
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.hostname === 'api.anthropic.com') return;
  const own = u.origin === location.origin;
  // the app's own files are revalidated with the server every time (no stale mix of old and new
  // modules after an update); the cached copy is used only when offline
  const req = own && e.request.mode !== 'navigate' ? new Request(e.request, { cache: 'no-cache' }) : e.request;
  e.respondWith(fetch(req).then(r => { if (r.ok && (own || /fonts\.(googleapis|gstatic)\.com/.test(u.hostname))) { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); } return r; }).catch(() => caches.match(e.request).then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html') : undefined))));
});
