import { db, json, setTrailPhoto, UA, requireAdmin } from '../../../../lib/adminServer';

// POST { candidateId } -> copies the photo into our storage and puts it on the trail
export async function POST(req) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const { candidateId } = await req.json();
    const { data: c, error } = await db.from('trail_photo_candidates').select('*').eq('id', candidateId).single();
    if (error) return json({ error: error.message }, 404);

    try {
        const res = await fetch(c.url, { headers: { 'User-Agent': UA } });
        if (!res.ok) throw new Error(`descărcare ${res.status}`);
        const buffer = Buffer.from(await res.arrayBuffer());

        const url = await setTrailPhoto(c.trail_id, buffer, {
            credit: c.author,
            license: c.license,
            source: c.page_url,
        });
        await db.from('trail_photo_candidates')
            .update({ status: 'approved', reviewed_at: new Date().toISOString() })
            .eq('id', c.id);

        return json({ ok: true, url });
    } catch (e) {
        return json({ error: e.message }, 500);
    }
}
