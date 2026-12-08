'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
    LayoutDashboard, Route, Activity, Images, Flag, MessageSquare, Users, Bell, LogOut,
} from 'lucide-react';
import { supabaseBrowser } from '../lib/supabase/browser';
import { adminFetch } from '../lib/adminFetch';

const GROUPS = [
    {
        items: [{ href: '/', label: 'Overview', icon: LayoutDashboard }],
    },
    {
        title: 'Conținut',
        items: [
            { href: '/trasee', label: 'Trasee', icon: Route },
            { href: '/piste', label: 'Piste de alergare', icon: Activity },
            { href: '/poze', label: 'Poze trasee', icon: Images },
        ],
    },
    {
        title: 'Comunitate',
        items: [
            { href: '/rapoarte', label: 'Rapoarte', icon: Flag },
            { href: '/postari', label: 'Postări', icon: MessageSquare },
            { href: '/utilizatori', label: 'Utilizatori', icon: Users },
        ],
    },
    {
        title: 'Sistem',
        items: [{ href: '/notificari', label: 'Notificări', icon: Bell }],
    },
];

const isActive = (pathname, href) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

export default function Sidebar({ badges = {} }) {
    const pathname = usePathname() || '/';
    const [email, setEmail] = useState(null);
    const [openReports, setOpenReports] = useState(0);

    // open reports count, refreshed on navigation and after a report is handled
    useEffect(() => {
        if (pathname === '/login') return;
        const load = () => adminFetch('/api/reports?count=1').then((d) => setOpenReports(d.open)).catch(() => { });
        load();
        window.addEventListener('reports-changed', load);
        return () => window.removeEventListener('reports-changed', load);
    }, [pathname]);

    useEffect(() => {
        supabaseBrowser().auth.getUser().then(({ data }) => setEmail(data.user?.email ?? null));
    }, []);

    if (pathname === '/login') return null;

    const logout = async () => {
        await supabaseBrowser().auth.signOut();
        window.location.href = '/login';
    };

    return (
        <nav className="sidebar">
            <Link href="/" className="brand">
                <span className="brand-mark" aria-hidden>
                    <svg viewBox="0 0 24 24" width="18" height="18">
                        <path d="M3 19 L10 7 L14 13 L16.5 9.5 L21 19 Z" fill="currentColor" />
                    </svg>
                </span>
                <span className="brand-text">
                    Hike<span className="brand-dim">admin</span>
                </span>
            </Link>

            <div className="nav-groups">
                {GROUPS.map((g, gi) => (
                    <div key={gi} className="nav-group">
                        {g.title && <div className="nav-group-title">{g.title}</div>}
                        {g.items.map(({ href, label, icon: Icon }) => {
                            const active = isActive(pathname, href);
                            const badge = href === '/rapoarte' ? openReports : badges[href];
                            return (
                                <Link
                                    key={href}
                                    href={href}
                                    className={`nav-link${active ? ' is-active' : ''}`}
                                    aria-current={active ? 'page' : undefined}
                                >
                                    <Icon size={17} strokeWidth={1.8} />
                                    <span className="nav-label">{label}</span>
                                    {badge > 0 && <span className="nav-badge">{badge > 99 ? '99+' : badge}</span>}
                                </Link>
                            );
                        })}
                    </div>
                ))}
            </div>

            <div className="sidebar-foot">
                <span className="env-dot" />
                <span className="sidebar-user" title={email || ''}>{email || '…'}</span>
                <button className="sidebar-logout" onClick={logout} title="Deconectare" aria-label="Deconectare">
                    <LogOut size={15} />
                </button>
            </div>
        </nav>
    );
}