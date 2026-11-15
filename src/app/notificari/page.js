'use client';

import { useEffect, useState } from 'react';
import { Send, Smartphone, History, FlaskConical } from 'lucide-react';
import { adminFetch } from '../../lib/adminFetch';
import './notificari.css';

const AUDIENCES = [
    { key: 'all', label: 'Toți utilizatorii' },
    { key: 'active', label: 'Activi (30 zile)' },
    { key: 'android', label: 'Doar Android' },
    { key: 'ios', label: 'Doar iOS' },
    { key: 'test', label: 'Test: un utilizator' },
];

const TARGETS = [
    { key: '/', label: 'Ecranul principal' },
    { key: '/explore', label: 'Explorează' },
    { key: '/social', label: 'Comunitate' },
    { key: '/jurnal', label: 'Jurnal' },
    { key: 'trail', label: 'Un traseu anume' },
    { key: 'custom', label: 'Altă cale' },
];

function when(iso) {
    return new Date(iso).toLocaleString('ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function NotificariPage() {
    const [title, setTitle] = useState('');
    const [body, setBody] = useState('');
    const [audience, setAudience] = useState('test');
    const [username, setUsername] = useState('');
    const [target, setTarget] = useState('/');
    const [trailId, setTrailId] = useState('');
    const [customPath, setCustomPath] = useState('');
    const [devices, setDevices] = useState(null);
    const [sending, setSending] = useState(false);
    const [notice, setNotice] = useState(null);
    const [history, setHistory] = useState([]);

    const url = target === 'trail' ? (trailId ? `/trail/${trailId.trim()}` : '') : target === 'custom' ? customPath.trim() : target;

    const loadHistory = () => adminFetch('/api/notifications').then(setHistory).catch(() => {});
    useEffect(() => { loadHistory(); }, []);

    // how many devices the chosen audience reaches
    useEffect(() => {
        if (audience === 'test' && !username.trim()) {
            setDevices(null);
            return;
        }
        const t = setTimeout(() => {
            const p = new URLSearchParams({ audience });
            if (audience === 'test') p.set('username', username.trim());
            adminFetch(`/api/notifications?${p}`)
                .then((d) => setDevices(d.error ? { n: 0, error: d.error } : { n: d.devices }))
                .catch(() => setDevices(null));
        }, audience === 'test' ? 400 : 0);
        return () => clearTimeout(t);
    }, [audience, username]);

    const canSend = title.trim() && body.trim() && url && devices?.n > 0 && !sending;

    const send = async () => {
        const who = audience === 'test' ? `@${username.replace(/^@/, '')}` : AUDIENCES.find((a) => a.key === audience).label.toLowerCase();
        if (!window.confirm(`Trimiți notificarea către ${who} (${devices.n} ${devices.n === 1 ? 'dispozitiv' : 'dispozitive'})?`)) return;

        setSending(true);
        setNotice(null);
        try {
            const r = await adminFetch('/api/notifications', {
                method: 'POST',
                body: JSON.stringify({ title, body, url, audience, username }),
            });
            setNotice({ ok: true, text: `Trimisă: ${r.delivered} livrate${r.failed ? `, ${r.failed} eșuate` : ''}.` });
            if (audience !== 'test') {
                setTitle('');
                setBody('');
            }
            loadHistory();
        } catch (e) {
            setNotice({ ok: false, text: e.message });
        } finally {
            setSending(false);
        }
    };

    return (
        <>
            <div className="page-head">
                <div>
                    <h1 className="page-title">Notificări</h1>
                    <p className="page-sub">Anunțuri trimise pe telefoanele utilizatorilor.</p>
                </div>
            </div>

            <div className="nt-grid">
                {/* ---------- composer ---------- */}
                <section className="panel nt-form">
                    <label className="nt-field">
                        <span>Titlu <em>{title.length}/80</em></span>
                        <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="Trasee noi în Bucegi" />
                    </label>

                    <label className="nt-field">
                        <span>Mesaj <em>{body.length}/240</em></span>
                        <textarea
                            rows={3}
                            value={body}
                            maxLength={240}
                            onChange={(e) => setBody(e.target.value)}
                            placeholder="Am adăugat 12 trasee noi, cu profil de altitudine și vremea pe vârf."
                        />
                    </label>

                    <div className="nt-field">
                        <span>Cui</span>
                        <div className="nt-chips">
                            {AUDIENCES.map((a) => (
                                <button
                                    key={a.key}
                                    className={`nt-chip${audience === a.key ? ' is-on' : ''}`}
                                    onClick={() => setAudience(a.key)}
                                >
                                    {a.key === 'test' && <FlaskConical size={13} />} {a.label}
                                </button>
                            ))}
                        </div>
                        {audience === 'test' && (
                            <input
                                className="nt-inline"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                placeholder="username (fără @)"
                            />
                        )}
                    </div>

                    <div className="nt-field">
                        <span>La apăsare deschide</span>
                        <select value={target} onChange={(e) => setTarget(e.target.value)}>
                            {TARGETS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                        </select>
                        {target === 'trail' && (
                            <input className="nt-inline" value={trailId} onChange={(e) => setTrailId(e.target.value)} placeholder="ID traseu, ex. 15616509" />
                        )}
                        {target === 'custom' && (
                            <input className="nt-inline" value={customPath} onChange={(e) => setCustomPath(e.target.value)} placeholder="/cale/din/aplicatie" />
                        )}
                    </div>

                    <div className="nt-send-row">
                        <span className={`nt-reach${devices?.error ? ' is-error' : ''}`}>
                            <Smartphone size={14} />
                            {devices == null
                                ? '—'
                                : devices.error
                                    ? devices.error
                                    : `${devices.n} ${devices.n === 1 ? 'dispozitiv' : 'dispozitive'}`}
                        </span>
                        <button className="btn-primary nt-send" disabled={!canSend} onClick={send}>
                            <Send size={14} /> {sending ? 'Se trimite…' : audience === 'test' ? 'Trimite testul' : 'Trimite'}
                        </button>
                    </div>

                    {notice && <p className={`nt-notice${notice.ok ? '' : ' is-error'}`}>{notice.text}</p>}
                </section>

                {/* ---------- phone preview ---------- */}
                <aside className="nt-preview">
                    <div className="nt-phone">
                        <div className="nt-phone-time">9:41</div>
                        <div className="nt-card">
                            <div className="nt-card-top">
                                <span className="nt-app-icon" />
                                <span className="nt-app-name">HIKE</span>
                                <span className="nt-app-when">acum</span>
                            </div>
                            <div className="nt-card-title">{title || 'Titlul notificării'}</div>
                            <div className="nt-card-body">{body || 'Textul mesajului apare aici.'}</div>
                        </div>
                    </div>
                    <p className="nt-hint">Pe telefon, textul lung se taie după 2–3 rânduri.</p>
                </aside>
            </div>

            {/* ---------- history ---------- */}
            <section className="nt-history">
                <h2><History size={15} /> Trimise recent</h2>
                {history.length === 0 ? (
                    <p className="nt-muted">Nicio notificare trimisă încă.</p>
                ) : (
                    <table className="nt-table">
                        <thead>
                            <tr>
                                <th>Când</th>
                                <th>Mesaj</th>
                                <th>Public</th>
                                <th className="num">Livrate</th>
                            </tr>
                        </thead>
                        <tbody>
                            {history.map((h) => (
                                <tr key={h.id}>
                                    <td className="nt-when">{when(h.created_at)}</td>
                                    <td>
                                        <div className="nt-h-title">{h.title}</div>
                                        <div className="nt-h-body">{h.body}</div>
                                    </td>
                                    <td className="nt-muted">{h.audience}</td>
                                    <td className="num">
                                        {h.delivered}/{h.devices}
                                        {h.failed > 0 && <span className="nt-failed"> · {h.failed} eșuate</span>}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </section>
        </>
    );
}