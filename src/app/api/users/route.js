import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabaseAdmin';
import { requireAdmin } from '../../../lib/adminAuth';

const PAGE = 40;

// count rows per user for a set of user ids
async function countBy(db, table, column, ids) {
    const map = new Map();
    if (!ids.length) return map;
    const { data } = await db.from(table).select(column).in(column, ids);
    for (const r of data || []) map.set(r[column], (map.get(r[column]) || 0) + 1);
    return map;
}

export async function GET(request) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') || '').trim().replace(/[%,()]/g, '');
    const filter = searchParams.get('filter') || 'all';
    const page = Math.max(0, Number(searchParams.get('page')) || 0);
    const db = supabaseAdmin();

    let ids = null;

    // reported users first: only people with at least one report
    if (filter === 'reported') {
        const { data } = await db.from('reports').select('reported_user_id').not('reported_user_id', 'is', null);
        const counts = new Map();
        for (const r of data || []) counts.set(r.reported_user_id, (counts.get(r.reported_user_id) || 0) + 1);
        ids = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
        if (!ids.length) return NextResponse.json({ users: [], hasMore: false });
        ids = ids.slice(page * PAGE, page * PAGE + PAGE);
    }

    let query = db
        .from('profiles')
        .select('id, username, display_name, avatar_url, created_at, banned');

    if (ids) query = query.in('id', ids);
    else {
        if (filter === 'banned') query = query.eq('banned', true);
        if (q) query = query.or(`username.ilike.%${q}%,display_name.ilike.%${q}%`);
        query = query.order('created_at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
    }

    const { data: profiles, error } = await query;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const userIds = profiles.map((p) => p.id);
    const [hikes, posts, reports] = await Promise.all([
        countBy(db, 'hikes', 'user_id', userIds),
        countBy(db, 'posts', 'user_id', userIds),
        countBy(db, 'reports', 'reported_user_id', userIds),
    ]);

    let users = profiles.map((p) => ({
        ...p,
        hikes: hikes.get(p.id) || 0,
        posts: posts.get(p.id) || 0,
        reports: reports.get(p.id) || 0,
    }));
    if (ids) users = ids.map((id) => users.find((u) => u.id === id)).filter(Boolean); // keep "most reported" order

    return NextResponse.json({ users, hasMore: profiles.length === PAGE });
}