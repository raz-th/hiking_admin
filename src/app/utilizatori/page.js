'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Search, X, Flag, Ban, RotateCcw, Trash2, Mail, Clock } from 'lucide-react';
import { adminFetch } from '../../lib/adminFetch';
import './utilizatori.css';

const FILTERS = [
    { key: 'all', label: 'Toți' },
    { key: 'reported', label: 'Raportați' },
    { key: 'banned', label: 'Suspendați' },
];

const date = (iso) => (iso ? new Date(iso).toLocaleDateString('ro-RO', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const dateTime = (iso) => (iso ? new Date(iso).toLocaleString('ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

function Avatar({ name, url, size = 34 }) {
    const initials = (name || '?').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
    return url ? (
        <img className="us-avatar" src={url} alt="" style={{ width: size, height: size }} />
    ) : (
        <span className="us-avatar us-avatar-fallback" style={{ width: size, height: size, fontSize: size * 0.38 }}>{initials}</span>
    );
}

function Detail({ id, onClose, onChanged, onDeleted }) {
    const [d, setD] = useState(null);
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        setD(null);
        setError(null);
        adminFetch(`/api/users/${id}`).then(setD).catch((e) => setError(e.message));
    }, [id]);

    const name = d?.profile.display_name || d?.profile.username || 'Utilizator';

    const toggleBan = async () => {
        const ban = !d.profile.banned;
        const msg = ban
            ? `Suspenzi contul lui ${name}? Nu se va mai putea autentifica și nu va mai primi notificări.`
            : `Reactivezi contul lui ${name}?`;
        if (!window.confirm(msg)) return;
        setBusy(true);
        try {
            const r = await adminFetch(`/api/users/${id}`, { method: 'POST', body: JSON.stringify({ action: ban ? 'ban' : 'unban' }) });
            setD((x) => ({ ...x, profile: { ...x.profile, banned: r.banned } }));
            onChanged(id, { banned: r.banned });
        } catch (e) {
            window.alert(e.message);
        } finally {
            setBusy(false);
        }
    };

    const remove = async () => {
        const typed = window.prompt(
            `Ștergi definitiv contul și toate datele lui ${name}?\nScrie username-ul (${d.profile.username || 'fără username'}) ca să confirmi.`
        );
        if (typed == null) return;
        if (typed.trim() !== (d.profile.username || '')) return window.alert('Username-ul nu se potrivește.');
        setBusy(true);
        try {
            await adminFetch(`/api/users/${id}`, { method: 'DELETE' });
            onDeleted(id);
        } catch (e) {
            window.alert(e.message);
            setBusy(false);
        }
    };

    return (
        <aside className="us-detail">
            <button className="us-close" onClick={onClose} aria-label="Închide"><X size={18} /></button>

            {error && <p className="us-muted is-error">{error}</p>}
            {!d && !error && <p className="us-muted">Se încarcă…</p>}

            {d && (
                <>
                    <div className="us-d-head">
                        <Avatar name={name} url={d.profile.avatar_url} size={56} />
                        <div>
                            <div className="us-d-name">{name}</div>
                            {d.profile.username && <div className="us-muted">@{d.profile.username}</div>}
                            {d.profile.banned && <span className="us-pill is-banned">Suspendat</span>}
                        </div>
                    </div>

                    <dl className="us-facts">
                        <div><dt><Mail size={13} /> Email</dt><dd>{d.email || '—'}</dd></div>
                        <div><dt><Clock size={13} /> Ultima autentificare</dt><dd>{dateTime(d.lastSignIn)}</dd></div>
                        <div><dt>Membru din</dt><dd>{date(d.profile.created_at)}</dd></div>
                        <div><dt>Prieteni</dt><dd>{d.friends}</dd></div>
                    </dl>

                    {d.reports.length > 0 && (
                        <section className="us-section">
                            <h3 className="is-danger"><Flag size={13} /> Raportat de {d.reports.length} ori</h3>
                            <ul className="us-mini">
                                {d.reports.map((r) => (
                                    <li key={r.id}><span>{r.reason}</span><span className="us-muted">{date(r.created_at)}</span></li>
                                ))}
                            </ul>
                        </section>
                    )}

                    <section className="us-section">
                        <h3>Activități recente</h3>
                        {d.hikes.length === 0 ? <p className="us-muted">Niciuna.</p> : (
                            <ul className="us-mini">
                                {d.hikes.map((h) => (
                                    <li key={h.id}>
                                        <span>{h.title || h.activity}</span>
                                        <span className="us-muted">{h.distance_km} km · {date(h.started_at)}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>

                    <section className="us-section">
                        <h3>Postări recente</h3>
                        {d.posts.length === 0 ? <p className="us-muted">Niciuna.</p> : (
                            <ul className="us-mini">
                                {d.posts.map((p) => (
                                    <li key={p.id}>
                                        <span className="us-clip">{p.description || '(fără text)'}</span>
                                        <span className="us-muted">{date(p.created_at)}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>

                    <div className="us-actions">
                        <button className={`us-btn${d.profile.banned ? '' : ' is-warn'}`} onClick={toggleBan} disabled={busy}>
                            {d.profile.banned ? <><RotateCcw size={14} /> Reactivează</> : <><Ban size={14} /> Suspendă</>}
                        </button>
                        <button className="us-btn is-danger" onClick={remove} disabled={busy}>
                            <Trash2 size={14} /> Șterge contul
                        </button>
                    </div>
                </>
            )}
        </aside>
    );
}

export default function UtilizatoriPage() {
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState('all');
    const [users, setUsers] = useState([]);
    const [page, setPage] = useState(0);
    const [hasMore, setHasMore] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [selected, setSelected] = useState(null);
    const reqId = useRef(0);

    const load = useCallback(async (nextPage = 0) => {
        const id = ++reqId.current;
        setLoading(true);
        setError(null);
        try {
            const p = new URLSearchParams({ filter, page: String(nextPage) });
            if (query.trim()) p.set('q', query.trim());
            const data = await adminFetch(`/api/users?${p}`);
            if (id !== reqId.current) return;
            setUsers((list) => (nextPage ? [...list, ...data.users] : data.users));
            setHasMore(data.hasMore);
            setPage(nextPage);
        } catch (e) {
            if (id === reqId.current) setError(e.message);
        } finally {
            if (id === reqId.current) setLoading(false);
        }
    }, [filter, query]);

    useEffect(() => {
        const t = setTimeout(() => load(0), query ? 350 : 0);
        return () => clearTimeout(t);
    }, [load]);

    const patchUser = (id, patch) => setUsers((list) => list.map((u) => (u.id === id ? { ...u, ...patch } : u)));

    return (
        <div className={`us${selected ? ' has-detail' : ''}`}>
            <div className="us-main">
                <div className="page-head">
                    <div>
                        <h1 className="page-title">Utilizatori</h1>
                        <p className="page-sub">Caută, verifică și gestionează conturi.</p>
                    </div>
                </div>

                <div className="us-toolbar">
                    <div className="us-filters">
                        {FILTERS.map((f) => (
                            <button key={f.key} className={`us-chip${filter === f.key ? ' is-on' : ''}`} onClick={() => setFilter(f.key)}>
                                {f.label}
                            </button>
                        ))}
                    </div>
                    <label className="us-search">
                        <Search size={15} />
                        <input
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Nume sau username"
                            disabled={filter === 'reported'}
                        />
                    </label>
                </div>

                {error && <p className="us-muted is-error">{error}</p>}

                <table className="us-table">
                    <thead>
                        <tr>
                            <th>Utilizator</th>
                            <th>Membru din</th>
                            <th className="num">Activități</th>
                            <th className="num">Postări</th>
                            <th className="num">Rapoarte</th>
                        </tr>
                    </thead>
                    <tbody>
                        {users.map((u) => {
                            const name = u.display_name || u.username || 'Utilizator';
                            return (
                                <tr
                                    key={u.id}
                                    className={`${selected === u.id ? 'is-selected' : ''}${u.banned ? ' is-banned' : ''}`}
                                    onClick={() => setSelected(u.id)}
                                >
                                    <td>
                                        <div className="us-who">
                                            <Avatar name={name} url={u.avatar_url} />
                                            <div>
                                                <div className="us-name">
                                                    {name}
                                                    {u.banned && <span className="us-pill is-banned">Suspendat</span>}
                                                </div>
                                                {u.username && <div className="us-muted">@{u.username}</div>}
                                            </div>
                                        </div>
                                    </td>
                                    <td className="us-muted">{date(u.created_at)}</td>
                                    <td className="num">{u.hikes}</td>
                                    <td className="num">{u.posts}</td>
                                    <td className={`num${u.reports ? ' is-danger' : ''}`}>{u.reports || '—'}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>

                {!loading && !error && users.length === 0 && <p className="us-empty">Niciun utilizator.</p>}

                <div className="us-more">
                    {loading ? <span className="us-muted">Se încarcă…</span> : hasMore ? (
                        <button className="us-more-btn" onClick={() => load(page + 1)}>Încarcă mai mulți</button>
                    ) : null}
                </div>
            </div>

            {selected && (
                <Detail
                    id={selected}
                    onClose={() => setSelected(null)}
                    onChanged={patchUser}
                    onDeleted={(id) => {
                        setUsers((list) => list.filter((u) => u.id !== id));
                        setSelected(null);
                    }}
                />
            )}
        </div>
    );
}