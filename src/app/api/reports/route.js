import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabaseAdmin';
import { requireAdmin } from '../../../lib/adminAuth';
import { banUser, deletePostWithImages } from '../../../lib/adminActions';

export async function GET(request) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const db = supabaseAdmin();
    const { searchParams } = new URL(request.url);

    // just the number of open reports (sidebar badge)
    if (searchParams.get('count')) {
        const { count } = await db.from('reports').select('id', { count: 'exact', head: true }).is('resolved_at', null);
        return NextResponse.json({ open: count ?? 0 });
    }

    const resolved = searchParams.get('status') === 'resolved';
    let q = db
        .from('reports')
        .select(`
            id, reason, created_at, resolved_at, resolution, post_excerpt,
            post_id, reported_user_id, reporter_id,
            post:posts(id, description, images, visibility, created_at, user_id)
        `)
        .order('created_at', { ascending: false })
        .limit(300);
    q = resolved ? q.not('resolved_at', 'is', null) : q.is('resolved_at', null);

    const { data, error } = await q;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // profiles of the reported users and reporters, in one query
    const reportedIds = [...new Set(data.map((r) => r.reported_user_id).filter(Boolean))];
    const ids = [...new Set([...reportedIds, ...data.map((r) => r.reporter_id).filter(Boolean)])];
    const profiles = new Map();
    if (ids.length) {
        const { data: rows } = await db
            .from('profiles')
            .select('id, username, display_name, avatar_url, banned')
            .in('id', ids);
        for (const p of rows || []) profiles.set(p.id, p);
    }

    // total reports per reported user (context for the decision)
    const totals = new Map();
    if (reportedIds.length) {
        const { data: all } = await db.from('reports').select('reported_user_id').in('reported_user_id', reportedIds);
        for (const r of all || []) totals.set(r.reported_user_id, (totals.get(r.reported_user_id) || 0) + 1);
    }

    return NextResponse.json(
        data.map((r) => ({
            ...r,
            reported: profiles.get(r.reported_user_id) ?? null,
            reporter: profiles.get(r.reporter_id) ? { id: r.reporter_id, username: profiles.get(r.reporter_id).username } : null,
            authorTotal: totals.get(r.reported_user_id) || 0,
        }))
    );
}

// { action: 'dismiss' | 'delete_post' | 'ban_user', reportIds: [], postId?, userId? }
export async function POST(request) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const { action, reportIds, postId, userId } = await request.json();
    if (!Array.isArray(reportIds) || !reportIds.length) {
        return NextResponse.json({ error: 'Lipsesc rapoartele.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const resolution = { dismiss: 'dismissed', delete_post: 'post_deleted', ban_user: 'user_banned' }[action];
    if (!resolution) return NextResponse.json({ error: 'Acțiune necunoscută.' }, { status: 400 });

    try {
        // snapshot of the post text before anything is deleted
        let excerpt = null;
        if (postId) {
            const { data: post } = await db.from('posts').select('description').eq('id', postId).maybeSingle();
            excerpt = post?.description?.slice(0, 300) ?? null;
        }

        const { error: upErr } = await db
            .from('reports')
            .update({ resolved_at: new Date().toISOString(), resolution, ...(excerpt != null ? { post_excerpt: excerpt } : {}) })
            .in('id', reportIds);
        if (upErr) throw upErr;

        if (action === 'delete_post') {
            if (!postId) throw new Error('Lipsește postarea.');
            await deletePostWithImages(db, postId);
        }
        if (action === 'ban_user') {
            if (!userId) throw new Error('Lipsește utilizatorul.');
            await banUser(db, userId);
        }

        return NextResponse.json({ ok: true, resolution });
    } catch (e) {
        return NextResponse.json({ error: e.message }, { status: 500 });
    }
}