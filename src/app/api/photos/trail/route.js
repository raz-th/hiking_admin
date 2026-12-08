import { db, json, requireAdmin } from '../../../../lib/adminServer';

// GET ?id=trailId -> { pending, history } for the photo tab of one trail
export async function GET(req) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const id = new URL(req.url).searchParams.get('id');
    if (!id) return json({ error: 'id lipsă' }, 400);

    const { data, error } = await db
        .from('trail_photo_candidates').select('*')
        .eq('trail_id', id)
        .order('created_at', { ascending: false })
        .limit(120);
    if (error) return json({ error: error.message }, 500);

    const pending = data.filter((c) => c.status === 'pending').sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const history = data
        .filter((c) => c.status !== 'pending')
        .sort((a, b) => (b.reviewed_at || '').localeCompare(a.reviewed_at || ''))
        .slice(0, 40);
    return json({ pending, history });
}
