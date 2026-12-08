// Trail data for the public pages (server only).
import { createClient } from '@supabase/supabase-js';
import { cacheLife } from 'next/cache';

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
});

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://hike.ro').replace(/\/$/, '');
const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
const MAP_STYLE = 'raz-th/cmwaqfx60006201sbgwhj9ixn';

// ---- column names in public.trails (change here if yours differ) ----
const C = {
    id: 'id',
    name: 'name',
    description: 'description',
    km: 'distance_km',
    gain: 'elevation_gain_m',
    loss: 'elevation_loss_m',
    maxEle: 'max_elevation_m',
    image: 'image_url',
    geometry: 'segments',
    profile: 'elevation_profile',
};
const LIGHT = [C.id, C.name, C.km, C.gain, C.loss, 'regions', 'near_town'].join(', ');
const BOX = ['bbox_min_lon', 'bbox_min_lat', 'bbox_max_lon', 'bbox_max_lat'];

// ---------- slugs ----------

export const slugify = (s = '') => s
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    .slice(0, 70);

export const trailSlug = (t) => `${t.id}-${slugify(t.name)}`;
export const idFromSlug = (slug = '') => decodeURIComponent(slug).split('-')[0];

// ---------- shaping ----------

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

// GeoJSON, [[lng,lat]], [{latitude, longitude}] ... -> [[ [lng, lat, ele?], ... ], ...]
function toLines(g) {
    if (!g) return [];
    if (typeof g === 'string') { try { g = JSON.parse(g); } catch { return []; } }
    if (g.type === 'Feature') g = g.geometry;
    if (g.type === 'LineString') return [g.coordinates];
    if (g.type === 'MultiLineString') return g.coordinates;
    if (!Array.isArray(g) || !g.length) return [];
    const pt = (c) => (Array.isArray(c) ? c : [c.longitude ?? c.lng ?? c.lon, c.latitude ?? c.lat, c.altitude ?? c.ele]);
    if (Array.isArray(g[0]) && Array.isArray(g[0][0])) return g.map((s) => s.map(pt));
    if (Array.isArray(g[0]) && typeof g[0][0] === 'object') return g.map((s) => s.map(pt));
    return [g.map(pt)];
}

// walking time, DIN 33466 (the rule most Alpine clubs use): flat 4 km/h, up 300 m/h, down 500 m/h
function estimateMinutes(km, up, down) {
    if (!km) return null;
    const flat = km / 4;
    const vert = (up || 0) / 300 + (down || 0) / 500;
    return Math.round((Math.max(flat, vert) + Math.min(flat, vert) / 2) * 60);
}

function estimateDifficulty(km, up) {
    if (!km) return null;
    const effort = km + (up || 0) / 100; // 100 m of climbing ≈ 1 km of walking
    return effort < 12 ? 'Ușor' : effort < 24 ? 'Mediu' : 'Dificil';
}

function normalize(t) {
    const lines = toLines(t[C.geometry]);
    const km = num(t[C.km]);
    const gain = num(t[C.gain]);
    const loss = num(t[C.loss]);
    return {
        id: t[C.id],
        name: t[C.name] ?? t.title ?? 'Traseu',
        description: t[C.description] ?? '',
        km,
        gain,
        maxEle: num(t[C.maxEle]),
        minutes: estimateMinutes(km, gain, loss ?? gain),
        difficulty: estimateDifficulty(km, gain),
        rawProfile: t[C.profile] ?? null,
        image: t[C.image] ?? null,
        region: t.regions?.[0] ?? null,
        regions: t.regions ?? [],
        nearTown: t.near_town ?? null,
        places: t.places ?? [],
        box: t[BOX[0]] != null ? BOX.map((k) => Number(t[k])) : null, // [minLon, minLat, maxLon, maxLat]
        from: t.from_name ?? null,
        to: t.to_name ?? null,
        marking: t.marking ?? null,
        markingColor: t.marking_color ?? null,
        markingShape: t.marking_shape ?? null,
        lines,
    };
}

export const fmtDuration = (min) => {
    if (!min) return null;
    const h = Math.floor(min / 60);
    const m = Math.round(min % 60);
    return h ? `${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}` : `${m} min`;
};

export const summaryLine = (t) => [
    t.km && `${t.km.toLocaleString('ro-RO', { maximumFractionDigits: 1 })} km`,
    t.gain && `${Math.round(t.gain)} m urcare`,
    fmtDuration(t.minutes),
    t.difficulty,
    t.region,
].filter(Boolean).join(' · ');

// ---------- queries (cached) ----------

export async function getTrail(id) {
    'use cache';
    cacheLife('hours');
    if (!id) return null;
    const { data, error } = await supabase.from('trails').select('*').eq(C.id, id).maybeSingle();
    if (error) { console.error('trail', error.message); return null; }
    return data ? normalize(data) : null;
}

export async function getRelated(t, limit = 6) {
    'use cache';
    cacheLife('hours');
    if (!t?.region) return [];
    const { data } = await supabase.from('trails').select(LIGHT)
        .contains('regions', [t.region]).neq(C.id, t.id).limit(limit);
    return (data || []).map(normalize);
}

// every trail, light columns + bbox and places (index page search + sitemap)
export async function getAllTrails() {
    'use cache';
    cacheLife('hours');
    const out = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from('trails').select(`${LIGHT}, places, ${BOX.join(', ')}`).order(C.name).range(from, from + 999);
        if (error) { console.error('trails', error.message); break; }
        out.push(...data.map(normalize));
        if (data.length < 1000) break;
    }
    return out;
}

// ---------- map + profile ----------

function encodePolyline(points) {
    let lat = 0, lng = 0, out = '';
    const enc = (v) => {
        v = v < 0 ? ~(v << 1) : v << 1;
        let s = '';
        while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
        return s + String.fromCharCode(v + 63);
    };
    for (const [x, y] of points) {
        const la = Math.round(y * 1e5), ln = Math.round(x * 1e5);
        out += enc(la - lat) + enc(ln - lng);
        lat = la; lng = ln;
    }
    return out;
}

const sample = (pts, max) => (pts.length <= max ? pts : pts.filter((_, i) => i % Math.ceil(pts.length / max) === 0).concat([pts[pts.length - 1]]));

// a static image of the trail on our own map style (fast, and crawlers see it)
export function staticMapUrl(t, w = 1200, h = 640) {
    if (!MAPBOX_TOKEN || !t.lines.length) return null;
    const budget = Math.max(40, Math.floor(260 / t.lines.length));
    const paths = t.lines.slice(0, 6).map((l) => encodeURIComponent(encodePolyline(sample(l, budget))));
    const start = t.lines[0][0];
    const overlay = [
        ...paths.map((p) => `path-7+14170f-0.75(${p})`),
        ...paths.map((p) => `path-3.5+f4f1e8(${p})`),
        `pin-s+3f6b2a(${start[0].toFixed(5)},${start[1].toFixed(5)})`,
    ].join(',');
    return `https://api.mapbox.com/styles/v1/${MAP_STYLE}/static/${overlay}/auto/${w}x${h}@2x?padding=50&access_token=${MAPBOX_TOKEN}`;
}

const haversine = (a, b) => {
    const R = 6371, r = Math.PI / 180;
    const dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
};

// elevation profile, only if the geometry has heights
// [[km, m]] from elevation_profile (several shapes accepted), else from 3D geometry
function profileRows(t) {
    let p = t.rawProfile;
    if (typeof p === 'string') { try { p = JSON.parse(p); } catch { p = null; } }
    if (p && !Array.isArray(p)) p = p.points ?? p.profile ?? p.data ?? null;
    if (Array.isArray(p) && p.length > 5) {
        const total = t.km || 1;
        const rows = p.map((r, i) => {
            if (typeof r === 'number') return [(i / (p.length - 1)) * total, r];
            if (Array.isArray(r)) return [r[0], r[1]];
            const d = r.d ?? r.dist ?? r.distance ?? r.km ?? r.x;
            const e = r.e ?? r.ele ?? r.elevation ?? r.alt ?? r.y;
            return [d, e];
        }).filter((r) => r[0] != null && r[1] != null);
        if (rows.length > 5) {
            // distances in metres -> km
            const last = rows[rows.length - 1][0];
            return last > total * 20 ? rows.map(([d, e]) => [d / 1000, e]) : rows;
        }
    }
    const pts = t.lines.flat().filter((q) => q.length > 2 && q[2] != null);
    if (pts.length < 10) return null;
    let d = 0;
    return pts.map((q, i) => { if (i) d += haversine(pts[i - 1], q); return [d, q[2]]; });
}

export function profile(t, w = 800, h = 160) {
    const rows = profileRows(t);
    if (!rows) return null;
    const d = rows[rows.length - 1][0] || 1;
    const s = sample(rows, 300);
    const min = Math.min(...s.map((r) => r[1])), max = Math.max(...s.map((r) => r[1]));
    const sx = (x) => (x / d) * w, sy = (e) => h - 8 - ((e - min) / (max - min || 1)) * (h - 24);
    const line = s.map(([x, e], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(e).toFixed(1)}`).join('');
    return { line, area: `${line}L${w},${h}L0,${h}Z`, min: Math.round(min), max: Math.round(max), km: d, w, h };
}

// ---------- zones (mountain ranges) ----------

export const zoneSlug = (region) => slugify(region);

// ranges with counts + bbox (same RPC the app uses)
export async function getZones() {
    'use cache';
    cacheLife('hours');
    const { data, error } = await supabase.rpc('explore_regions');
    if (error) { console.error('zones', error.message); return []; }
    return (data || [])
        .map((z) => ({ ...z, slug: zoneSlug(z.region) }))
        .sort((a, b) => b.n - a.n);
}

export async function getZone(slug) {
    const zones = await getZones();
    return zones.find((z) => z.slug === slug) || null;
}

export async function getZoneTrails(region) {
    'use cache';
    cacheLife('hours');
    const { data, error } = await supabase.from('trails')
        .select(`${LIGHT}, ${C.maxEle}, marking_color, marking_shape, places`)
        .contains('regions', [region])
        .order(C.name)
        .limit(1000);
    if (error) { console.error('zone trails', error.message); return []; }
    return (data || []).map(normalize);
}

// effort used to rank trails: 100 m of climbing ≈ 1 km of walking
export const effort = (t) => (t.km || 0) + (t.gain || 0) / 100;

// static picture of a whole zone on our style (the style already draws every trail)
export function zoneMapUrl(z, w = 1200, h = 640) {
    if (!MAPBOX_TOKEN || z?.min_lng == null) return null;
    const box = [z.min_lng, z.min_lat, z.max_lng, z.max_lat].map((v) => Number(v).toFixed(4)).join(',');
    return `https://api.mapbox.com/styles/v1/${MAP_STYLE}/static/[${box}]/${w}x${h}@2x?padding=30&access_token=${MAPBOX_TOKEN}`;
}

// easy trails across the country, for the beginners guide
export async function getEasyTrails(limit = 15) {
    'use cache';
    cacheLife('hours');
    const { data, error } = await supabase.from('trails')
        .select(`${LIGHT}, marking_color, marking_shape`)
        .gte(C.km, 3).lte(C.km, 12).lte(C.gain, 450)
        .limit(400);
    if (error) { console.error('easy', error.message); return []; }
    const seen = new Set();
    return (data || []).map(normalize)
        .sort((a, b) => effort(a) - effort(b))
        .filter((t) => { const k = t.region || t.id; if (seen.has(k)) return false; seen.add(k); return true; }) // one per zone
        .slice(0, limit);
}
