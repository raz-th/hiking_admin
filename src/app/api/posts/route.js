import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabaseAdmin';
import { requireAdmin } from '../../../lib/adminAuth';

const PAGE = 30;

export async function GET(request) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const { searchParams } = new URL(request.url);
    const filter = searchParams.get('filter') || 'all';
    const q = (searchParams.get('q') || '').trim();
    const before = searchParams.get('before');

    const reported = filter === 'reported';
    let query = supabaseAdmin()
        .from('posts')
        .select(`
            id, user_id, description, location, images, visibility, created_at,
            distance_km, elevation_m, duration_hours, hike_id, trail_id,
            user:profiles!user_id(id, username, display_name, avatar_url),
            likes:post_likes(count),
            comments:post_comments(count),
            reports${reported ? '!inner' : ''}(id, reason, created_at)
        `)
        .order('created_at', { ascending: false })
        .limit(PAGE);

    if (filter === 'global') query = query.eq('visibility', 'global');
    if (filter === 'friends') query = query.eq('visibility', 'friends');
    if (q) query = query.ilike('description', `%${q}%`);
    if (before) query = query.lt('created_at', before);

    const { data, error } = await query;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const posts = data.map((p) => ({
        ...p,
        likes: p.likes?.[0]?.count ?? 0,
        comments: p.comments?.[0]?.count ?? 0,
        reports: p.reports || [],
    }));
    return NextResponse.json({ posts, hasMore: posts.length === PAGE });
}

export async function DELETE(request) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const id = new URL(request.url).searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'missing id' }, { status: 400 });

    const db = supabaseAdmin();
    const { data: post } = await db.from('posts').select('images').eq('id', id).maybeSingle();

    const { error } = await db.from('posts').delete().eq('id', id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // remove the post's own photos (photos reused from a hike stay)
    const paths = (post?.images || [])
        .map((u) => u.split('/post_images/')[1]?.split('?')[0])
        .filter(Boolean);
    if (paths.length) await db.storage.from('post_images').remove(paths);

    return NextResponse.json({ ok: true });
}