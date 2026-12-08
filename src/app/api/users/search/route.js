import { db, json, requireAdmin } from '../../../../lib/adminServer';

// GET ?q=raz -> [{ id, name, username, avatar }] for the "author" field of trail photos
// change NAME_COLS if your profiles table names them differently
const NAME_COLS = ['username', 'full_name'];

const pick = (p) => ({
    id: p.id,
    username: p.username ?? p.handle ?? null,
    name: p.full_name ?? p.display_name ?? p.name ?? p.username ?? null,
    avatar: p.avatar_url ?? p.avatar ?? null,
});
const norm = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export async function GET(req) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const q = (new URL(req.url).searchParams.get('q') || '').trim().replace(/^@/, '').replace(/[%,()]/g, '').slice(0, 40);
    if (q.length < 2) return json([]);

    const { data, error } = await db
        .from('profiles').select('*')
        .or(NAME_COLS.map((c) => `${c}.ilike.%${q}%`).join(','))
        .limit(8);
    if (!error) return json(data.map(pick));

    // column names differ: search every text field of the first rows instead
    const { data: all, error: e2 } = await db.from('profiles').select('*').limit(2000);
    if (e2) return json({ error: e2.message }, 500);
    const k = norm(q);
    return json(all
        .filter((p) => Object.values(p).some((v) => typeof v === 'string' && v.length < 80 && norm(v).includes(k)))
        .slice(0, 8)
        .map(pick));
}
