import { db, json, requireAdmin } from '../../../../lib/adminServer';
import { suggestForTrail } from '../../../../lib/photoSuggest';

// POST { trailId, radius? } -> looks on Commons and stores new proposals as "pending"
export async function POST(req) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const { trailId, radius } = await req.json();
    if (!trailId) return json({ error: 'trailId lipsă' }, 400);

    const { data: trail, error } = await db
        .from('trails').select('id, name, to_name, places, segments').eq('id', trailId).single();
    if (error) return json({ error: error.message }, 404);

    let found = [];
    try {
        found = await suggestForTrail(trail, { radius: Number(radius) || 3000 });
    } catch (e) {
        return json({ error: e.message }, 502);
    }

    // never propose again what you already rejected
    const { data: seen } = await db.from('trail_photo_candidates').select('url').eq('trail_id', trailId);
    const known = new Set((seen || []).map((s) => s.url));
    const fresh = found.filter((f) => !known.has(f.url)).map((f) => ({ ...f, trail_id: trailId }));

    if (fresh.length) {
        const { error: insErr } = await db.from('trail_photo_candidates').insert(fresh);
        if (insErr) return json({ error: insErr.message }, 500);
    }
    await db.from('trails').update({ photo_searched_at: new Date().toISOString() }).eq('id', trailId);

    return json({ added: fresh.length, found: found.length });
}
