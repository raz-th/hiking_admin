import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabaseAdmin';
import { requireAdmin } from '../../../lib/adminAuth';

export async function GET(request) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const postId = new URL(request.url).searchParams.get('postId');
    if (!postId) return NextResponse.json({ error: 'missing postId' }, { status: 400 });

    const { data, error } = await supabaseAdmin()
        .from('post_comments')
        .select('id, content, created_at, user_id, user:profiles!user_id(username, display_name)')
        .eq('post_id', postId)
        .order('created_at', { ascending: true });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(data);
}

export async function DELETE(request) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const id = new URL(request.url).searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'missing id' }, { status: 400 });

    const { error } = await supabaseAdmin().from('post_comments').delete().eq('id', id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
}