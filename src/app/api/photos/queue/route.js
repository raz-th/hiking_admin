import { db, json, sampleSegments, requireAdmin } from '../../../../lib/adminServer';

const TRAIL_COLS = 'id, name, regions, distance_km, featured, image_url, image_credit, photo_searched_at, segments';

// GET ?mode=pending|missing&skip=id1,id2&limit=10
//  pending: trails that have proposals waiting, with their proposals
//  missing: trails without a photo and without anything waiting
export async function GET(req) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const q = new URL(req.url).searchParams;
    const mode = q.get('mode') || 'pending';
    const limit = Math.min(Number(q.get('limit')) || 10, 40);
    const skip = new Set((q.get('skip') || '').split(',').filter(Boolean));
    const featured = q.get('featured') === '1';

    if (mode === 'pending') {
        const { data: cands, error } = await db
            .from('trail_photo_candidates').select('*')
            .eq('status', 'pending')
            .order('created_at', { ascending: true })
            .limit(600);
        if (error) return json({ error: error.message }, 500);

        const byTrail = new Map();
        for (const c of cands) {
            if (skip.has(c.trail_id)) continue;
            if (!byTrail.has(c.trail_id)) byTrail.set(c.trail_id, []);
            byTrail.get(c.trail_id).push(c);
        }
        let ids = [...byTrail.keys()];
        if (!ids.length) return json({ items: [], pendingTrails: 0 });

        let tq = db.from('trails').select(TRAIL_COLS).in('id', ids.slice(0, 200));
        if (featured) tq = tq.eq('featured', true);
        const { data: trails, error: tErr } = await tq;
        if (tErr) return json({ error: tErr.message }, 500);

        const map = new Map(trails.map((t) => [t.id, t]));
        ids = ids.filter((id) => map.has(id)).slice(0, limit);
        const items = ids.map((id) => ({
            trail: { ...map.get(id), segments: sampleSegments(map.get(id).segments) },
            candidates: byTrail.get(id).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)),
        }));
        return json({ items, pendingTrails: byTrail.size });
    }

    // missing
    let tq = db.from('trails')
        .select('id, name, regions, distance_km, featured, photo_searched_at')
        .is('image_url', null)
        .order('featured', { ascending: false })
        .order('photo_searched_at', { ascending: true, nullsFirst: true })
        .order('name')
        .limit(200);
    if (featured) tq = tq.eq('featured', true);
    const { data: trails, error } = await tq;
    if (error) return json({ error: error.message }, 500);

    const ids = trails.map((t) => t.id);
    const { data: waiting } = ids.length
        ? await db.from('trail_photo_candidates').select('trail_id').eq('status', 'pending').in('trail_id', ids)
        : { data: [] };
    const hasPending = new Set((waiting || []).map((w) => w.trail_id));

    const items = trails.filter((t) => !hasPending.has(t.id) && !skip.has(t.id)).slice(0, limit);
    const { count } = await db.from('trails').select('id', { count: 'exact', head: true }).is('image_url', null);
    return json({ items, missingTotal: count ?? null });
}
