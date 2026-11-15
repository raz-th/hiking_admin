import { createClient } from '@supabase/supabase-js';

// server only: uses the service key, never import this in a 'use client' file
export function supabaseAdmin() {
    return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
    });
}