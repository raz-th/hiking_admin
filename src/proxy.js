import { NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';

export async function proxy(request) {
    let response = NextResponse.next({ request });

    const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
        cookies: {
            getAll: () => request.cookies.getAll(),
            setAll(list) {
                list.forEach(({ name, value }) => request.cookies.set(name, value));
                response = NextResponse.next({ request });
                list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
            },
        },
    });

    // also refreshes the session cookie when needed
    const { data: { user } } = await supabase.auth.getUser();

    const { pathname } = request.nextUrl;
    const onLogin = pathname === '/login';
    const isApi = pathname.startsWith('/api');

    const redirect = (to) => {
        const url = request.nextUrl.clone();
        url.pathname = to.split('?')[0];
        url.search = to.includes('?') ? `?${to.split('?')[1]}` : '';
        return NextResponse.redirect(url);
    };

    if (!user) {
        if (onLogin || isApi) return response; // API routes answer 401 themselves
        return redirect(`/login?next=${encodeURIComponent(pathname)}`);
    }

    const { data: profile } = await supabase.from('profiles').select('is_admin').eq('id', user.id).maybeSingle();

    if (!profile?.is_admin) {
        if (isApi || onLogin) return response;
        return redirect('/login?error=forbidden');
    }

    if (onLogin) return redirect('/');
    return response;
}

export const config = {
    matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico|css|js|map)$).*)'],
};