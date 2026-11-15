'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { supabaseBrowser } from '../../lib/supabase/browser';
import './login.css';

function LoginForm() {
    const params = useSearchParams();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);

    // logged in but not an admin: say so and sign out
    useEffect(() => {
        if (params.get('error') === 'forbidden') {
            setError('Contul acesta nu are acces la panoul de administrare.');
            supabaseBrowser().auth.signOut();
        }
    }, [params]);

    const submit = async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const { error: err } = await supabaseBrowser().auth.signInWithPassword({
            email: email.trim().toLowerCase(),
            password,
        });
        if (err) {
            setBusy(false);
            setError(err.message.includes('Invalid') ? 'Email sau parolă greșite.' : err.message);
            return;
        }
        // full reload so the proxy sees the new session
        const next = params.get('next');
        window.location.href = next && next.startsWith('/') && next !== '/login' ? next : '/';
    };

    return (
        <form className="login-card" onSubmit={submit}>
            <div className="login-brand">
                <span className="brand-mark" aria-hidden>
                    <svg viewBox="0 0 24 24" width="18" height="18">
                        <path d="M3 19 L10 7 L14 13 L16.5 9.5 L21 19 Z" fill="currentColor" />
                    </svg>
                </span>
                <span className="brand-text">Hike<span className="brand-dim">admin</span></span>
            </div>

            <h1>Autentificare</h1>
            <p className="login-sub">Cu contul din aplicație. Doar administratorii au acces.</p>

            <label className="login-field">
                <span>Email</span>
                <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </label>
            <label className="login-field">
                <span>Parolă</span>
                <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>

            {error && <p className="login-error">{error}</p>}

            <button className="btn-primary login-btn" disabled={busy}>
                {busy ? 'Se verifică…' : 'Intră'}
            </button>
        </form>
    );
}

export default function LoginPage() {
    return (
        <div className="login-page">
            <Suspense>
                <LoginForm />
            </Suspense>
        </div>
    );
}