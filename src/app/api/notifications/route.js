import { NextResponse } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabaseAdmin';
import { requireAdmin } from '../../../lib/adminAuth';

const AUDIENCES = ['all', 'active', 'android', 'ios', 'test'];

// which push tokens the audience covers
async function tokensFor(db, audience, username) {
    let userIds = null;

    if (audience === 'test') {
        const { data: p } = await db.from('profiles').select('id').eq('username', String(username || '').replace(/^@/, '')).maybeSingle();
        if (!p) throw new Error('Utilizatorul nu există.');
        userIds = [p.id];
    } else {
        // everyone who hasn't turned announcements off
        const { data: allowed, error } = await db.from('profiles').select('id').eq('notify_news', true);
        if (error) throw error;
        userIds = allowed.map((p) => p.id);

        if (audience === 'active') {
            const since = new Date(Date.now() - 30 * 864e5).toISOString();
            const { data: active } = await db.from('hikes').select('user_id').gte('started_at', since);
            const activeSet = new Set((active || []).map((h) => h.user_id));
            userIds = userIds.filter((id) => activeSet.has(id));
        }
    }

    if (!userIds.length) return [];

    // fetch tokens in chunks (long id lists don't fit in one URL)
    const tokens = [];
    for (let i = 0; i < userIds.length; i += 200) {
        let q = db.from('push_tokens').select('token, platform').in('user_id', userIds.slice(i, i + 200));
        if (audience === 'android') q = q.eq('platform', 'android');
        if (audience === 'ios') q = q.eq('platform', 'ios');
        const { data, error } = await q;
        if (error) throw error;
        tokens.push(...data);
    }
    return tokens;
}

// history + device counts per audience (for the form)
export async function GET(request) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const db = supabaseAdmin();
    const { searchParams } = new URL(request.url);

    // preview count for one audience
    const audience = searchParams.get('audience');
    if (audience) {
        try {
            const tokens = await tokensFor(db, audience, searchParams.get('username'));
            return NextResponse.json({ devices: tokens.length });
        } catch (e) {
            return NextResponse.json({ devices: 0, error: e.message });
        }
    }

    const { data, error } = await db.from('broadcasts').select('*').order('created_at', { ascending: false }).limit(30);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(data);
}

export async function POST(request) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const { title, body, url, audience, username } = await request.json();
    if (!title?.trim() || !body?.trim()) return NextResponse.json({ error: 'Titlul și mesajul sunt obligatorii.' }, { status: 400 });
    if (!AUDIENCES.includes(audience)) return NextResponse.json({ error: 'Public necunoscut.' }, { status: 400 });

    const db = supabaseAdmin();
    let tokens;
    try {
        tokens = await tokensFor(db, audience, username);
    } catch (e) {
        return NextResponse.json({ error: e.message }, { status: 400 });
    }
    if (!tokens.length) return NextResponse.json({ error: 'Niciun dispozitiv în acest public.' }, { status: 400 });

    const messages = tokens.map((t) => ({
        to: t.token,
        title: title.trim().slice(0, 80),
        body: body.trim().slice(0, 240),
        data: { url: url || '/' },
        sound: 'default',
        channelId: 'default',
    }));

    let delivered = 0;
    let failed = 0;
    const dead = [];

    // Expo accepts up to 100 messages per request
    for (let i = 0; i < messages.length; i += 100) {
        const chunk = messages.slice(i, i + 100);
        try {
            const res = await fetch('https://exp.host/--/api/v2/push/send', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify(chunk),
            });
            const json = await res.json();
            (json?.data || []).forEach((ticket, j) => {
                if (ticket?.status === 'ok') delivered += 1;
                else {
                    failed += 1;
                    if (ticket?.details?.error === 'DeviceNotRegistered') dead.push(chunk[j].to);
                }
            });
        } catch {
            failed += chunk.length;
        }
    }

    if (dead.length) await db.from('push_tokens').delete().in('token', dead);

    const label = audience === 'test' ? `test: @${String(username).replace(/^@/, '')}` : audience;
    const { data: row } = await db
        .from('broadcasts')
        .insert({ title: title.trim(), body: body.trim(), url: url || '/', audience: label, devices: tokens.length, delivered, failed })
        .select()
        .single();

    return NextResponse.json(row ?? { delivered, failed, devices: tokens.length });
}