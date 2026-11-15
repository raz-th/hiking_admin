import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../../lib/supabaseAdmin';
import { requireAdmin } from '../../../../lib/adminAuth';

export async function GET(request, { params }) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { id } = await params;
    const db = supabaseAdmin();

    const [profile, auth, hikes, posts, reports, friends] = await Promise.all([
        db.from('profiles').select('*').eq('id', id).maybeSingle(),
        db.auth.admin.getUserById(id),
        db.from('hikes').select('id, title, activity, distance_km, started_at').eq('user_id', id).order('started_at', { ascending: false }).limit(5),
        db.from('posts').select('id, description, visibility, created_at').eq('user_id', id).order('created_at', { ascending: false }).limit(5),
        db.from('reports').select('id, reason, created_at, post_id').eq('reported_user_id', id).order('created_at', { ascending: false }).limit(20),
        db.from('friendships').select('id', { count: 'exact', head: true }).eq('status', 'accepted').or(`requester_id.eq.${id},addressee_id.eq.${id}`),
    ]);

    if (!profile.data) return NextResponse.json({ error: 'Utilizatorul nu există.' }, { status: 404 });

    const u = auth.data?.user;
    return NextResponse.json({
        profile: profile.data,
        email: u?.email ?? null,
        lastSignIn: u?.last_sign_in_at ?? null,
        bannedUntil: u?.banned_until ?? null,
        friends: friends.count ?? 0,
        hikes: hikes.data || [],
        posts: posts.data || [],
        reports: reports.data || [],
    });
}

// { action: 'ban' | 'unban' }
export async function POST(request, { params }) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { id } = await params;
    const { action } = await request.json();
    const db = supabaseAdmin();

    const ban = action === 'ban';
    if (!ban && action !== 'unban') return NextResponse.json({ error: 'Acțiune necunoscută.' }, { status: 400 });

    // the real block: auth refuses sign-in and session refresh
    const { error: authErr } = await db.auth.admin.updateUserById(id, { ban_duration: ban ? '876000h' : 'none' });
    if (authErr) return NextResponse.json({ error: authErr.message }, { status: 500 });

    // stop app notifications to a suspended account
    if (ban) await db.from('push_tokens').delete().eq('user_id', id);

    const { data, error } = await db.from('profiles').update({ banned: ban }).eq('id', id).select('id, banned').single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(data);
}

export async function DELETE(request, { params }) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { id } = await params;
    const db = supabaseAdmin();

    // remove their files first (the database cascade doesn't touch storage)
    for (const bucket of ['avatars', 'hike-images', 'post_images']) {
        const { data: files } = await db.storage.from(bucket).list(id, { limit: 1000 });
        if (files?.length) await db.storage.from(bucket).remove(files.map((f) => `${id}/${f.name}`));
    }

    const { error } = await db.auth.admin.deleteUser(id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
}