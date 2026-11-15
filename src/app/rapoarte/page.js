'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Flag, Trash2, Ban, Check, Globe, Users, ImageIcon } from 'lucide-react';
import { adminFetch } from '../../lib/adminFetch';
import './rapoarte.css';

const RESOLUTION = {
    dismissed: { label: 'Respins', tone: 'grey' },
    post_deleted: { label: 'Postare ștearsă', tone: 'red' },
    user_banned: { label: 'Autor suspendat', tone: 'red' },
};

function ago(iso) {
    const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (min < 60) return `acum ${Math.max(1, min)} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `acum ${h} h`;
    const d = Math.round(h / 24);
    if (d < 30) return `acum ${d} zile`;
    return new Date(iso).toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' });
}

// one card per post (or per user, when the post is gone)
function group(reports) {
    const map = new Map();
    for (const r of reports) {
        const key = r.post_id ? `p:${r.post_id}` : `u:${r.reported_user_id}:${r.post_excerpt || r.id}`;
        if (!map.has(key)) map.set(key, { key, post: r.post, postId: r.post_id, reported: r.reported, authorTotal: r.authorTotal, excerpt: r.post_excerpt, resolution: r.resolution, resolvedAt: r.resolved_at, items: [] });
        map.get(key).items.push(r);
    }
    return [...map.values()]
        .map((g) => {
            const reasons = new Map();
            for (const r of g.items) reasons.set(r.reason, (reasons.get(r.reason) || 0) + 1);
            const times = g.items.map((r) => new Date(r.created_at).getTime());
            return { ...g, reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]), first: Math.min(...times), last: Math.max(...times) };
        })
        .sort((a, b) => b.items.length - a.items.length || b.last - a.last);
}

function ReportCard({ g, open, onAction, busy }) {
    const author = g.reported?.display_name || g.reported?.username || 'Utilizator șters';
    const text = g.post?.description ?? g.excerpt;
    const ids = g.items.map((r) => r.id);
    const res = RESOLUTION[g.resolution];

    return (
        <article className={`rp-card${open ? '' : ' is-resolved'}`}>
            <header className="rp-head">
                <div className="rp-count">
                    <Flag size={14} />
                    <strong>{g.items.length}</strong> {g.items.length === 1 ? 'raport' : 'rapoarte'}
                </div>
                <span className="rp-time">
                    {g.items.length > 1 ? `primul ${ago(new Date(g.first).toISOString())} · ultimul ${ago(new Date(g.last).toISOString())}` : ago(new Date(g.last).toISOString())}
                </span>
            </header>

            <div className="rp-reasons">
                {g.reasons.map(([reason, n]) => (
                    <span key={reason} className="rp-reason">
                        {reason}{n > 1 && <em>×{n}</em>}
                    </span>
                ))}
            </div>

            <div className="rp-post">
                <div className="rp-author">
                    <Link href="/utilizatori" className="rp-author-name">{author}</Link>
                    {g.reported?.username && <span className="rp-muted">@{g.reported.username}</span>}
                    {g.reported?.banned && <span className="rp-pill is-red">Suspendat</span>}
                    {g.authorTotal > g.items.length && (
                        <span className="rp-pill is-amber">{g.authorTotal} rapoarte în total</span>
                    )}
                    {g.post && (
                        <span className="rp-vis">
                            {g.post.visibility === 'friends' ? <Users size={12} /> : <Globe size={12} />}
                        </span>
                    )}
                </div>

                {text ? <p className="rp-text">{text}</p> : <p className="rp-muted">(postare fără text)</p>}

                {g.post?.images?.length > 0 && (
                    <div className="rp-images">
                        {g.post.images.slice(0, 4).map((src) => (
                            <a key={src} href={src} target="_blank" rel="noreferrer"><img src={src} alt="" loading="lazy" /></a>
                        ))}
                        {g.post.images.length > 4 && <span className="rp-more"><ImageIcon size={13} /> +{g.post.images.length - 4}</span>}
                    </div>
                )}

                {!g.post && open && <p className="rp-muted">Postarea nu mai există.</p>}
            </div>

            {open ? (
                <footer className="rp-actions">
                    <button className="rp-btn" disabled={busy} onClick={() => onAction(g, 'dismiss', ids)}>
                        <Check size={14} /> Respinge
                    </button>
                    {g.post && (
                        <button className="rp-btn is-danger" disabled={busy} onClick={() => onAction(g, 'delete_post', ids)}>
                            <Trash2 size={14} /> Șterge postarea
                        </button>
                    )}
                    {g.reported && !g.reported.banned && (
                        <button className="rp-btn is-danger" disabled={busy} onClick={() => onAction(g, 'ban_user', ids)}>
                            <Ban size={14} /> Suspendă autorul
                        </button>
                    )}
                </footer>
            ) : (
                <footer className="rp-resolved">
                    {res && <span className={`rp-pill is-${res.tone}`}>{res.label}</span>}
                    <span className="rp-muted">{g.resolvedAt ? ago(g.resolvedAt) : ''}</span>
                </footer>
            )}
        </article>
    );
}

export default function RapoartePage() {
    const [tab, setTab] = useState('open');
    const [reports, setReports] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [busyKey, setBusyKey] = useState(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            setReports(await adminFetch(`/api/reports?status=${tab === 'open' ? 'open' : 'resolved'}`));
        } catch (e) {
            setError(e.message);
        } finally {
            setLoading(false);
        }
    }, [tab]);

    useEffect(() => { load(); }, [load]);

    const groups = useMemo(() => group(reports), [reports]);

    const act = async (g, action, reportIds) => {
        const author = g.reported?.display_name || g.reported?.username || 'autorul';
        const msg = {
            dismiss: 'Respingi rapoartele? Postarea rămâne publicată.',
            delete_post: 'Ștergi definitiv postarea? Comentariile, aprecierile și pozele ei se șterg și ele.',
            ban_user: `Suspenzi contul lui ${author}? Nu se va mai putea autentifica.`,
        }[action];
        if (!window.confirm(msg)) return;

        setBusyKey(g.key);
        try {
            await adminFetch('/api/reports', {
                method: 'POST',
                body: JSON.stringify({ action, reportIds, postId: g.postId, userId: g.reported?.id }),
            });
            setReports((list) => list.filter((r) => !reportIds.includes(r.id)));
            window.dispatchEvent(new Event('reports-changed')); // sidebar badge
        } catch (e) {
            window.alert(e.message);
        } finally {
            setBusyKey(null);
        }
    };

    return (
        <>
            <div className="page-head">
                <div>
                    <h1 className="page-title">Rapoarte</h1>
                    <p className="page-sub">Postări semnalate de utilizatori. Cele mai raportate primele.</p>
                </div>
            </div>

            <div className="rp-tabs">
                <button className={`rp-tab${tab === 'open' ? ' is-on' : ''}`} onClick={() => setTab('open')}>Deschise</button>
                <button className={`rp-tab${tab === 'resolved' ? ' is-on' : ''}`} onClick={() => setTab('resolved')}>Rezolvate</button>
            </div>

            {error && <p className="rp-muted is-error">{error}</p>}
            {loading && <p className="rp-muted">Se încarcă…</p>}

            {!loading && !error && groups.length === 0 && (
                <div className="rp-empty">
                    <Check size={22} />
                    <p>{tab === 'open' ? 'Niciun raport deschis. Comunitatea e liniștită.' : 'Niciun raport rezolvat încă.'}</p>
                </div>
            )}

            <div className="rp-list">
                {groups.map((g) => (
                    <ReportCard key={g.key} g={g} open={tab === 'open'} onAction={act} busy={busyKey === g.key} />
                ))}
            </div>
        </>
    );
}