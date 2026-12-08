import { requireAdmin } from '../../../lib/adminAuth';

// GET /api/locuri?q=moieciu de sus -> [{ name, kind, area, lon, lat }]
// Places from OpenStreetMap via Photon (komoot), made for search-as-you-type. Kept in memory for a day.
const RO_BBOX = '20.2,43.6,29.8,48.3';
const TAGS = ['place', 'natural', 'tourism', 'mountain_pass', 'waterway', 'leisure', 'historic'];
const SKIP = new Set(['house', 'yes', 'county', 'state', 'country', 'region', 'stream', 'ditch', 'drain', 'tree', 'hotel', 'guest_house', 'apartment', 'information', 'artwork', 'picnic_site', 'playground', 'pitch', 'park']);
const KIND = {
    city: 'oraș', town: 'oraș', village: 'sat', hamlet: 'cătun', suburb: 'cartier', neighbourhood: 'cartier', locality: 'loc', isolated_dwelling: 'loc',
    peak: 'vârf', ridge: 'creastă', saddle: 'șa', mountain_pass: 'pas', cliff: 'abrupt', valley: 'vale', gorge: 'chei', cave_entrance: 'peșteră',
    water: 'lac', lake: 'lac', waterfall: 'cascadă', spring: 'izvor', river: 'râu', glacier: 'ghețar',
    alpine_hut: 'cabană', wilderness_hut: 'refugiu', camp_site: 'camping', viewpoint: 'belvedere', attraction: 'atracție',
    nature_reserve: 'rezervație', ruins: 'ruine', castle: 'cetate', monastery: 'mănăstire', wood: 'pădure', plateau: 'platou',
};
const cache = new Map();
const DAY = 86400000;

async function lookup(q) {
    const hit = cache.get(q);
    if (hit && Date.now() - hit.at < DAY) return hit.list;

    const url = new URL('https://photon.komoot.io/api/');
    url.searchParams.set('q', q);
    url.searchParams.set('limit', '12');
    url.searchParams.set('bbox', RO_BBOX);
    for (const t of TAGS) url.searchParams.append('osm_tag', t);
    const res = await fetch(url, { headers: { 'User-Agent': `Hike admin (${process.env.CONTACT_EMAIL || 'hike.ro'})` } });
    if (!res.ok) throw new Error(`photon ${res.status}`);
    const { features = [] } = await res.json();

    const seen = new Set();
    const list = [];
    for (const f of features) {
        const p = f.properties || {};
        if (p.countrycode && p.countrycode !== 'RO') continue;
        if (!p.name || SKIP.has(p.osm_value)) continue;
        const area = (p.county || p.state || '').replace(/^Județul /, '') || null;
        const key = `${p.name}|${area}`.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const [lon, lat] = f.geometry.coordinates;
        list.push({ name: p.name, kind: KIND[p.osm_value] || null, area, lon: +lon.toFixed(5), lat: +lat.toFixed(5) });
        if (list.length === 5) break;
    }
    if (cache.size > 500) cache.clear();
    cache.set(q, { at: Date.now(), list });
    return list;
}

export async function GET(req) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const q = (new URL(req.url).searchParams.get('q') || '').trim().toLowerCase().slice(0, 80);
    if (q.length < 3) return Response.json([]);
    try {
        return Response.json(await lookup(q));
    } catch (e) {
        console.error('locuri', e.message);
        return Response.json([]);
    }
}
