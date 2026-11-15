import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';

// the logged-in user's client, on the server (reads the session cookie)
export async function createClient() {
    const store = await cookies();
    return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
        cookies: {
            getAll: () => store.getAll(),
            setAll(list) {
                try {
                    list.forEach(({ name, value, options }) => store.set(name, value, options));
                } catch {
                    // called from a server component: the proxy refreshes cookies instead
                }
            },
        },
    });
}