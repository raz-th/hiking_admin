'use client';

import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';

const norm = (s = '') => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const anchor = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const fmtKm = (km) => (km ? `${km.toLocaleString('ro-RO', { maximumFractionDigits: 1 })} km` : '');
const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${n % 100 >= 20 || n % 100 === 0 ? 'de ' : ''}${many}`);
const MAX_RESULTS = 60;
const MAX_NEAR = 30;
const NEAR_KM = 12;

// km from a point to a trail's bounding box (0 = the trail passes around the point)
function boxDistance([lon, lat], [x1, y1, x2, y2]) {
    const cx = Math.min(Math.max(lon, x1), x2);
    const cy = Math.min(Math.max(lat, y1), y2);
    const r = Math.PI / 180;
    const dx = (cx - lon) * Math.cos(lat * r) * 111.32;
    const dy = (cy - lat) * 110.57;
    return Math.hypot(dx, dy);
}

// places from /api/locuri, kept for the browser session
async function findPlaces(q, signal) {
    const key = `loc:${q}`;
    try { const hit = sessionStorage.getItem(key); if (hit) return JSON.parse(hit); } catch {}
    const res = await fetch(`/api/locuri?q=${encodeURIComponent(q)}`, { signal });
    if (!res.ok) return [];
    const list = await res.json();
    try { sessionStorage.setItem(key, JSON.stringify(list)); } catch {}
    return list;
}

function Row({ t, showRegion, dist }) {
    const where = dist == null ? null : dist < 1 ? 'pornește aproape' : `la ~${Math.round(dist)} km`;
    return (
        <li>
            <Link href={`/trasee/${t.slug}`}>{t.name}</Link>
            <span>{[where, showRegion && (t.region || t.near), fmtKm(t.km)].filter(Boolean).join(' · ')}</span>
        </li>
    );
}

// rendered once; while searching it is only hidden, so typing never re-renders thousands of rows
const FullList = memo(function FullList({ groups }) {
    return (
        <>
            <nav className="trail-jump" aria-label="Zone">
                {groups.map(([r, list]) => (
                    <a key={r} href={`#${anchor(r)}`}>{r} <span>{list.length}</span></a>
                ))}
            </nav>
            {groups.map(([r, list]) => (
                <section key={r} id={anchor(r)} className="trail-group">
                    <h2>{r}</h2>
                    <ul>{list.map((t) => <Row key={t.id} t={t} />)}</ul>
                </section>
            ))}
        </>
    );
});

const TextResults = memo(function TextResults({ results }) {
    const n = results.length;
    return (
        <section className="trail-group">
            <h2>{plural(n, 'traseu', 'trasee')} după nume</h2>
            <ul>{results.slice(0, MAX_RESULTS).map((t) => <Row key={t.id} t={t} showRegion />)}</ul>
            {n > MAX_RESULTS && <p className="trail-empty">Sunt primele {MAX_RESULTS}. Mai adaugă un cuvânt ca să restrângi.</p>}
        </section>
    );
});

function placeLine(p) {
    return [p.kind, p.area && `jud. ${p.area}`].filter(Boolean).join(', ');
}

function Nearby({ places, picked, onPick, near, hasText }) {
    const place = places[picked];
    return (
        <section className="trail-group trail-around">
            <h2>{hasText ? 'Pe lângă' : 'Trasee pe lângă'} {place.name}</h2>
            <p className="trail-near-place">
                {placeLine(place) || 'loc'}
                {places.length > 1 && <> · nu e locul ăsta?</>}
            </p>
            {places.length > 1 && (
                <div className="trail-near-alt">
                    {places.map((p, i) => (
                        <button key={`${p.name}${p.lon}`} type="button" aria-pressed={i === picked} onClick={() => onPick(i)}>
                            {p.name}{p.area && <small>{p.area}</small>}
                        </button>
                    ))}
                </div>
            )}
            {near.length ? (
                <ul>{near.map(({ t, d }) => <Row key={t.id} t={t} dist={d} showRegion />)}</ul>
            ) : (
                <p className="trail-empty">Nu avem trasee la mai puțin de {NEAR_KM} km de {place.name}.</p>
            )}
        </section>
    );
}

// trails: [{ id, slug, name, region, near, km, places?, box? }], filtered in the browser.
// Typing a village, peak or hut that is not in any trail name also looks the place up and lists trails around it.
export default function TrailSearch({ trails }) {
    const [q, setQ] = useState('');
    const query = useDeferredValue(q); // the input stays instant, the list catches up
    const input = useRef(null);
    const [places, setPlaces] = useState({ key: '', list: [] });
    const [picked, setPicked] = useState(0);

    useEffect(() => {
        const start = new URLSearchParams(window.location.search).get('q');
        if (start) setQ(start);
        const onKey = (e) => {
            if (e.key === '/' && document.activeElement !== input.current) { e.preventDefault(); input.current?.focus(); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    // ?q= in the address so a search can be shared (written after a short pause, not on every key)
    useEffect(() => {
        const id = setTimeout(() => {
            const url = new URL(window.location.href);
            if (query.trim()) url.searchParams.set('q', query.trim()); else url.searchParams.delete('q');
            window.history.replaceState(null, '', url);
        }, 400);
        return () => clearTimeout(id);
    }, [query]);

    const index = useMemo(
        () => trails.map((t) => ({ t, name: norm(t.name), hay: norm(`${t.name} ${t.region || ''} ${t.near || ''} ${t.places || ''}`) })),
        [trails]
    );

    const key = norm(query).split(/\s+/).filter((w) => w.length > 1).join(' ');

    const results = useMemo(() => {
        if (!key) return null;
        const words = key.split(' ');
        const inName = [];
        const other = [];
        for (const it of index) {
            if (!words.every((w) => it.hay.includes(w))) continue;
            (words.every((w) => it.name.includes(w)) ? inName : other).push(it.t);
        }
        return inName.concat(other);
    }, [index, key]);

    // place lookup, after a pause in typing
    useEffect(() => {
        if (key.length < 3) return;
        const ctrl = new AbortController();
        const id = setTimeout(() => {
            findPlaces(key, ctrl.signal)
                .then((list) => { setPlaces({ key, list }); setPicked(0); })
                .catch(() => {});
        }, 300);
        return () => { clearTimeout(id); ctrl.abort(); };
    }, [key]);

    const placeList = places.key === key ? places.list : [];
    const place = placeList[picked];

    const near = useMemo(() => {
        if (!place) return [];
        const shown = new Set((results || []).slice(0, MAX_RESULTS).map((t) => t.id));
        const out = [];
        for (const t of trails) {
            if (!t.box || shown.has(t.id)) continue;
            const d = boxDistance([place.lon, place.lat], t.box);
            if (d <= NEAR_KM) out.push({ t, d });
        }
        return out.sort((a, b) => a.d - b.d).slice(0, MAX_NEAR);
    }, [place, trails, results]);

    const groups = useMemo(() => {
        const m = new Map();
        for (const t of trails) {
            const k = t.region || 'Alte zone';
            if (!m.has(k)) m.set(k, []);
            m.get(k).push(t);
        }
        return [...m.entries()].sort(([a], [b]) =>
            a === 'Alte zone' ? 1 : b === 'Alte zone' ? -1 : a.localeCompare(b, 'ro'));
    }, [trails]);

    const hasText = !!results?.length;
    const waiting = key.length >= 3 && places.key !== key;
    // a place typed in full ("moieciu de sus") goes first when few names match it
    const placeFirst = place && (!hasText || results.length < 4);

    const nearby = place && (
        <Nearby places={placeList} picked={picked} onPick={setPicked} near={near} hasText={hasText && !placeFirst} />
    );

    return (
        <>
            <div className="trail-search">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
                    <path d="M16.5 16.5L21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
                <input
                    ref={input}
                    type="search"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Caută un traseu, un vârf, o cabană sau un sat"
                    aria-label="Caută trasee"
                    autoComplete="off"
                />
                {q ? (
                    <button type="button" onClick={() => { setQ(''); input.current?.focus(); }} aria-label="Șterge">×</button>
                ) : (
                    <kbd>/</kbd>
                )}
            </div>

            {results && (
                <>
                    {placeFirst && nearby}
                    {hasText && <TextResults results={results} />}
                    {!placeFirst && nearby}
                    {!hasText && !place && (
                        <section className="trail-group">
                            <h2>{waiting ? 'Caut locul…' : 'Niciun traseu'}</h2>
                            {!waiting && (
                                <p className="trail-empty">
                                    N-am găsit nici traseu, nici loc cu numele ăsta. Încearcă numele unui sat, vârf sau cabane din apropiere.
                                </p>
                            )}
                        </section>
                    )}
                </>
            )}

            <div hidden={!!results}>
                <FullList groups={groups} />
            </div>
        </>
    );
}
