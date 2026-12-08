import { db, json, requireAdmin } from '../../../../lib/adminServer';

// POST { candidateId } -> rejects one proposal
// POST { trailId }     -> rejects everything waiting for that trail ("none is good")
export async function POST(req) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const { candidateId, trailId } = await req.json();
    const now = new Date().toISOString();

    let q = db.from('trail_photo_candidates').update({ status: 'rejected', reviewed_at: now }).eq('status', 'pending');
    if (candidateId) q = q.eq('id', candidateId);
    else if (trailId) q = q.eq('trail_id', trailId);
    else return json({ error: 'candidateId sau trailId' }, 400);

    const { error } = await q;
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
}
