'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import './poze.css';
import { adminFetch } from '../../lib/adminFetch';

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
const MAP_STYLE = 'raz-th/cmwaqfx60006201sbgwhj9ixn';
const BULK = 20; // "Caută pentru următoarele 20"

// ---------- helpers ----------

// admin APIs: the login session cookie does the authentication
const call = (path, { method = 'POST', body } = {}) =>
    adminFetch(path, { method, body: body ? JSON.stringify(body) : undefined });

function encodePolyline(points) {
    let lat = 0, lng = 0, out = '';
    const enc = (v) => {
        v = v < 0 ? ~(v << 1) : v << 1;
        let s = '';
        while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
        return s + String.fromCharCode(v + 63);
    };
    for (const [la0, ln0] of points) {
        const la = Math.round(la0 * 1e5), ln = Math.round(ln0 * 1e5);
        out += enc(la - lat) + enc(ln - lng);
        lat = la; lng = ln;
    }
    return out;
}

// segments come as [[lat, lon], ...]
function mapUrl(segments, w = 640, h = 360) {
    if (!MAPBOX_TOKEN || !segments?.length) return null;
    const paths = segments.slice(0, 6).map((s) => encodeURIComponent(encodePolyline(s)));
    const overlay = [...paths.map((p) => `path-6+14170f-0.8(${p})`), ...paths.map((p) => `path-3+f4f1e8(${p})`)].join(',');
    return `https://api.mapbox.com/styles/v1/${MAP_STYLE}/static/${overlay}/auto/${w}x${h}@2x?padding=30&access_token=${MAPBOX_TOKEN}`;
}

// resize in the browser so the upload stays small
function resizeToJpeg(file, max = 1600) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const k = Math.min(1, max / Math.max(img.width, img.height));
            const c = document.createElement('canvas');
            c.width = Math.round(img.width * k);
            c.height = Math.round(img.height * k);
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            URL.revokeObjectURL(img.src);
            resolve(c.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = reject;
        img.src = URL.createObjectURL(file);
    });
}

// Commons thumbnail at a width Wikimedia actually serves (500 or 1280)
const commonsThumb = (c, w) => {
    const src = c.thumb_url || c.url;
    return /\/thumb\//.test(src) ? src.replace(/\/\d+px-/, `/${w}px-`) : src;
};

const fmtDist = (m) => (m == null ? '' : m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);

// ---------- page ----------

export default function PozePage() {
    const [mode, setMode] = useState('pending');      // pending | missing
    const [featuredOnly, setFeaturedOnly] = useState(false);
    const [items, setItems] = useState([]);
    const [index, setIndex] = useState(0);
    const [picked, setPicked] = useState(0);         // index of the selected proposal
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState('');
    const [counts, setCounts] = useState({ pending: null, missing: null });
    const [log, setLog] = useState([]);
    const skipped = useRef(new Set());
    const fileRef = useRef(null);

    const note = (msg) => setLog((l) => [`${new Date().toLocaleTimeString('ro-RO')}  ${msg}`, ...l].slice(0, 8));

    const load = useCallback(async () => {
        setLoading(true);
        setItems([]); // don't show the old tab's rows while the new ones load
        try {
            const skip = [...skipped.current].join(',');
            const data = await call(`/api/photos/queue?mode=${mode}&limit=${mode === 'missing' ? 40 : 10}&skip=${skip}${featuredOnly ? '&featured=1' : ''}`, { method: 'GET' });
            setItems(data.items || []);
            setIndex(0);
            setPicked(0);
            setCounts((c) => ({
                pending: data.pendingTrails ?? c.pending,
                missing: data.missingTotal ?? c.missing,
            }));
        } catch (e) {
            note(e.message);
        } finally {
            setLoading(false);
        }
    }, [mode, featuredOnly]);

    useEffect(() => { skipped.current = new Set(); load(); }, [load]);

    // the list holds trails ("Fără poză") or trails + proposals ("De aprobat"); only the latter can be reviewed
    const current = mode === 'pending' && items[index]?.candidates ? items[index] : null;

    // move on; reload when the batch runs out
    const next = (removeCurrent) => {
        setPicked(0);
        if (removeCurrent) {
            const rest = items.filter((_, i) => i !== index);
            setItems(rest);
            if (index >= rest.length) setIndex(Math.max(0, rest.length - 1));
            if (rest.length < 2) load();
        } else if (index < items.length - 1) {
            setIndex(index + 1);
        } else {
            load();
        }
    };

    // ---------- actions ----------
    const approve = async () => {
        const c = current?.candidates?.[picked];
        if (!c || busy) return;
        setBusy('approve');
        try {
            await call('/api/photos/approve', { body: { candidateId: c.id } });
            note(`✓ ${current.trail.name}`);
            next(true);
        } catch (e) { note(`Eroare: ${e.message}`); }
        setBusy('');
    };

    const rejectAll = async () => {
        if (!current || busy) return;
        setBusy('reject');
        try {
            await call('/api/photos/reject', { body: { trailId: current.trail.id } });
            note(`✗ ${current.trail.name}: nicio poză bună`);
            next(true);
        } catch (e) { note(`Eroare: ${e.message}`); }
        setBusy('');
    };

    const skip = () => {
        if (!current) return;
        skipped.current.add(current.trail.id);
        next(false);
    };

    const searchFurther = async (trailId) => {
        setBusy('search');
        try {
            const r = await call('/api/photos/suggest', { body: { trailId, radius: 8000 } });
            note(r.added ? `${r.added} propuneri noi (8 km)` : 'Nimic nou nici la 8 km');
            await load();
        } catch (e) { note(`Eroare: ${e.message}`); }
        setBusy('');
    };

    const suggest = async (trail) => {
        const r = await call('/api/photos/suggest', { body: { trailId: trail.id } });
        setItems((list) => list.map((t) => (t.id === trail.id ? { ...t, photo_searched_at: new Date().toISOString(), lastFound: r.added } : t)));
        return r.added;
    };

    const suggestOne = async (trail) => {
        setBusy(trail.id);
        try {
            const n = await suggest(trail);
            note(n ? `${trail.name}: ${n} propuneri` : `${trail.name}: nimic găsit`);
        } catch (e) { note(`Eroare: ${e.message}`); }
        setBusy('');
    };

    const suggestBulk = async () => {
        const batch = items.filter((t) => !t.photo_searched_at).slice(0, BULK);
        if (!batch.length) return note('Toate traseele din listă au fost deja căutate.');
        setBusy('bulk');
        let found = 0;
        for (let i = 0; i < batch.length; i++) {
            setBusy(`bulk:${i + 1}/${batch.length}`);
            try { if (await suggest(batch[i])) found++; } catch (e) { note(`${batch[i].name}: ${e.message}`); }
        }
        note(`Gata: ${found} din ${batch.length} trasee au propuneri. Le găsești la „De aprobat”.`);
        setBusy('');
        load();
    };

    const uploadOwn = async (file, trailId) => {
        if (!file || !trailId) return;
        const credit = prompt('Cine apare ca autor?', localStorage.getItem('photoCredit') || '');
        if (credit === null) return;
        localStorage.setItem('photoCredit', credit);
        setBusy('upload');
        try {
            const image = await resizeToJpeg(file);
            await call('/api/photos/upload', { body: { trailId, image, credit } });
            note('✓ Poza ta a fost pusă la traseu');
            if (mode === 'pending') next(true); else load();
        } catch (e) { note(`Eroare: ${e.message}`); }
        setBusy('');
    };

    // ---------- keyboard: 1–6 pick, Enter approve, X none, S / → skip, ← back ----------
    useEffect(() => {
        const onKey = (e) => {
            if (mode !== 'pending' || !current) return;
            if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
            const n = Number(e.key);
            if (n >= 1 && n <= current.candidates.length) setPicked(n - 1);
            else if (e.key === 'Enter') approve();
            else if (e.key.toLowerCase() === 'x') rejectAll();
            else if (e.key.toLowerCase() === 's' || e.key === 'ArrowRight') skip();
            else if (e.key === 'ArrowLeft') { setIndex((i) => Math.max(0, i - 1)); setPicked(0); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    // ---------- render ----------
    const chosen = current?.candidates?.[picked];
    const trailMap = current ? mapUrl(current.trail.segments) : null;

    return (
        <main className="pz">
            <header className="pz-head">
                <div>
                    <h1>Poze trasee</h1>
                    <p className="pz-muted">
                        {counts.pending != null && <>{counts.pending} de aprobat</>}
                        {counts.missing != null && <>  ·  {counts.missing} fără poză</>}
                    </p>
                </div>
                <div className="pz-tabs">
                    <button className={mode === 'pending' ? 'on' : ''} onClick={() => setMode('pending')}>De aprobat</button>
                    <button className={mode === 'missing' ? 'on' : ''} onClick={() => setMode('missing')}>Fără poză</button>
                    <label className="pz-check">
                        <input type="checkbox" checked={featuredOnly} onChange={(e) => setFeaturedOnly(e.target.checked)} />
                        doar recomandate
                    </label>
                </div>
            </header>

            {loading ? (
                <p className="pz-muted pz-pad">Se încarcă…</p>
            ) : mode === 'pending' ? (
                !current ? (
                    <div className="pz-empty">
                        <p>Nu e nimic de aprobat.</p>
                        <button className="pz-btn" onClick={() => setMode('missing')}>Caută propuneri pentru traseele fără poză</button>
                    </div>
                ) : (
                    <div className="pz-review">
                        {/* left: the trail */}
                        <section className="pz-trail">
                            <p className="pz-muted">{index + 1} din {items.length} încărcate</p>
                            <h2>{current.trail.name}</h2>
                            <p className="pz-muted">
                                {[current.trail.regions?.[0], current.trail.distance_km && `${current.trail.distance_km} km`, current.trail.featured && 'recomandat']
                                    .filter(Boolean).join('  ·  ')}
                            </p>
                            {trailMap && <img className="pz-map" src={trailMap} alt="" />}
                            {current.trail.image_url && (
                                <>
                                    <p className="pz-label">Poza de acum</p>
                                    <img className="pz-now" src={current.trail.image_url} alt="" />
                                </>
                            )}
                            <div className="pz-keys">
                                <span><kbd>1</kbd>–<kbd>6</kbd> alege</span>
                                <span><kbd>Enter</kbd> aprobă</span>
                                <span><kbd>X</kbd> niciuna</span>
                                <span><kbd>S</kbd> sari</span>
                            </div>
                        </section>

                        {/* right: proposals */}
                        <section className="pz-cands">
                            {chosen && (
                                <figure className="pz-big">
                                    <img src={commonsThumb(chosen, 1280)} alt={chosen.title || ''} />
                                    <figcaption>
                                        <strong>{chosen.title}</strong>
                                        <span>
                                            {chosen.author} · {chosen.license}
                                            {chosen.distance_m != null && ` · la ${fmtDist(chosen.distance_m)} de traseu`}
                                            {chosen.page_url && <> · <a href={chosen.page_url} target="_blank" rel="noreferrer">sursa</a></>}
                                        </span>
                                    </figcaption>
                                </figure>
                            )}

                            <div className="pz-grid">
                                {current.candidates.map((c, i) => (
                                    <button
                                        key={c.id}
                                        className={`pz-cell${i === picked ? ' on' : ''}`}
                                        onClick={() => setPicked(i)}
                                        onDoubleClick={approve}
                                        title="Dublu-click ca să aprobi"
                                    >
                                        <img src={commonsThumb(c, 500)} alt="" loading="lazy" />
                                        <span className="pz-num">{i + 1}</span>
                                        <span className="pz-dist">{fmtDist(c.distance_m)}</span>
                                    </button>
                                ))}
                            </div>

                            <div className="pz-actions">
                                <button className="pz-btn pz-primary" onClick={approve} disabled={!!busy}>
                                    {busy === 'approve' ? 'Se pune…' : `Folosește poza ${picked + 1}`}
                                </button>
                                <button className="pz-btn" onClick={rejectAll} disabled={!!busy}>Niciuna nu e bună</button>
                                <button className="pz-btn" onClick={skip} disabled={!!busy}>Sari</button>
                                <span className="pz-spacer" />
                                <button className="pz-link" onClick={() => searchFurther(current.trail.id)} disabled={!!busy}>
                                    {busy === 'search' ? 'Caut…' : 'Caută mai departe (8 km)'}
                                </button>
                                <button className="pz-link" onClick={() => fileRef.current?.click()} disabled={!!busy}>
                                    {busy === 'upload' ? 'Se încarcă…' : 'Pune poza mea'}
                                </button>
                            </div>
                        </section>
                    </div>
                )
            ) : (
                /* ---------- trails without a photo ---------- */
                <section className="pz-pad">
                    <div className="pz-bar">
                        <button className="pz-btn pz-primary" onClick={suggestBulk} disabled={!!busy}>
                            {busy.startsWith('bulk') ? `Caut… ${busy.split(':')[1] || ''}` : `Caută propuneri pentru următoarele ${BULK}`}
                        </button>
                        <span className="pz-muted">Caută pe Wikimedia Commons, doar poze cu licență liberă. Nimic nu apare în aplicație până nu aprobi.</span>
                    </div>

                    {items.length === 0 ? (
                        <p className="pz-muted">Toate traseele au poză sau propuneri care așteaptă.</p>
                    ) : (
                        <table className="pz-table">
                            <tbody>
                                {items.map((t) => (
                                    <tr key={t.id}>
                                        <td>
                                            <strong>{t.name}</strong>
                                            {t.featured && <span className="pz-tag">recomandat</span>}
                                            <div className="pz-muted">{[t.regions?.[0], t.distance_km && `${t.distance_km} km`].filter(Boolean).join('  ·  ')}</div>
                                        </td>
                                        <td className="pz-muted">
                                            {t.lastFound != null
                                                ? (t.lastFound ? `${t.lastFound} propuneri` : 'nimic găsit')
                                                : t.photo_searched_at ? 'căutat, nimic' : 'necăutat'}
                                        </td>
                                        <td className="pz-right">
                                            <button className="pz-link" onClick={() => suggestOne(t)} disabled={!!busy}>
                                                {busy === t.id ? 'Caut…' : 'Caută'}
                                            </button>
                                            <button
                                                className="pz-link"
                                                onClick={() => { fileRef.current.dataset.trail = t.id; fileRef.current.click(); }}
                                                disabled={!!busy}
                                            >
                                                Poza mea
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </section>
            )}

            <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                    const file = e.target.files?.[0];
                    const trailId = mode === 'pending' ? current?.trail.id : e.target.dataset.trail;
                    e.target.value = '';
                    uploadOwn(file, trailId);
                }}
            />

            {log.length > 0 && (
                <aside className="pz-log">
                    {log.map((l, i) => <div key={i}>{l}</div>)}
                </aside>
            )}
        </main>
    );
}