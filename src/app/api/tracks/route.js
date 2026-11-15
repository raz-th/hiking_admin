import { NextResponse } from 'next/server';
import { connection } from 'next/server';
import { supabaseAdmin } from '../../../lib/supabaseAdmin';

const SURFACES = ['tartan', 'rubber', 'asphalt', 'fine_gravel', 'gravel', 'grass', 'dirt', 'compacted', 'clay'];

export async function GET() {
    await connection();
    const { data, error } = await supabaseAdmin()
        .from('running_tracks')
        .select('id, name, sport, surface, lit, length_m, lat, lon, shape, hidden, manual_edit')
        .order('length_m', { ascending: false });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(data);
}

export async function PATCH(request) {
    if (request.headers.get('x-admin-secret') !== process.env.ADMIN_SECRET) {
        return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    if (!body?.id) return NextResponse.json({ error: 'missing id' }, { status: 400 });

    const patch = { manual_edit: true };
    if ('name' in body) patch.name = String(body.name || '').trim() || null;
    if ('surface' in body) patch.surface = SURFACES.includes(body.surface) ? body.surface : null;
    if ('lit' in body) patch.lit = body.lit === true ? true : body.lit === false ? false : null;
    if ('hidden' in body) patch.hidden = !!body.hidden;

    const { data, error } = await supabaseAdmin()
        .from('running_tracks')
        .update(patch)
        .eq('id', String(body.id))
        .select('id, name, sport, surface, lit, length_m, lat, lon, shape, hidden, manual_edit')
        .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(data);
}