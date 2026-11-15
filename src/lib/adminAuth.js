import { NextResponse } from 'next/server';
import { createClient } from './supabase/server';
import { supabaseAdmin } from './supabaseAdmin';

// null if the logged-in user is an admin, otherwise the error response to return
export async function requireAdmin() {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Nu ești autentificat.' }, { status: 401 });

    const { data } = await supabaseAdmin().from('profiles').select('is_admin').eq('id', user.id).maybeSingle();
    if (!data?.is_admin) return NextResponse.json({ error: 'Fără drepturi de admin.' }, { status: 403 });

    return null;
}