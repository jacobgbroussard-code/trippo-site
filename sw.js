/* ==========================================================================
   Trippo Travel Planner - Lightweight Offline Service Worker
   sw.js
   ========================================================================== */

const CACHE_NAME = 'trippo-cache-v2.4.63';
const STATIC_ASSETS = [
    './',
    './index.html',
    './styles/main.css',
    './styles/components.css',
    './js/app.js',
    './js/state.js',
    './js/db.js',
    './js/maps.js',
    './js/planner.js',
    './js/places.js',
    './js/bookings.js',
    './js/wishlist.js',
    './js/tools.js',
    './js/places-autocomplete.js',
    './js/travel-payouts.js',
    './js/weather.js',
    './js/settings.js',
    './js/collab.js',
    './js/ai.js',
    './js/budget-estimator.js',
    './js/budget-tracker.js',
    './js/ai-plans.js',
    './js/day-planner.js',
    './js/day-trips.js',
    './js/travel-profile.js',
    './js/booking-import.js',
    './js/trip-checkup.js',
    './js/today.js',
    './js/fare-watch.js',
    './js/explore-layers.js',
    './js/memberships.js',
    './js/travel-days.js',
    './js/trip-docs.js',
    './js/sync.js',
    './js/error-report.js',
    './js/keyboard-access.js',
    './manifest.webmanifest',
    './apple-touch-icon.png',
    './apple-touch-icon-180x180.png',
    './icon-192.png',
    './icon-512.png',
    './fad.jpg',
    './fad.png',
    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
    'https://cdn.jsdelivr.net/npm/flatpickr@4.6.13/dist/flatpickr.min.css',
    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
    'https://cdn.jsdelivr.net/npm/sortablejs@1.15.7/Sortable.min.js',
    'https://cdn.jsdelivr.net/npm/flatpickr@4.6.13/dist/flatpickr.min.js',
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.3'
];

// Install: Cache core local assets and CDN dependencies
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            return cache.addAll(STATIC_ASSETS);
        }).then(() => self.skipWaiting())
    );
});

// Activate: Purge stale caches
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames
                    .filter((name) => name !== CACHE_NAME)
                    .map((name) => caches.delete(name))
            );
        }).then(() => self.clients.claim())
    );
});

// Fetch: Stale-while-revalidate for local static assets & CDN libraries, with offline navigation fallback
self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);

    // Bypass non-GET requests
    if (event.request.method !== 'GET') {
        return;
    }

    // Live streaming APIs & tile layers should not be cached in service worker
    // to avoid iOS WebKit tile blanking or memory exhaustion:
    if (
        url.hostname.includes('tile.openstreetmap.org') ||
        url.hostname.includes('basemaps.cartocdn.com') ||
        url.hostname.includes('api.mapbox.com') ||
        url.hostname.includes('tile.opentopomap.org') ||
        url.hostname.includes('tiles.openrailwaymap.org') ||
        url.hostname.includes('arcgisonline.com') ||
        url.hostname.includes('tile.waymarkedtrails.org') ||
        url.hostname.includes('open-meteo.com') ||
        url.hostname.includes('project-osrm.org') ||
        url.hostname.includes('nominatim.openstreetmap.org') ||
        url.hostname.includes('googleapis.com') ||
        url.hostname.includes('supabase.co') ||
        url.hostname.includes('wikipedia.org') ||
        url.hostname.includes('overpass') ||
        // live data: the cache-first branch below would answer with the previous response first
        // (yesterday's fares for the price-drop alerts) and keep every search typed in its cache
        url.hostname.includes('workers.dev') ||
        url.hostname.includes('photon.komoot.io')
    ) {
        return;
    }

    // HTML Navigation requests: Network-First with guaranteed cache fallback
    if (event.request.mode === 'navigate') {
        event.respondWith(
            fetch(event.request)
                .then((networkResponse) => {
                    if (networkResponse && networkResponse.status === 200) {
                        const responseToCache = networkResponse.clone();
                        caches.open(CACHE_NAME).then((cache) => {
                            cache.put(event.request, responseToCache);
                        });
                    }
                    return networkResponse;
                })
                .catch(async () => {
                    return (await caches.match(event.request)) || 
                           (await caches.match('./index.html')) || 
                           (await caches.match('./'));
                })
        );
        return;
    }

    // Trippo's own files (JS modules, CSS, images): Network-First with cache fallback for offline.
    // ES modules are imported without ?v= params, so cache-first could run a new app.js against
    // stale modules on the first launch after a deploy.
    if (url.origin === self.location.origin) {
        event.respondWith(
            // cache: 'no-cache' revalidates with the server (cheap 304s). GitHub Pages sends
            // max-age=600, so without it the browser HTTP cache serves pre-deploy modules for 10 min.
            fetch(event.request, { cache: 'no-cache' })
                .then((networkResponse) => {
                    if (networkResponse && networkResponse.status === 200) {
                        const responseToCache = networkResponse.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseToCache));
                    }
                    return networkResponse;
                })
                .catch(async () => (await caches.match(event.request)) || (await caches.match(event.request, { ignoreSearch: true })))
        );
        return;
    }

    // Version-pinned CDN dependencies: Cache-First with Network fallback / Stale-While-Revalidate
    event.respondWith(
        caches.match(event.request).then((cachedResponse) => {
            if (cachedResponse) {
                // Fetch in background to update cache if online
                fetch(event.request).then((networkResponse) => {
                    if (networkResponse && networkResponse.status === 200) {
                        caches.open(CACHE_NAME).then((cache) => {
                            cache.put(event.request, networkResponse);
                        });
                    }
                }).catch(() => {});
                return cachedResponse;
            }

            return fetch(event.request).then((networkResponse) => {
                if (networkResponse && networkResponse.status === 200) {
                    const responseToCache = networkResponse.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(event.request, responseToCache);
                    });
                }
                return networkResponse;
            });
        })
    );
});
