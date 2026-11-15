'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Search, Trash2, MessageSquare, Heart, Globe, Users, Flag, MapPin, ChevronDown, ChevronUp } from 'lucide-react';
import { adminFetch } from '../../lib/adminFetch';
import './postari.css';

const FILTERS = [
    { key: 'all', label: 'Toate' },
    { key: 'global', label: 'Publice' },
    { key: 'friends', label: 'Doar prieteni' },
    { key: 'reported', label: 'Raportate' },
];

function ago(iso) {
    const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (min < 1) return 'acum';
    if (min < 60) return `acum ${min} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `acum ${h} h`;
    const d = Math.round(h / 24);
    if (d < 30) return `acum ${d} zile`;
    return new Date(iso).toLocaleDateString('ro-RO', { day: 'numeric', month: 'short', year: 'numeric' });
}

function Comments({ postId, onCountChange }) {
    const [items, setItems] = useState(null);
    const [error, setError] = useState(null);

    useEffect(() => {
        adminFetch(`/api/comments?postId=${postId}`).then(setItems).catch((e) => setError(e.message));
    }, [postId]);

    const remove = async (c) => {
        if (!window.confirm('Ștergi comentariul?')) return;
        try {
            await adminFetch(`/api/comments?id=${c.id}`, { method: 'DELETE' });
            setItems((list) => list.filter((x) => x.id !== c.id));
            onCountChange(-1);
        } catch (e) {
            window.alert(e.message);
        }
    };

    if (error) return <p className="po-muted is-error">{error}</p>;
    if (!items) return <p className="po-muted">Se încarcă…</p>;
    if (!items.length) return <p className="po-muted">Niciun comentariu.</p>;

    return (
        <ul className="po-comments">
            {items.map((c) => (
                <li key={c.id}>
                    <div>
                        <span className="po-c-user">{c.user?.display_name || c.user?.username || 'Utilizator'}</span>
                        <span className="po-c-time">{ago(c.created_at)}</span>
                        <p>{c.content}</p>
                    </div>
                    <button className="po-icon-btn" title="Șterge comentariul" onClick={() => remove(c)}>
                        <Trash2 size={14} />
                    </button>
                </li>
            ))}
        </ul>
    );
}

function PostRow({ post, onDelete, onCommentsChange }) {
    const [open, setOpen] = useState(false);
    const name = post.user?.display_name || post.user?.username || 'Utilizator';
    const stats = [
        post.distance_km && `${post.distance_km} km`,
        post.elevation_m && `↗ ${post.elevation_m} m`,
        post.duration_hours && `${post.duration_hours} h`,
    ].filter(Boolean);
    const reasons = [...new Set(post.reports.map((r) => r.reason))];

    return (
        <article className={`po-post${post.reports.length ? ' is-reported' : ''}`}>
            <header className="po-post-head">
                <div className="po-author">
                    <span className="po-name">{name}</span>
                    {post.user?.username && <span className="po-handle">@{post.user.username}</span>}
                </div>
                <div className="po-meta">
                    {post.visibility === 'friends' ? <Users size={13} /> : <Globe size={13} />}
                    <span>{ago(post.created_at)}</span>
                    {post.hike_id && <span className="po-tag">GPS</span>}
                </div>
            </header>

            {post.reports.length > 0 && (
                <div className="po-reports">
                    <Flag size={13} />
                    <span>
                        {post.reports.length} {post.reports.length === 1 ? 'raport' : 'rapoarte'}: {reasons.join(', ')}
                    </span>
                </div>
            )}

            {post.description && <p className="po-text">{post.description}</p>}

            {(post.location || stats.length > 0) && (
                <div className="po-facts">
                    {post.location && (
                        <span><MapPin size={12} /> {post.location}</span>
                    )}
                    {stats.map((s) => <span key={s}>{s}</span>)}
                </div>
            )}

            {post.images?.length > 0 && (
                <div className="po-images">
                    {post.images.map((src) => (
                        <a key={src} href={src} target="_blank" rel="noreferrer">
                            <img src={src} alt="" loading="lazy" />
                        </a>
                    ))}
                </div>
            )}

            <footer className="po-foot">
                <span className="po-count"><Heart size={13} /> {post.likes}</span>
                <button className="po-count po-toggle" onClick={() => setOpen((o) => !o)}>
                    <MessageSquare size={13} /> {post.comments}
                    {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
                <button className="po-delete" onClick={() => onDelete(post)}>
                    <Trash2 size={14} /> Șterge postarea
                </button>
            </footer>

            {open && <Comments postId={post.id} onCountChange={(d) => onCommentsChange(post.id, d)} />}
        </article>
    );
}

export default function PostariPage() {
    const [filter, setFilter] = useState('all');
    const [query, setQuery] = useState('');
    const [posts, setPosts] = useState([]);
    const [hasMore, setHasMore] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const reqId = useRef(0);

    const load = useCallback(async (append = false, before = null) => {
        const id = ++reqId.current;
        setLoading(true);
        setError(null);
        try {
            const p = new URLSearchParams({ filter });
            if (query.trim()) p.set('q', query.trim());
            if (before) p.set('before', before);
            const data = await adminFetch(`/api/posts?${p}`);
            if (id !== reqId.current) return;
            setPosts((list) => (append ? [...list, ...data.posts] : data.posts));
            setHasMore(data.hasMore);
        } catch (e) {
            if (id === reqId.current) setError(e.message);
        } finally {
            if (id === reqId.current) setLoading(false);
        }
    }, [filter, query]);

    // reload on filter change; search waits for typing to pause
    useEffect(() => {
        const t = setTimeout(() => load(false), query ? 350 : 0);
        return () => clearTimeout(t);
    }, [load]);

    const remove = async (post) => {
        if (!window.confirm('Ștergi definitiv postarea? Comentariile și aprecierile ei se șterg și ele.')) return;
        try {
            await adminFetch(`/api/posts?id=${post.id}`, { method: 'DELETE' });
            setPosts((list) => list.filter((p) => p.id !== post.id));
        } catch (e) {
            window.alert(e.message);
        }
    };

    const changeComments = (postId, delta) =>
        setPosts((list) => list.map((p) => (p.id === postId ? { ...p, comments: Math.max(0, p.comments + delta) } : p)));

    return (
        <>
            <div className="page-head">
                <div>
                    <h1 className="page-title">Postări</h1>
                    <p className="page-sub">Tot ce apare în comunitate, cele mai noi primele.</p>
                </div>
            </div>

            <div className="po-toolbar">
                <div className="po-filters">
                    {FILTERS.map((f) => (
                        <button
                            key={f.key}
                            className={`po-chip${filter === f.key ? ' is-on' : ''}${f.key === 'reported' ? ' is-flag' : ''}`}
                            onClick={() => setFilter(f.key)}
                        >
                            {f.label}
                        </button>
                    ))}
                </div>
                <label className="po-search">
                    <Search size={15} />
                    <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Caută în text" />
                </label>
            </div>

            {error && <p className="po-muted is-error">{error}</p>}

            <div className="po-list">
                {posts.map((p) => (
                    <PostRow key={p.id} post={p} onDelete={remove} onCommentsChange={changeComments} />
                ))}
            </div>

            {!loading && !error && posts.length === 0 && (
                <p className="po-empty">{filter === 'reported' ? 'Nicio postare raportată.' : 'Nicio postare.'}</p>
            )}

            <div className="po-more">
                {loading ? (
                    <span className="po-muted">Se încarcă…</span>
                ) : hasMore ? (
                    <button className="po-more-btn" onClick={() => load(true, posts[posts.length - 1]?.created_at)}>
                        Încarcă mai multe
                    </button>
                ) : null}
            </div>
        </>
    );
}