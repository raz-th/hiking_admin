// Finds freely licensed photos on Wikimedia Commons near a trail.
// Server-only (called from /api/photos/suggest).
import { UA } from './adminServer';

const API = 'https://commons.wikimedia.org/w/api.php';

// maps, signs, diagrams, logos... are not trail photos
const BAD = /\b(map|maps|harta|hart[aă]|schema|schem[aă]|plan|panou|indicator|logo|diagram|profil|stem[aă]|coat of arms|flag|steag|panorama sign|sketch)\b/i;
// free licences only; NC (non-commercial) and ND (no changes) are out
const OK_LICENSE = /^(cc[- ]by(-sa)?([- ][\d.]+)?|cc0|public domain|pd\b)/i;
const NOT_OK = /\b(nc|nd)\b/i;

const strip = (html = '') => String(html).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const norm = (s = '') => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function api(params) {
    const u = new URL(API);
    for (const [k, v] of Object.entries({ format: 'json', ...params })) u.searchParams.set(k, String(v));
    const r = await fetch(u, { headers: { 'User-Agent': UA } });
    if (!r.ok) throw new Error(`Commons ${r.status}`);
    return r.json();
}

// segments are [[lat, lon], ...]; look around the end (usually the summit), the middle and the start
function keyPoints(segments) {
    const flat = (segments || []).flat();
    if (!flat.length) return [];
    return [
        { p: flat[flat.length - 1], w: 1 },
        { p: flat[Math.floor(flat.length / 2)], w: 0.8 },
        { p: flat[0], w: 0.6 },
    ];
}

export async function suggestForTrail(trail, { radius = 3000, max = 6 } = {}) {
    radius = Math.min(Math.max(radius, 500), 10000); // Commons allows up to 10 km
    const near = new Map(); // pageid -> closest hit

    for (const { p, w } of keyPoints(trail.segments)) {
        const data = await api({
            action: 'query', list: 'geosearch',
            gscoord: `${p[0]}|${p[1]}`, gsradius: radius, gsnamespace: 6, gslimit: 40,
        });
        for (const g of data.query?.geosearch || []) {
            const prev = near.get(g.pageid);
            if (!prev || g.dist < prev.dist) near.set(g.pageid, { ...g, w });
        }
    }
    if (!near.size) return [];

    const ids = [...near.keys()].slice(0, 50);
    const info = await api({
        action: 'query', pageids: ids.join('|'), prop: 'imageinfo',
        iiprop: 'url|size|mime|extmetadata', iiurlwidth: 1280,
    });

    // words from the trail that make a photo more likely to be "the" place
    const words = norm(`${trail.to_name || ''} ${(trail.places || []).join(' ')} ${trail.name || ''}`)
        .split(/[^a-z0-9]+/).filter((x) => x.length > 3);

    const out = [];
    for (const page of Object.values(info.query?.pages || {})) {
        const ii = page.imageinfo?.[0];
        const g = near.get(page.pageid);
        if (!ii || !g) continue;
        if (ii.mime !== 'image/jpeg') continue;
        if (ii.width < 1000 || ii.width < ii.height * 1.15) continue; // landscape, big enough
        if (BAD.test(page.title)) continue;

        const meta = ii.extmetadata || {};
        const license = strip(meta.LicenseShortName?.value);
        if (!OK_LICENSE.test(license) || NOT_OK.test(license)) continue;

        const t = norm(page.title);
        const nameHit = words.some((x) => t.includes(x));
        const score = (1 - Math.min(g.dist, radius) / radius) * g.w * 10 + (nameHit ? 4 : 0) + Math.min(ii.width, 4000) / 2000;

        const big = ii.thumburl || ii.url;
        out.push({
            source: 'commons',
            url: big,
            // Wikimedia only serves a fixed set of thumbnail widths (… 330, 500, 960, 1280 …); 480 is not one of them
            thumb_url: ii.thumburl ? ii.thumburl.replace(/\/\d+px-/, '/500px-') : ii.url,
            page_url: ii.descriptionurl,
            title: page.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, ''),
            author: strip(meta.Artist?.value) || 'Autor necunoscut',
            license,
            license_url: meta.LicenseUrl?.value || null,
            lat: g.lat,
            lon: g.lon,
            distance_m: Math.round(g.dist),
            score,
        });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, max);
}