/* ==========================================================================
   Trippo Travel Planner - Maps & Overlays Engine
   js/maps.js
   ========================================================================== */

import { getActiveTrip, trips, activePlacesTripId, activePlacesStopIndex, showNotification, escapeHTML, escapeJS, getDistance, calculateTransitEstimate, safeGetStorage, safeSetStorage, isReducedMotion, icon } from './state.js';

export let plannerMap = null;
export let placesMap = null;
export let wishlistMap = null;

export let plannerHikingLayer = null;
export let wishlistHikingLayer = null;

export let pMarkers = [];
export let pLines = [];
export let cMarkers = [];
export let cLines = [];
export let wMarkers = [];

let activeRouteToken = null;
let routeTokenSeq = 0;
const osrmRouteCache = new Map(); // "profile|coords" -> GeoJSON geometry, newest last

const BASE_MAP_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
const BASE_MAP_OPTS = {
    maxZoom: 19,
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, DeLorme, NAVTEQ, USGS, Intermap, iPC, NRCAN, Esri Japan, METI, Esri China (Hong Kong), Esri (Thailand), TomTom, 2012'
};
const FALLBACK_MAP_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';

export const GOOGLE_MAPS_KEY = atob('QUl6YVN5Qk12bExzNXNmenJJcFFsZ216dzFZcVRjU2NnSXl6TERn');

export function getStreetViewUrl(lat, lon, width = 600, height = 300) {
    if (!lat || !lon) return '';
    return `https://maps.googleapis.com/maps/api/streetview?size=${width}x${height}&location=${lat},${lon}&fov=90&heading=0&pitch=0&key=${GOOGLE_MAPS_KEY}`;
}

export function openStreetViewModal(lat, lon, title = 'Street View') {
    if (!lat || !lon) {
        showNotification("Location coordinates not available.");
        return;
    }
    const modal = document.getElementById('streetview-modal');
    const img = document.getElementById('streetview-modal-img');
    const titleEl = document.getElementById('streetview-modal-title');
    const gmapsLink = document.getElementById('streetview-gmaps-link');

    if (titleEl) titleEl.innerText = title;
    if (img) {
        img.src = getStreetViewUrl(lat, lon, 640, 360);
    }
    if (gmapsLink) {
        gmapsLink.href = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}`;
    }
    if (modal) modal.style.display = 'flex';
}

export let baseLayers = { planner: null, places: null, wishlist: null };
const labelLayers = { planner: null, places: null, wishlist: null };
// Free key from https://carto.com/basemaps/apikey (public by design, like the Mapbox token).
const CARTO_KEY = 'cb1_459l_1_1ac1e85c030ff6961b6096e4';

// Default map style. Mapbox used to be the default, on a token shared by every user; it hit its
// usage limit in Oct 2026 and was revoked, so the default is CARTO Positron (closest look to
// Mapbox Light) and Mapbox styles only work with the user's own token (Settings).
export const DEFAULT_MAP_PROVIDER = 'carto-positron';
// When Mapbox refuses tiles (bad token / over the limit), use the matching CARTO style for a day
const MAPBOX_DOWN_KEY = 'trippo_mapbox_down';
const MAPBOX_TO_CARTO = { 'mapbox-light': 'carto-positron', 'mapbox-dark': 'carto-dark', 'mapbox-streets': 'carto-voyager', 'mapbox-outdoors': 'carto-voyager' };
const OLD_SHARED_MAPBOX = 'cGsuZXlKMUlqb2ljMjV2YjNCcGRIa2lMQ0poSWpvaVkyMTFlVE4xZDNFNU1ESTNNako2Y0hFNWIzbDFaamd3Y2lKOS51SnRoR0tnMmsweTJKOUtycTRvMWdB';
export function userMapboxKey() {
    const key = String(safeGetStorage('trippo_mapbox_key', '') || '').trim();
    try { if (btoa(key) === OLD_SHARED_MAPBOX) return ''; } catch (e) { /* non-latin text: not a token */ }
    return key;
}
const mapboxDown = () => Date.now() - (Number(safeGetStorage(MAPBOX_DOWN_KEY, 0)) || 0) < 24 * 3600 * 1000;
let mapboxErrors = 0;
function noteMapboxError() {
    if (++mapboxErrors < 4 || mapboxDown()) return;
    safeSetStorage(MAPBOX_DOWN_KEY, String(Date.now()));
    updateMapProvider();
}

// The base map the user picked in Settings: tile URL, options and (for some styles) a labels layer
export function tileSpec() {
    let provider = safeGetStorage('trippo_map_provider', DEFAULT_MAP_PROVIDER);
    const mapboxKey = userMapboxKey();
    if (provider.startsWith('mapbox') && (!mapboxKey || mapboxDown())) provider = MAPBOX_TO_CARTO[provider] || DEFAULT_MAP_PROVIDER;
    
    let url = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
    let opts = {
        maxZoom: 19,
        attribution: 'Tiles &copy; Esri &mdash; Source: Esri, DeLorme, NAVTEQ, USGS, Intermap, iPC, NRCAN, Esri Japan, METI, Esri China (Hong Kong), Esri (Thailand), TomTom, 2012'
    };

    const cartoAttribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';
    const esriCanvas = (base, ref) => {
        url = `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${base}/MapServer/tile/{z}/{y}/{x}`;
        labelsUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${ref}/MapServer/tile/{z}/{y}/{x}`;
        opts.attribution = 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ';
        opts.maxNativeZoom = 16;
    };
    let labelsUrl = null;

    // CARTO basemaps need a key since 2026 (without one every tile is an "API KEY REQUIRED"
    // image). With no key, use the closest free Esri styles instead.
    if (provider.startsWith('carto-') && CARTO_KEY) {
        const style = { 'carto-voyager': 'rastertiles/voyager', 'carto-positron': 'light_all', 'carto-dark': 'dark_all' }[provider] || 'rastertiles/voyager';
        url = `https://{s}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`;
        opts.attribution = cartoAttribution;
    } else if (provider === 'carto-voyager') {
        // default Esri street map
    } else if (provider === 'carto-positron') {
        esriCanvas('World_Light_Gray_Base', 'World_Light_Gray_Reference');
    } else if (provider === 'carto-dark') {
        esriCanvas('World_Dark_Gray_Base', 'World_Dark_Gray_Reference');
    } else if (provider === 'esri-topo') {
        url = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}';
    } else if (provider === 'esri-satellite') {
        url = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
        opts.attribution = 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community';
    } else if (provider === 'esri-natgeo') {
        url = 'https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}';
        opts.attribution = 'Tiles &copy; Esri &mdash; National Geographic, Esri, DeLorme, NAVTEQ, UNEP-WCMC, USGS, NASA, ESA, METI, NRCAN, GEBCO, NOAA, iPC';
        // Esri retired this basemap: past z12 most of the world returns a gray
        // "Map data not yet available" tile, so upscale z12 tiles instead
        opts.maxNativeZoom = 12;
    } else if (provider === 'opentopo') {
        url = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png';
        opts.attribution = 'Map data: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, <a href="http://viewfinderpanoramas.org">SRTM</a> | Map style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC-BY-SA</a>)';
        // OpenTopoMap only renders to z17; upscale beyond that instead of capping the map's zoom
        opts.maxNativeZoom = 17;
    } else if (provider === 'osm') {
        url = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
        opts.attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
    } else if (provider.startsWith('mapbox') && mapboxKey) {
        const style = provider.replace('mapbox-', '');
        const styleId = {
            'outdoors': 'outdoors-v12',
            'streets': 'streets-v12',
            'light': 'light-v11',
            'dark': 'dark-v11'
        }[style] || 'outdoors-v12';

        url = `https://api.mapbox.com/styles/v1/mapbox/${styleId}/tiles/256/{z}/{x}/{y}@2x?access_token=${mapboxKey}`;
        opts = {
            maxZoom: 19,
            attribution: '© <a href="https://www.mapbox.com/about/maps/">Mapbox</a> © <a href="http://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        };
    }

    return { url, opts, labelsUrl };
}

export function updateMapProvider() {
    const { url, opts, labelsUrl } = tileSpec();
    const replaceLayer = (mapObj, key) => {
        if (!mapObj) return;
        if (baseLayers[key]) mapObj.removeLayer(baseLayers[key]);
        if (labelLayers[key]) { mapObj.removeLayer(labelLayers[key]); labelLayers[key] = null; }
        if (labelsUrl) labelLayers[key] = L.tileLayer(labelsUrl, { maxZoom: 19, maxNativeZoom: 16, zIndex: 5 }).addTo(mapObj);
        baseLayers[key] = L.tileLayer(url, opts);
        baseLayers[key].on('tileerror', (error) => {
            if (url.includes('api.mapbox.com')) noteMapboxError();
            if (error.tile && !error.tile.dataset.fallback) {
                error.tile.dataset.fallback = 'true';
                const { z, x, y } = error.coords;
                error.tile.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`;
            }
        });
        baseLayers[key].addTo(mapObj);
        baseLayers[key].bringToBack();
    };

    replaceLayer(plannerMap, 'planner');
    replaceLayer(placesMap, 'places');
    replaceLayer(wishlistMap, 'wishlist');
}
window.updateMapProvider = updateMapProvider;

export function createBaseTileLayer(mapKey) {
    const layer = L.tileLayer('', { maxZoom: 19 });
    baseLayers[mapKey] = layer;
    return layer;
}

export const trainOverlayModes = { planner: 'off', wishlist: 'off' };
export const trainLayers = {
    planner: { standard: null, maxspeed: null },
    wishlist: { standard: null, maxspeed: null }
};

const mapObservers = new WeakMap();

export function attachMapResizeObserver(mapInstance, containerId) {
    if (!mapInstance || typeof ResizeObserver === 'undefined') return null;
    let container = null;
    try {
        container = typeof containerId === 'string'
            ? document.getElementById(containerId)
            : (mapInstance.getContainer ? mapInstance.getContainer() : null);
    } catch (e) {
        return null;
    }
    if (!container) return null;
    if (container._trippoObserverAttached) return null;
    container._trippoObserverAttached = true;

    let debounceTimer = null;
    const ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
            const width = entry.contentRect.width;
            const height = entry.contentRect.height;
            if (width > 0 && height > 0) {
                if (mapInstance && typeof mapInstance.invalidateSize === 'function') {
                    mapInstance.invalidateSize({ debounceMove: true });
                }
                if (mapInstance && mapInstance._pendingBounds && typeof mapInstance.fitBounds === 'function') {
                    try {
                        mapInstance.fitBounds(mapInstance._pendingBounds, { padding: [40, 40], maxZoom: mapInstance._pendingMaxZoom || 14 });
                        mapInstance._pendingBounds = null;
                    } catch (e) {}
                }
                clearTimeout(debounceTimer);
                debounceTimer = setTimeout(() => {
                    if (mapInstance && typeof mapInstance.invalidateSize === 'function') {
                        mapInstance.invalidateSize({ debounceMove: true });
                    }
                }, 200);
            }
        }
    });

    ro.observe(container);
    mapObservers.set(mapInstance, ro);
    return ro;
}

export function safeInvalidate(mapInstance, extraDelay = 0) {
    if (!mapInstance) return;
    setTimeout(() => {
        requestAnimationFrame(() => {
            if (mapInstance && typeof mapInstance.invalidateSize === 'function') {
                mapInstance.invalidateSize();
            }
        });
    }, extraDelay);
}

// Zooming out stops where the world still fills the map, so it never shows rows of tiny repeated worlds.
// Sideways panning stays free (legs across the Pacific are drawn past ±180°); the grey above and below the
// world can't be dragged into.
export function limitWorldZoom(map) {
    if (!map || map._trippoWorldLimit) return;
    map._trippoWorldLimit = true;
    map.setMaxBounds([[-85, -540], [85, 540]]);
    map.options.maxBoundsViscosity = 1;
    const apply = () => {
        const size = map.getSize();
        if (!size.x || !size.y) return;
        const z = Math.max(1, Math.ceil(Math.log2(Math.max(size.x, size.y) / 256)));
        if (map.getMinZoom() !== z) map.setMinZoom(z);
    };
    map.on('resize', apply);
    apply();
}

export function setPlannerMap(m) { plannerMap = m; }
export function setPlacesMap(m) { placesMap = m; }
export function setWishlistMap(m) { wishlistMap = m; }

// The buttons and Layers menu sit inside the map's element, so without this a tap on them also counts
// as a tap on the map (on the Wishlist map that dropped a new pin).
function shieldMapControls(map) {
    [...map.getContainer().children].forEach(el => {
        if (![...el.classList].some(c => c.startsWith('leaflet-'))) L.DomEvent.disableClickPropagation(el);
    });
}

export function initPlannerMap() {
    if (!plannerMap && typeof L !== 'undefined') {
        const el = document.getElementById('planner-map');
        if (el) {
            plannerMap = L.map('planner-map', {
                tap: false,
                zoomAnimation: !isReducedMotion(),
                fadeAnimation: !isReducedMotion(),
                markerZoomAnimation: !isReducedMotion(),
                zoomControl: true,
                fullscreenControl: false,
                dragging: true,
                touchZoom: true,
                scrollWheelZoom: true,
                doubleClickZoom: true,
                boxZoom: true
            }).setView([30.2241, -92.0198], 3);
            limitWorldZoom(plannerMap);
            shieldMapControls(plannerMap);
            createBaseTileLayer('planner').addTo(plannerMap);
            updateMapProvider();
            attachMapResizeObserver(plannerMap, 'planner-map');
            setTimeout(() => { if (window.restoreExploreLayers) window.restoreExploreLayers('planner'); }, 400);
        }
    }
    if (plannerMap) {
        window.plannerMap = plannerMap;
        attachMapResizeObserver(plannerMap, 'planner-map');
        [50, 150, 300, 500].forEach(d => safeInvalidate(plannerMap, d));
    }
    return plannerMap;
}

export function initPlacesMap() {
    if (!placesMap && typeof L !== 'undefined') {
        const el = document.getElementById('places-map');
        if (el) {
            placesMap = L.map('places-map', {
                tap: false,
                zoomAnimation: !isReducedMotion(),
                fadeAnimation: !isReducedMotion(),
                markerZoomAnimation: !isReducedMotion(),
                zoomControl: true,
                fullscreenControl: false,
                dragging: true,
                touchZoom: true,
                scrollWheelZoom: true,
                doubleClickZoom: true,
                boxZoom: true
            }).setView([30.2241, -92.0198], 12);
            limitWorldZoom(placesMap);
            shieldMapControls(placesMap);
            createBaseTileLayer('places').addTo(placesMap);
            updateMapProvider();
            attachMapResizeObserver(placesMap, 'places-map');
            setTimeout(() => { if (window.restoreExploreLayers) window.restoreExploreLayers('places'); }, 400);
        }
    }
    if (placesMap) {
        window.placesMap = placesMap;
        attachMapResizeObserver(placesMap, 'places-map');
        [50, 150, 300, 500].forEach(d => safeInvalidate(placesMap, d));
    }
    return placesMap;
}

export function initWishlistMap() {
    if (!wishlistMap && typeof L !== 'undefined') {
        const el = document.getElementById('wishlist-map');
        if (el) {
            wishlistMap = L.map('wishlist-map', {
                tap: false,
                zoomAnimation: !isReducedMotion(),
                fadeAnimation: !isReducedMotion(),
                markerZoomAnimation: !isReducedMotion(),
                zoomControl: true,
                fullscreenControl: false,
                dragging: true,
                touchZoom: true,
                scrollWheelZoom: true,
                doubleClickZoom: true,
                boxZoom: true
            }).setView([20, 0], 2);
            limitWorldZoom(wishlistMap);
            shieldMapControls(wishlistMap);
            createBaseTileLayer('wishlist').addTo(wishlistMap);
            updateMapProvider();
            attachMapResizeObserver(wishlistMap, 'wishlist-map');
            setTimeout(() => { if (window.restoreExploreLayers) window.restoreExploreLayers('wishlist'); }, 400);
            if (window.handleWishlistMapClick) {
                wishlistMap.on('click', window.handleWishlistMapClick);
            }
        }
    }
    if (wishlistMap) {
        window.wishlistMap = wishlistMap;
        attachMapResizeObserver(wishlistMap, 'wishlist-map');
        [50, 150, 300, 500].forEach(d => safeInvalidate(wishlistMap, d));
    }
    return wishlistMap;
}

export function cycleTrainOverlay(target) {
    const map = target === 'wishlist' ? wishlistMap : plannerMap;
    const btn = document.getElementById(target === 'wishlist' ? 'wishlist-train-btn' : 'planner-train-btn');
    if (!map) return;

    if (!trainLayers[target].standard) {
        trainLayers[target].standard = L.tileLayer('https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png', {
            maxZoom: 19,
            opacity: 0.85,
            zIndex: 1000,
            attribution: '&copy; OpenRailwayMap'
        });
    }
    if (!trainLayers[target].maxspeed) {
        trainLayers[target].maxspeed = L.tileLayer('https://tiles.openrailwaymap.org/maxspeed/{z}/{x}/{y}.png', {
            maxZoom: 19,
            opacity: 0.85,
            zIndex: 1000,
            attribution: '&copy; OpenRailwayMap'
        });
    }

    const current = trainOverlayModes[target];
    if (current === 'off') {
        trainOverlayModes[target] = 'standard';
        map.addLayer(trainLayers[target].standard);
        setLayerState(target, 'train', 'Standard');
        showNotification("Standard Railway overlay active");
    } else if (current === 'standard') {
        map.removeLayer(trainLayers[target].standard);
        trainOverlayModes[target] = 'maxspeed';
        map.addLayer(trainLayers[target].maxspeed);
        setLayerState(target, 'train', 'Speed');
        showNotification("Speed overlay active");
    } else {
        map.removeLayer(trainLayers[target].maxspeed);
        trainOverlayModes[target] = 'off';
        setLayerState(target, 'train', 'Off');
        showNotification("Train overlays hidden");
    }
}

// Settings → Map Engine can hide the overlay buttons. Hiding one also turns that overlay off,
// so nothing is left on a map without a button to remove it.
const OVERLAY_BUTTON_DEFAULTS = { trains: true, trails: true, alltrails: true };

export function getOverlayButtonPrefs() {
    try {
        return { ...OVERLAY_BUTTON_DEFAULTS, ...JSON.parse(safeGetStorage('trippo_map_overlay_buttons', '{}')) };
    } catch (e) {
        return { ...OVERLAY_BUTTON_DEFAULTS };
    }
}

export function applyOverlayButtonPrefs() {
    const prefs = getOverlayButtonPrefs();
    Object.keys(OVERLAY_BUTTON_DEFAULTS).forEach(k => document.body.classList.toggle(`hide-map-btn-${k}`, !prefs[k]));
}

export function setOverlayButtonVisible(kind, visible) {
    const prefs = getOverlayButtonPrefs();
    prefs[kind] = !!visible;
    safeSetStorage('trippo_map_overlay_buttons', JSON.stringify(prefs));
    applyOverlayButtonPrefs();
    if (visible) return;
    ['planner', 'wishlist'].forEach(target => {
        const map = target === 'wishlist' ? wishlistMap : plannerMap;
        if (!map) return;
        if (kind === 'trains') {
            if (target === 'planner' && window.setExploreLayer) window.setExploreLayer('planner', 'hsr', false);
            Object.values(trainLayers[target]).forEach(l => { if (l) map.removeLayer(l); });
            trainOverlayModes[target] = 'off';
            setLayerState(target, 'train', 'Off');
        } else if (kind === 'trails') {
            const layer = target === 'wishlist' ? wishlistHikingLayer : plannerHikingLayer;
            if (layer) map.removeLayer(layer);
            setLayerState(target, 'trails', 'Off');
        }
    });
}

// Settings → Default map view: 'fit' (trip / pins, the default), 'location' or 'world'.
export function getDefaultMapView() {
    const v = safeGetStorage('trippo_map_default_view', 'fit');
    return ['fit', 'location', 'world'].includes(v) ? v : 'fit';
}

// Returns true when it has positioned the map, so the caller should skip its own fit.
export function applyDefaultMapView(map, context) {
    if (!map) return false;
    const pref = getDefaultMapView();
    if (pref === 'world') {
        map.setView([20, 0], 2, { animate: false });
        return true;
    }
    if (pref === 'location') {
        // Fit once, then let the GPS fix move the map; later redraws keep the user's view.
        if (map._trippoAutoLocated) return true;
        map._trippoAutoLocated = true;
        if (activeGpsContext !== context) setTimeout(() => toggleUserLocation(context), 0);
    }
    return false;
}

// --- Layers menu (trails, trains, AllTrails) on the Route and Wishlist maps ---
function setLayerState(target, kind, text) {
    const el = document.getElementById(`${target}-${kind}-state`);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('on', text !== 'Off');
    refreshLayersButton(target);
}

// The Layers button is highlighted while anything in its menu is on
export function refreshLayersButton(target) {
    const menu = document.getElementById(`${target}-layers-menu`);
    document.getElementById(`${target}-layers-btn`)?.classList.toggle('layers-active', !!(menu && menu.querySelector('.layers-state.on')));
}

function closeLayersOnOutside(e) {
    if (!e.target.closest('.map-layers-wrap')) closeLayersMenus();
}

export function closeLayersMenus() {
    document.querySelectorAll('.map-layers-menu.open').forEach(m => m.classList.remove('open'));
    document.querySelectorAll('.map-layers-wrap > .map-btn').forEach(b => b.setAttribute('aria-expanded', 'false'));
    document.removeEventListener('pointerdown', closeLayersOnOutside, true);
}

export function toggleLayersMenu(target, e) {
    if (e) e.stopPropagation();
    const menu = document.getElementById(`${target}-layers-menu`);
    if (!menu) return;
    const open = !menu.classList.contains('open');
    closeLayersMenus();
    if (!open) return;
    menu.classList.add('open');
    document.getElementById(`${target}-layers-btn`)?.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', closeLayersOnOutside, true);
}

export function toggleTrails(target) {
    const map = target === 'wishlist' ? wishlistMap : plannerMap;
    if (!map) return;

    let layer = target === 'wishlist' ? wishlistHikingLayer : plannerHikingLayer;
    if (!layer) {
        layer = L.tileLayer('https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png', {
            maxZoom: 18,
            opacity: 0.85,
            zIndex: 900,
            attribution: '&copy; Waymarked Trails'
        });
        if (target === 'wishlist') wishlistHikingLayer = layer;
        else plannerHikingLayer = layer;
    }

    if (map.hasLayer(layer)) {
        map.removeLayer(layer);
        setLayerState(target, 'trails', 'Off');
        showNotification("Hiking trails overlay hidden");
    } else {
        map.addLayer(layer);
        setLayerState(target, 'trails', 'On');
        showNotification("🥾 Waymarked Hiking Trails active");
    }
}

export function openAllTrailsNearCenter(target = 'wishlist') {
    const map = target === 'places' ? placesMap : wishlistMap;
    if (!map) return;
    const center = map.getCenter();
    const clampedLatMax = Math.min(85, center.lat + 0.3);
    const clampedLatMin = Math.max(-85, center.lat - 0.3);
    const lngMax = center.lng + 0.3;
    const lngMin = center.lng - 0.3;
    const url = `https://www.alltrails.com/explore?b_tl_lat=${clampedLatMax}&b_tl_lng=${lngMin}&b_br_lat=${clampedLatMin}&b_br_lng=${lngMax}`;
    window.open(url, '_blank');
}

// --- SHORTEST ROUTE PATH & ANTIMERIDIAN INTERPOLATION ---
export function getShortestRoutePath(lat1, lon1, lat2, lon2) {
    let l1 = Number(lon1);
    let l2 = Number(lon2);
    let lt1 = Number(lat1);
    let lt2 = Number(lat2);

    while (l1 > 180) l1 -= 360;
    while (l1 < -180) l1 += 360;
    while (l2 > 180) l2 -= 360;
    while (l2 < -180) l2 += 360;

    const diff = l2 - l1;

    // Standard case: shortest path does NOT cross the antimeridian
    if (Math.abs(diff) <= 180) {
        return {
            crossesAntimeridian: false,
            latlngs: [[lt1, l1], [lt2, l2]],
            midLat: (lt1 + lt2) / 2,
            midLon: (l1 + l2) / 2
        };
    }

    // Antimeridian crossing:
    if (diff > 180) {
        // Traveler is heading WEST from l1 (e.g. -118) across -180 into eastern hemisphere to l2 (e.g. +140)
        const totalSpan = 360 - diff;
        const dToDateLine = Math.abs(-180 - l1);
        const t = dToDateLine / totalSpan;
        const latEdge = lt1 + t * (lt2 - lt1);

        const halfSpan = totalSpan / 2;
        const midLon = (halfSpan <= dToDateLine) ? (l1 - halfSpan) : (180 - (halfSpan - dToDateLine));
        const midLat = (lt1 + lt2) / 2;

        const latlngs = [
            [[lt1, l1], [latEdge, -180]],
            [[latEdge, 180], [lt2, l2]],
            // Mirrored/wrapped segments so the line stays connected during world panning
            [[latEdge, -180], [lt2, l2 - 360]],
            [[lt1, l1 + 360], [latEdge, 180]]
        ];

        return {
            crossesAntimeridian: true,
            latlngs,
            midLat,
            midLon
        };
    } else {
        // diff < -180: Traveler is heading EAST from l1 (e.g. +140) across +180 into western hemisphere to l2 (e.g. -118)
        const totalSpan = 360 + diff;
        const dToDateLine = 180 - l1;
        const t = dToDateLine / totalSpan;
        const latEdge = lt1 + t * (lat2 - lt1);

        const halfSpan = totalSpan / 2;
        const midLon = (halfSpan <= dToDateLine) ? (l1 + halfSpan) : (-180 + (halfSpan - dToDateLine));
        const midLat = (lt1 + lt2) / 2;

        const latlngs = [
            [[lt1, l1], [latEdge, 180]],
            [[latEdge, -180], [lt2, l2]],
            // Mirrored/wrapped segments so the line stays connected during world panning
            [[lt1, l1 - 360], [latEdge, -180]],
            [[latEdge, 180], [lt2, l2 + 360]]
        ];

        return {
            crossesAntimeridian: true,
            latlngs,
            midLat,
            midLon
        };
    }
}

// Stops from older or partial data can lack coordinates; Leaflet throws on those.
export const hasCoords = s => !!s && Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lon)) && s.lat !== null && s.lon !== null && !(s.lat === 0 && s.lon === 0);

// --- Route map legs: there-and-back colors, heading badges, selected leg ---
const LEG_COLORS = {
    out: { base: '#124b43', hi: '#10b981' },
    back: { base: '#c2410c', hi: '#f97316' }
};
const LEG_GLYPHS = { plane: 'plane', train: 'train', bus: 'bus', car: 'car' };
let plannerLegs = [];
let plannerStopDots = [];
let plannerLegsTripId = null;
let selectedPlannerLeg = null; // { tripId, key }, survives redraws
// Route lines and stop dots are drawn on a canvas: iPhone Safari sometimes stops repainting SVG lines
// after they change, leaving legs missing until the next full redraw
let plannerRouteRenderer = null;
function routeRenderer() {
    if (!plannerRouteRenderer || plannerRouteRenderer._map !== plannerMap) plannerRouteRenderer = L.canvas({ padding: 0.5, tolerance: 6 });
    return plannerRouteRenderer;
}

const mercY = lat => Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * Math.PI / 360)) * 180 / Math.PI;
const unMercY = y => (2 * Math.atan(Math.exp(y * Math.PI / 180)) - Math.PI / 2) * 180 / Math.PI;
const wrapLon = lon => ((lon + 180) % 360 + 360) % 360 - 180;

// One leg the short way round, worked out in map (Mercator) space so the heading matches the screen
// (0 = up/north, 90 = right/east). bow > 0 bends it to the right of travel, so a way back on the same
// route bends the other way and the two show as separate arcs. Past the date line it also returns a
// copy one world over, like getShortestRoutePath's mirrored segments.
export function plannerLegPath(a, b, bow = 0) {
    const x1 = wrapLon(Number(a.lon));
    let x2 = Number(b.lon);
    while (x2 - x1 > 180) x2 -= 360;
    while (x2 - x1 < -180) x2 += 360;
    const y1 = mercY(Number(a.lat)), y2 = mercY(Number(b.lat));
    const dx = x2 - x1, dy = y2 - y1;
    const heading = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
    const cx = (x1 + x2) / 2 + dy * bow, cy = (y1 + y2) / 2 - dx * bow;
    const steps = bow ? 32 : 1;
    const pts = [];
    for (let s = 0; s <= steps; s++) {
        const t = s / steps, u = 1 - t;
        pts.push([unMercY(u * u * y1 + 2 * u * t * cy + t * t * y2), u * u * x1 + 2 * u * t * cx + t * t * x2]);
    }
    const mid = [unMercY(0.25 * y1 + 0.5 * cy + 0.25 * y2), 0.25 * x1 + 0.5 * cx + 0.25 * x2];
    const shift = pts.some(p => p[1] > 180) ? -360 : pts.some(p => p[1] < -180) ? 360 : 0;
    return {
        latlngs: shift ? [pts, pts.map(p => [p[0], p[1] + shift])] : pts,
        mids: shift ? [mid, [mid[0], mid[1] + shift]] : [mid],
        heading
    };
}

function legLineStyle(leg, state) {
    const c = LEG_COLORS[leg.back ? 'back' : 'out'];
    if (state === 'selected') return { color: c.hi, weight: 6, opacity: 1, dashArray: null };
    return { color: c.base, weight: state === 'hover' ? 6 : 5, opacity: state === 'dim' ? 0.55 : state === 'hover' ? 1 : 0.85, dashArray: '8, 8' };
}

function legBadgeHTML(leg, heading) {
    const c = LEG_COLORS[leg.back ? 'back' : 'out'];
    const vars = `--leg-base:${c.base};--leg-hi:${c.hi}`;
    const h = Math.round(heading);
    if (!leg.method) {
        // no travel booked yet: a small arrow showing which way the leg goes
        return `<div class="route-leg-badge route-leg-dot" style="${vars}"><span class="route-leg-disc" style="transform:rotate(${h}deg)"><svg class="ico ico-only" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5l6.5 13l-6.5 -3.5l-6.5 3.5z"/></svg></span></div>`;
    }
    const glyph = LEG_GLYPHS[leg.method] || 'navigation';
    // The plane and arrow turn to the heading; side-view vehicles face right, so they flip when heading west
    const turn = glyph === 'plane' ? `rotate(${h - 90}deg)` : glyph === 'navigation' ? `rotate(${h}deg)` : (h > 180 ? 'scaleX(-1)' : 'none');
    return `<div class="route-leg-badge route-leg-${glyph}" style="${vars}"><span class="route-leg-disc"><svg class="ico ico-only" style="transform:${turn}" aria-hidden="true"><use href="#i-${glyph}"></use></svg></span><span class="route-leg-heading" style="transform:rotate(${h}deg)"></span></div>`;
}

function paintPlannerLegs(hoverKey = null) {
    const sel = selectedPlannerLeg && selectedPlannerLeg.tripId === plannerLegsTripId ? selectedPlannerLeg.key : null;
    let selectedLeg = null;
    plannerLegs.forEach(leg => {
        const state = leg.key === sel ? 'selected' : leg.key === hoverKey ? 'hover' : sel ? 'dim' : 'normal';
        if (state === 'selected') selectedLeg = leg;
        leg.lines.forEach(l => l.setStyle(legLineStyle(leg, state)));
        leg.glows.forEach(g => g.setStyle(state === 'selected' ? { opacity: 0.9, weight: 13 } : { opacity: 0, weight: 18 }));
        leg.badges.forEach(m => {
            const el = m.getElement && m.getElement();
            if (el) {
                el.classList.toggle('is-selected', state === 'selected');
                el.classList.toggle('is-dim', state === 'dim');
            }
            m.setZIndexOffset(state === 'selected' ? 2000 : 1000);
        });
    });
    sizePlannerLegBadges();
    if (selectedLeg) {
        selectedLeg.glows.forEach(g => g.bringToFront());
        selectedLeg.lines.forEach(l => l.bringToFront());
        plannerStopDots.forEach(d => d.bringToFront());
    }
}

// Badges on legs that are only a few pixels long at this zoom would pile up on the stop dots: hide them
function sizePlannerLegBadges() {
    if (!plannerMap || !plannerMap._loaded) return;
    plannerLegs.forEach(leg => {
        const p1 = plannerMap.latLngToLayerPoint(leg.ends[0]), p2 = plannerMap.latLngToLayerPoint(leg.ends[1]);
        const tiny = p1.distanceTo(p2) < 72;
        leg.badges.forEach(m => { const el = m.getElement && m.getElement(); if (el) el.classList.toggle('is-tiny', tiny); });
    });
}

// Highlight the leg leaving stop `index` (the list's distance badges call this too)
export function highlightPlannerLeg(index) {
    const leg = plannerLegs.find(l => l.i === index && !l.virtual);
    if (!leg) return;
    selectedPlannerLeg = { tripId: plannerLegsTripId, key: leg.key };
    paintPlannerLegs();
}

export function clearPlannerLegHighlight() {
    if (!selectedPlannerLeg) return;
    selectedPlannerLeg = null;
    paintPlannerLegs();
}

// What the Route map fits to. A just-added stop: it and its neighbours, so its new legs are in view.
// Otherwise the trip, leaving out a far-away home at either end: at world zoom a whole China route is
// a few pixels wide and its city-to-city legs look missing.
function plannerFitBounds(stops, opts) {
    const km = (p, q) => getDistance(Number(p.lat), Number(p.lon), Number(q.lat), Number(q.lon));
    const at = p => [Number(p.lat), Number(p.lon)];
    if (opts && opts.focusStopId) {
        const i = stops.findIndex(st => st.id === opts.focusStopId);
        const st = stops[i];
        if (st && hasCoords(st)) {
            const near = [st, stops[i - 1], stops[i + 1]].filter(p => p && hasCoords(p) && km(p, st) < 2500);
            return { bounds: L.latLngBounds(near.map(at)), maxZoom: 9 };
        }
    }
    const located = stops.filter(hasCoords);
    const farFromRest = st => {
        const others = located.filter(o => km(o, st) > 25);
        return others.length > 0 && Math.min(...others.map(o => km(o, st))) > 2500;
    };
    const core = located.filter((st, n) => !((n === 0 || n === located.length - 1) && farFromRest(st)));
    const use = core.length >= 2 ? core : located;
    return { bounds: L.latLngBounds(use.map(at)), maxZoom: 14 };
}

// The stops the Route map was last fitted to; a redraw with the same stops (e.g. coming back to the
// Route tab) keeps whatever view the user has
let plannerFitKey = '';

// keepMapView: redraw without re-fitting the map (reordering keeps the same stops, so the view stays put)
// focusStopId: fit the map to that (just-added) stop and its neighbours
export function drawPlannerMapRoute(opts = {}) {
    if (!plannerMap) return;
    const keepView = !!(opts && opts.keepMapView === true && plannerMap._loaded);
    pMarkers.forEach(m => plannerMap.removeLayer(m));
    pLines.forEach(p => plannerMap.removeLayer(p));
    pMarkers = [];
    pLines = [];
    plannerLegs = [];
    plannerStopDots = [];

    const trip = getActiveTrip();
    if (!trip || !trip.stops || trip.stops.length === 0) return;
    const stops = trip.stops;
    plannerLegsTripId = trip.id;

    if (!plannerMap._trippoLegClickHooked) {
        plannerMap._trippoLegClickHooked = true;
        plannerMap.on('click', clearPlannerLegHighlight);
        plannerMap.on('zoomend', sizePlannerLegBadges);
    }

    const legs = [];
    for (let i = 0; i < stops.length - 1; i++) {
        const a = stops[i], b = stops[i + 1];
        if (!hasCoords(a) || !hasCoords(b)) continue;
        legs.push({ i, a, b, key: `${a.id || i}>${b.id || i + 1}`, method: (a.transit && a.transit.method) || '', back: false, paired: false });
    }
    // A leg that retraces an earlier one in reverse is the way back: its own color, and both bow apart
    const len = l => getDistance(l.a.lat, l.a.lon, l.b.lat, l.b.lon);
    const sameSpot = (p, q, d) => getDistance(p.lat, p.lon, q.lat, q.lon) <= Math.max(40, d * 0.12);
    legs.forEach((leg, n) => {
        const d = len(leg);
        const earlier = legs.slice(0, n).find(o => sameSpot(o.a, leg.b, d) && sameSpot(o.b, leg.a, d));
        if (earlier) { leg.back = !earlier.back; leg.paired = earlier.paired = true; }
    });
    // A round-trip flight booked on one leg also draws its way back, unless the trip already has that leg
    legs.slice().forEach((leg, n) => {
        const t = leg.a.transit;
        if (leg.method !== 'plane' || !t || t.flightType !== 'rt') return;
        const d = len(leg);
        if (legs.slice(n + 1).some(o => sameSpot(o.a, leg.b, d) && sameSpot(o.b, leg.a, d))) return;
        leg.paired = true;
        legs.push({ i: leg.i, a: leg.b, b: leg.a, key: `${leg.key}:rt`, method: 'plane', back: true, paired: true, virtual: true });
    });

    legs.forEach(leg => {
        const path = plannerLegPath(leg.a, leg.b, leg.paired ? 0.16 : 0);
        const open = () => {
            selectedPlannerLeg = { tripId: trip.id, key: leg.key };
            paintPlannerLegs();
            if (window.openTransitBookingModal) window.openTransitBookingModal(leg.i);
        };
        const hover = () => paintPlannerLegs(leg.key);
        const unhover = () => paintPlannerLegs();
        // wide see-through line under the dashes: easier to tap, and the glow when selected
        const glow = L.polyline(path.latlngs, { renderer: routeRenderer(), color: '#ffffff', weight: 18, opacity: 0, bubblingMouseEvents: false }).addTo(plannerMap);
        const line = L.polyline(path.latlngs, { renderer: routeRenderer(), ...legLineStyle(leg, 'normal'), bubblingMouseEvents: false }).addTo(plannerMap);
        [glow, line].forEach(l => { l.on('click', open); l.on('mouseover', hover); l.on('mouseout', unhover); });
        pLines.push(glow, line);
        leg.glows = [glow];
        leg.lines = [line];
        const pts = path.latlngs[0] && Array.isArray(path.latlngs[0][0]) ? path.latlngs[0] : path.latlngs;
        leg.ends = [pts[0], pts[pts.length - 1]];
        leg.badges = path.mids.map(([lat, lon]) => {
            const marker = L.marker([lat, lon], {
                icon: L.divIcon({ className: 'transit-div-icon route-leg-icon', html: legBadgeHTML(leg, path.heading), iconSize: [40, 40], iconAnchor: [20, 20] }),
                zIndexOffset: 1000,
                keyboard: false
            }).addTo(plannerMap);
            marker.on('click', open);
            marker.on('mouseover', hover);
            marker.on('mouseout', unhover);
            pMarkers.push(marker);
            return marker;
        });
        plannerLegs.push(leg);
    });

    // Stop dots go on top of the lines
    const bounds = L.latLngBounds();
    stops.forEach((stop, stopIndex) => {
        if (!hasCoords(stop)) return;
        const marker = L.circleMarker([stop.lat, stop.lon], {
            renderer: routeRenderer(),
            radius: 8,
            fillColor: "#124b43",
            color: "#ffffff",
            weight: 2.5,
            fillOpacity: 1
        }).addTo(plannerMap);
        marker.bindPopup(`<div style="font-weight:700; font-size:14px; color:#124b43; padding:2px 0;"><svg class="ico" aria-hidden="true"><use href="#i-map-pin"></use></svg>${escapeHTML(stop.name)}</div><div style="font-size:12px; color:#555;">${stop.nights} Night${stop.nights !== 1 ? 's' : ''}</div>`);
        marker.stopIndex = stopIndex; // pMarkers also holds transit icons and skips unmapped stops
        pMarkers.push(marker);
        plannerStopDots.push(marker);
        bounds.extend([stop.lat, stop.lon]);
    });

    if (selectedPlannerLeg && selectedPlannerLeg.tripId === trip.id) {
        if (plannerLegs.some(l => l.key === selectedPlannerLeg.key)) paintPlannerLegs();
        else selectedPlannerLeg = null;
    }
    sizePlannerLegBadges();

    const fit = plannerFitBounds(stops, opts);
    const focus = !!(opts && opts.focusStopId);
    const fitKey = `${trip.id}|${stops.map(st => `${st.id || st.name}:${Number(st.lat).toFixed(3)},${Number(st.lon).toFixed(3)}`).join(';')}`;
    const unchanged = fitKey === plannerFitKey && plannerMap._loaded;
    plannerFitKey = fitKey;
    requestAnimationFrame(() => {
        if (plannerMap) {
            plannerMap.invalidateSize();
            if (keepView || (unchanged && !focus)) return;
            const size = plannerMap.getSize ? plannerMap.getSize() : null;
            if (!(opts && opts.focusStopId) && applyDefaultMapView(plannerMap, 'planner')) {
                plannerMap._pendingBounds = null;
            } else if (fit.bounds.isValid()) {
                if (!size || size.x === 0 || size.y === 0) {
                    plannerMap._pendingBounds = fit.bounds;
                    plannerMap._pendingMaxZoom = fit.maxZoom;
                } else {
                    plannerMap.fitBounds(fit.bounds, { padding: [40, 40], maxZoom: fit.maxZoom });
                    plannerMap._pendingBounds = null;
                }
            }
        }
    });
}

export function getPlaceModeStyle(mode) {
    if (mode === 'driving') {
        return {
            color: '#2563eb',
            weight: 5,
            opacity: 0.9,
            dashArray: null,
            borderColor: '#2563eb',
            emoji: '🚗'
        };
    } else if (mode === 'transit') {
        return {
            color: '#8b5cf6',
            weight: 5,
            opacity: 0.9,
            dashArray: '8, 6',
            borderColor: '#8b5cf6',
            emoji: '🚆'
        };
    } else {
        return {
            color: '#10b981',
            weight: 5,
            opacity: 0.9,
            dashArray: '6, 6',
            borderColor: '#10b981',
            emoji: '🚶'
        };
    }
}

export let activeSegmentPopupPlaceId = null;
export let activeSegmentPopupLatLng = null;

export function getSegmentPopupHTML(fromPlace, toPlace, fromIdx, toIdx, currentMode) {
    const safePlaceId = escapeJS(toPlace.id || toPlace.name);
    const distKm = getDistance(fromPlace.lat, fromPlace.lon, toPlace.lat, toPlace.lon);
    const transit = calculateTransitEstimate(fromPlace.lat, fromPlace.lon, toPlace.lat, toPlace.lon, currentMode) || {
        icon: currentMode === 'walking' ? '🚶' : (currentMode === 'driving' ? '🚗' : '🚆'),
        text: `${distKm.toFixed(1)} km`,
        mode: currentMode
    };
    const modeLabel = currentMode === 'walking' ? 'Walk' : (currentMode === 'driving' ? 'Drive' : 'Transit');

    return `
    <div class="map-segment-popup">
        <div class="map-segment-header">Leg ${fromIdx + 1} ➔ ${toIdx + 1}</div>
        <div class="map-segment-title">${escapeHTML(fromPlace.name)} ➔ ${escapeHTML(toPlace.name)}</div>
        <div class="map-segment-chips">
            <button type="button" class="segment-mode-btn mode-walk ${currentMode === 'walking' ? 'active' : ''}" 
                onclick="window.setPlaceTransitMode('${safePlaceId}', 'walking')" 
                title="Walking directions">
                ${icon('walk')}Walk
            </button>
            <button type="button" class="segment-mode-btn mode-drive ${currentMode === 'driving' ? 'active' : ''}" 
                onclick="window.setPlaceTransitMode('${safePlaceId}', 'driving')" 
                title="Driving directions">
                ${icon('car')}Drive
            </button>
            <button type="button" class="segment-mode-btn mode-transit ${currentMode === 'transit' ? 'active' : ''}" 
                onclick="window.setPlaceTransitMode('${safePlaceId}', 'transit')" 
                title="Transit / Train directions">
                ${icon('train')}Transit
            </button>
        </div>
        <div class="map-segment-estimate">
            <span style="font-size: 14px;">${transit.icon}</span>
            <span>${transit.text}</span>
        </div>
        <button type="button" class="map-segment-gmaps-btn"
            onclick="window.openDirectionsLink(${fromPlace.lat}, ${fromPlace.lon}, ${toPlace.lat}, ${toPlace.lon}, '${currentMode}')" 
            title="Open in Google Maps (${modeLabel})">
            <span>Open in Google Maps (${modeLabel})</span>
            <span style="font-size: 12px;">↗</span>
        </button>
    </div>`;
}

export async function drawPlacesMapRoute(dayPlaces) {
    if (!placesMap) return;

    const preservePopupPlaceId = activeSegmentPopupPlaceId;
    const preservePopupLatLng = activeSegmentPopupLatLng;

    cMarkers.forEach(m => placesMap.removeLayer(m));
    cLines.forEach(p => placesMap.removeLayer(p));
    cMarkers = [];
    cLines = [];

    const currentToken = ++routeTokenSeq;
    activeRouteToken = currentToken;

    if (dayPlaces.length === 0) {
        const trip = trips.find(t => t.id === activePlacesTripId);
        if (trip && trip.stops && trip.stops[activePlacesStopIndex]) {
            const city = trip.stops[activePlacesStopIndex];
            if (placesMap && hasCoords(city)) {
                placesMap.setView([city.lat, city.lon], 12);
                safeInvalidate(placesMap);
            }
        }
        return;
    }

    const validPlaces = dayPlaces.filter(hasCoords);
    const bounds = L.latLngBounds();
    validPlaces.forEach((p, index) => {
        // hotel = bed pin, airport/station = dark pin with the plane/train/bus, activities = numbers
        const kind = p._kind || (index === 0 ? 'hotel' : 'place');
        const pinHtml = kind === 'hotel' ? `<div class="day-pin day-pin-hotel" title="${escapeHTML(p.name || 'Hotel')}">${icon('bed', 'ico-only')}</div>`
            : kind === 'hub' ? `<div class="day-pin day-pin-hub" title="${escapeHTML(p.name || '')}">${icon(p._hub || 'plane', 'ico-only')}</div>`
            : `<div class="day-pin">${p._num || index + 1}</div>`;
        const pinIcon = L.divIcon({
            className: 'custom-div-icon',
            html: pinHtml,
            iconSize: [30, 30],
            iconAnchor: [15, 15]
        });
        const marker = L.marker([p.lat, p.lon], { icon: pinIcon, zIndexOffset: kind === 'place' ? 0 : 500 }).addTo(placesMap);
        cMarkers.push(marker);
        bounds.extend([p.lat, p.lon]);
    });

    if (validPlaces.length > 1) {
        for (let i = 0; i < validPlaces.length - 1; i++) {
            const fromPlace = validPlaces[i];
            const toPlace = validPlaces[i + 1];
            const safePlaceId = escapeJS(toPlace.id || toPlace.name);
            const distKm = getDistance(fromPlace.lat, fromPlace.lon, toPlace.lat, toPlace.lon);
            const currentMode = toPlace.transitMode || (distKm <= 2.0 ? 'walking' : (distKm <= 15.0 ? 'driving' : 'transit'));
            const modeStyle = getPlaceModeStyle(currentMode);
            const popupHTML = getSegmentPopupHTML(fromPlace, toPlace, i, i + 1, currentMode);

            // 1. The road route if it was fetched before, otherwise a straight line until it arrives
            const routeInfo = getShortestRoutePath(fromPlace.lat, fromPlace.lon, toPlace.lat, toPlace.lon);
            const osrmProfile = currentMode === 'walking' ? 'walking' : 'driving';
            const coords = `${Number(fromPlace.lon).toFixed(5)},${Number(fromPlace.lat).toFixed(5)};${Number(toPlace.lon).toFixed(5)},${Number(toPlace.lat).toFixed(5)}`;
            const cacheKey = `${osrmProfile}|${coords}`;
            const cachedRoute = (currentMode === 'walking' || currentMode === 'driving') ? osrmRouteCache.get(cacheKey) : null;
            const lineStyle = { color: modeStyle.color, weight: modeStyle.weight, opacity: modeStyle.opacity, dashArray: modeStyle.dashArray };
            let segmentLayer = (cachedRoute ? L.geoJSON(cachedRoute, { style: lineStyle }) : L.polyline(routeInfo.latlngs, lineStyle)).addTo(placesMap);

            segmentLayer.bindPopup(popupHTML);
            segmentLayer.on('popupopen', function (e) {
                activeSegmentPopupPlaceId = toPlace.id || toPlace.name;
                activeSegmentPopupLatLng = e.popup.getLatLng();
            });
            segmentLayer.on('popupclose', function () {
                setTimeout(() => {
                    if (!placesMap || !placesMap._popup) {
                        activeSegmentPopupPlaceId = null;
                        activeSegmentPopupLatLng = null;
                    }
                }, 180);
            });
            segmentLayer.on('mouseover', function () {
                this.setStyle({ weight: modeStyle.weight + 2, opacity: 1 });
            });
            segmentLayer.on('mouseout', function () {
                this.setStyle({ weight: modeStyle.weight, opacity: modeStyle.opacity });
            });
            cLines.push(segmentLayer);

            // 2. Midpoint transit mode badge with 1-tap popup
            const midLat = routeInfo.midLat;
            const midLon = routeInfo.midLon;
            const badgeIcon = L.divIcon({
                className: 'transit-seg-icon',
                html: `<div style="background:white; border-radius:50%; width:26px; height:26px; display:flex; align-items:center; justify-content:center; font-size:12px; border:2px solid ${modeStyle.color}; box-shadow:0 2px 6px rgba(0,0,0,0.25); cursor:pointer;" title="Commute: ${currentMode} (Click to switch)">${modeStyle.emoji}</div>`,
                iconSize: [26, 26],
                iconAnchor: [13, 13]
            });
            const badgeMarker = L.marker([midLat, midLon], { icon: badgeIcon, zIndexOffset: 750 }).addTo(placesMap);
            badgeMarker.bindPopup(popupHTML);
            badgeMarker.on('popupopen', function (e) {
                activeSegmentPopupPlaceId = toPlace.id || toPlace.name;
                activeSegmentPopupLatLng = e.popup.getLatLng();
            });
            badgeMarker.on('popupclose', function () {
                setTimeout(() => {
                    if (!placesMap || !placesMap._popup) {
                        activeSegmentPopupPlaceId = null;
                        activeSegmentPopupLatLng = null;
                    }
                }, 180);
            });
            cMarkers.push(badgeMarker);

            // Restore popup if user was viewing this segment when mode switched
            if (preservePopupPlaceId && (toPlace.id === preservePopupPlaceId || toPlace.name === preservePopupPlaceId) && preservePopupLatLng) {
                segmentLayer.openPopup(preservePopupLatLng);
            }

            // 3. Asynchronously fetch detailed road geometry for walking and driving
            if (!cachedRoute && (currentMode === 'walking' || currentMode === 'driving')) {

                (async (capturedLayer, segToken, targetToPlace) => {
                    try {
                        const controller = new AbortController();
                        const timeoutId = setTimeout(() => controller.abort(), 1800);
                        const res = await fetch(`https://router.project-osrm.org/route/v1/${osrmProfile}/${coords}?overview=full&geometries=geojson`, {
                            signal: controller.signal
                        });
                        clearTimeout(timeoutId);
                        const data = await res.json();
                        if (data.routes && data.routes[0] && data.routes[0].geometry) {
                            osrmRouteCache.set(cacheKey, data.routes[0].geometry);
                            if (osrmRouteCache.size > 300) osrmRouteCache.delete(osrmRouteCache.keys().next().value);
                        }
                        if (activeRouteToken !== segToken) return;

                        if (data.routes && data.routes[0] && data.routes[0].geometry) {
                            const isCapturedPopupOpen = placesMap && placesMap.hasLayer(capturedLayer) && capturedLayer.isPopupOpen && capturedLayer.isPopupOpen();
                            const currentPopupLatLng = (isCapturedPopupOpen && placesMap._popup) ? placesMap._popup.getLatLng() : null;

                            if (placesMap && placesMap.hasLayer(capturedLayer)) {
                                placesMap.removeLayer(capturedLayer);
                                const idx = cLines.indexOf(capturedLayer);
                                if (idx > -1) cLines.splice(idx, 1);
                            }
                            const osrmLayer = L.geoJSON(data.routes[0].geometry, {
                                style: {
                                    color: modeStyle.color,
                                    weight: modeStyle.weight,
                                    opacity: modeStyle.opacity,
                                    dashArray: modeStyle.dashArray
                                }
                            }).addTo(placesMap);
                            osrmLayer.bindPopup(popupHTML);
                            osrmLayer.on('popupopen', function (e) {
                                activeSegmentPopupPlaceId = targetToPlace.id || targetToPlace.name;
                                activeSegmentPopupLatLng = e.popup.getLatLng();
                            });
                            osrmLayer.on('popupclose', function () {
                                setTimeout(() => {
                                    if (!placesMap || !placesMap._popup) {
                                        activeSegmentPopupPlaceId = null;
                                        activeSegmentPopupLatLng = null;
                                    }
                                }, 180);
                            });
                            osrmLayer.on('mouseover', function () {
                                this.setStyle({ weight: modeStyle.weight + 2, opacity: 1 });
                            });
                            osrmLayer.on('mouseout', function () {
                                this.setStyle({ weight: modeStyle.weight, opacity: modeStyle.opacity });
                            });
                            cLines.push(osrmLayer);

                            if (isCapturedPopupOpen && currentPopupLatLng) {
                                osrmLayer.openPopup(currentPopupLatLng);
                            }
                        }
                    } catch (e) {
                        // Gracefully retain straight polyline if network fails or times out
                    }
                })(segmentLayer, currentToken, toPlace);
            }
        }
    }

    if (placesMap && bounds.isValid()) {
        const size = placesMap.getSize ? placesMap.getSize() : null;
        if (!size || size.x === 0 || size.y === 0) {
            placesMap._pendingBounds = bounds;
        } else {
            try {
                placesMap.fitBounds(bounds, { padding: [45, 45], maxZoom: 15, animate: !!placesMap._loaded });
            } catch (e) {
                placesMap.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
            }
            placesMap._pendingBounds = null;
        }
        safeInvalidate(placesMap);
    }
}

export function toggleMapMode(target, forceMode = null) {
    let containerEl = null;
    let mapInstance = null;
    let btnId = null;

    if (target === 'planner') {
        containerEl = document.getElementById('planner-view');
        mapInstance = plannerMap;
        btnId = 'planner-fullscreen-btn';
    } else if (target === 'places') {
        containerEl = document.getElementById('places-city-view');
        mapInstance = placesMap;
        btnId = 'places-fullscreen-btn';
    } else if (target === 'wishlist') {
        containerEl = document.getElementById('wishlist-detail-view');
        mapInstance = wishlistMap;
        btnId = 'wishlist-fullscreen-btn';
    }

    if (!containerEl) return;

    const hasMapExpanded = containerEl.classList.contains('map-expanded');
    const hasListExpanded = containerEl.classList.contains('list-expanded');
    const btn = btnId ? document.getElementById(btnId) : null;

    if (forceMode === 'map') {
        containerEl.classList.remove('list-expanded');
        containerEl.classList.toggle('map-expanded');
    } else if (forceMode === 'list') {
        containerEl.classList.remove('map-expanded');
        containerEl.classList.toggle('list-expanded');
    } else {
        if (hasMapExpanded) {
            containerEl.classList.remove('map-expanded');
            containerEl.classList.remove('list-expanded');
        } else if (hasListExpanded) {
            containerEl.classList.remove('list-expanded');
            containerEl.classList.add('map-expanded');
        } else {
            containerEl.classList.add('list-expanded');
        }
    }

    const isNowMapExpanded = containerEl.classList.contains('map-expanded');
    const isNowListExpanded = containerEl.classList.contains('list-expanded');

    if (btn) {
        if (isNowMapExpanded) {
            btn.innerHTML = `${icon('list-details')}Split View`;
            btn.classList.add('active-mode');
        } else {
            btn.innerHTML = `${icon('window-maximize')}Full Map`;
            btn.classList.remove('active-mode');
        }
    }

    safeInvalidate(mapInstance, 50);
    safeInvalidate(mapInstance, 150);
    safeInvalidate(mapInstance, 320);
}

/* ==========================================================================
   LIVE GPS LOCATION ON MAPS (BLUE DOT)
   ========================================================================== */
let userLocationMarker = null;
let userLocationCircle = null;
let userLocationWatchId = null;
let activeGpsContext = null;

export function toggleUserLocation(context = 'places') {
    const targetMap = context === 'places' ? placesMap : (context === 'wishlist' ? wishlistMap : plannerMap);
    const btnId = `${context}-gps-btn`;
    const btn = document.getElementById(btnId);

    // If currently active in this map context, toggle off
    if (activeGpsContext === context) {
        if (userLocationWatchId !== null && navigator.geolocation) {
            navigator.geolocation.clearWatch(userLocationWatchId);
            userLocationWatchId = null;
        }
        if (userLocationMarker && targetMap) targetMap.removeLayer(userLocationMarker);
        if (userLocationCircle && targetMap) targetMap.removeLayer(userLocationCircle);
        userLocationMarker = null;
        userLocationCircle = null;
        activeGpsContext = null;
        if (btn) {
            btn.classList.remove('active-mode');
            btn.innerHTML = icon('current-location') + (btn.classList.contains('map-btn-icon') ? '' : 'My Location');
        }
        showNotification("📍 Location tracking turned off.");
        return;
    }

    if (!('geolocation' in navigator)) {
        showNotification("Geolocation is not supported by your browser.");
        return;
    }

    if (btn) {
        btn.innerHTML = icon('current-location') + (btn.classList.contains('map-btn-icon') ? '' : 'Locating…');
    }

    const onLocationFound = (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        if (!targetMap) return;

        const pulseIcon = L.divIcon({
            className: 'gps-marker-wrapper',
            html: '<div class="gps-user-pulse"><div class="gps-user-dot"></div></div>',
            iconSize: [22, 22],
            iconAnchor: [11, 11]
        });

        if (!userLocationMarker) {
            userLocationMarker = L.marker([latitude, longitude], { icon: pulseIcon, zIndexOffset: 2000 }).addTo(targetMap);
            userLocationCircle = L.circle([latitude, longitude], {
                radius: Math.max(accuracy, 30),
                color: '#1a73e8',
                fillColor: '#1a73e8',
                fillOpacity: 0.12,
                weight: 1
            }).addTo(targetMap);
            if (isReducedMotion()) targetMap.setView([latitude, longitude], Math.max(targetMap.getZoom(), 15), { animate: false });
            else targetMap.flyTo([latitude, longitude], Math.max(targetMap.getZoom(), 15), { animate: true, duration: 1 });
            showNotification(`📍 Found your location (±${Math.round(accuracy)}m)`);
        } else {
            userLocationMarker.setLatLng([latitude, longitude]);
            if (!targetMap.hasLayer(userLocationMarker)) userLocationMarker.addTo(targetMap);
            if (userLocationCircle) {
                userLocationCircle.setLatLng([latitude, longitude]);
                userLocationCircle.setRadius(Math.max(accuracy, 30));
                if (!targetMap.hasLayer(userLocationCircle)) userLocationCircle.addTo(targetMap);
            }
        }

        activeGpsContext = context;
        if (btn) {
            btn.classList.add('active-mode');
            btn.innerHTML = icon('current-location') + (btn.classList.contains('map-btn-icon') ? '' : 'My Location');
        }
    };

    const onLocationError = (err) => {
        console.warn("GPS Location error:", err);
        if (btn) {
            btn.classList.remove('active-mode');
            btn.innerHTML = icon('current-location') + (btn.classList.contains('map-btn-icon') ? '' : 'My Location');
        }
        activeGpsContext = null;
        if (err.code === 1) {
            showNotification("Location permission denied. Please allow location access in browser settings.");
        } else {
            showNotification("Unable to determine location. Check GPS/Wi-Fi connection.");
        }
    };

    navigator.geolocation.getCurrentPosition(
        (pos) => {
            onLocationFound(pos);
            if (userLocationWatchId !== null) navigator.geolocation.clearWatch(userLocationWatchId);
            userLocationWatchId = navigator.geolocation.watchPosition(onLocationFound, onLocationError, {
                enableHighAccuracy: true,
                maximumAge: 10000,
                timeout: 15000
            });
        },
        onLocationError,
        { enableHighAccuracy: true, timeout: 10000 }
    );
}

if (typeof window !== 'undefined') {
    window.toggleMapMode = toggleMapMode;
    window.toggleUserLocation = toggleUserLocation;
}
