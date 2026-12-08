'use client';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { adminFetch } from '../../lib/adminFetch';
import { autoSortSegments } from '../../utils/geometry';
import { SortableSegment } from '../../components/SortableSegment';
import { MapboxMap } from '../../components/MapboxMap';
import './trasee.css';
import './trasee-edit.css';

import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';

const LIST_COLS = `id, name, search_name, distance_km, segment_count, regions, search_regions,
    elevation_gain_m, max_elevation_m, featured, image_url, description_source,
    marking, marking_color, marking_shape, near_town, from_name, to_name, osm_id`;

const ROLES = { alternative: 'Variantă', excursion: 'Excursie', approach: 'Acces', branch: 'Ramificație' };
const COLORS = { red: ['Roșu', '#C8232C'], blue: ['Albastru', '#1D58B8'], yellow: ['Galben', '#E9B800'] };
const SHAPES = { stripe: 'Bandă', cross: 'Cruce', triangle: 'Triunghi', dot: 'Punct' };
const NETWORKS = { lwn: 'Local', rwn: 'Regional', nwn: 'Național', iwn: 'Internațional' };
const PROBLEMS = {
    all: 'Toate',
    no_photo: 'Fără poză',
    no_desc: 'Fără descriere',
    no_marking: 'Fără marcaj',
    no_region: 'Fără zonă',
    no_town: 'Fără oraș',
    no_ends: 'Fără capete (de la / până la)',
};
const EDITABLE = ['name', 'featured', 'regions', 'places', 'near_town', 'from_name', 'to_name', 'ref', 'network', 'marking', 'marking_color', 'marking_shape', 'description'];

const norm = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const issues = (t) => ({
    no_photo: !t.image_url,
    no_desc: !t.description_source,
    no_marking: !t.marking_color || !t.marking_shape,
    no_region: !t.regions?.length,
    no_town: !t.near_town,
    no_ends: !t.from_name || !t.to_name,
});
const toDraft = (t) => Object.fromEntries(EDITABLE.map((k) => [k, Array.isArray(t?.[k]) ? t[k].join(', ') : t?.[k] ?? (k === 'featured' ? false : '')]));

// the painted sign, as it looks on the trees
function Mark({ color, shape, size = 22 }) {
    const fill = COLORS[color]?.[1];
    if (!fill || !SHAPES[shape]) return <span className="te-mark-empty" style={{ width: size, height: size }} />;
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
            <rect x="0.5" y="0.5" width="23" height="23" rx="2" fill="#fbfaf6" stroke="#d9d5ca" />
            {shape === 'stripe' && <rect x="2" y="8" width="20" height="8" fill={fill} />}
            {shape === 'cross' && <path d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z" fill={fill} />}
            {shape === 'triangle' && <path d="M12 4l8 15H4z" fill={fill} />}
            {shape === 'dot' && <circle cx="12" cy="12" r="6" fill={fill} />}
        </svg>
    );
}

export default function TraseePage() {
    // ---------- list ----------
    const [trails, setTrails] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedRegion, setSelectedRegion] = useState('all');
    const [distanceFilter, setDistanceFilter] = useState('all');
    const [problem, setProblem] = useState('all');
    const [sortBy, setSortBy] = useState('name');
    const [featuredOnly, setFeaturedOnly] = useState(false);

    // ---------- selected trail ----------
    const [activeTrail, setActiveTrail] = useState(null);
    const [full, setFull] = useState(null);           // the full row (description, places...)
    const [draft, setDraft] = useState(toDraft(null));
    const [tab, setTab] = useState('details');        // details | segments | photo
    const [segments, setSegments] = useState([]);
    const [variants, setVariants] = useState([]);
    const [segmentsDirty, setSegmentsDirty] = useState(false);
    const [hoveredSegmentId, setHoveredSegmentId] = useState(null);
    const [focus, setFocus] = useState(null);

    const [isSaving, setIsSaving] = useState(false);
    const [busy, setBusy] = useState('');
    const [toast, setToast] = useState(null);
    const isSavingRef = useRef(false);
    const listRef = useRef(null);

    const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

    const say = (msg, tone = 'ok') => {
        setToast({ msg, tone, key: Date.now() });
        setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 3500);
    };

    // ---------- load ----------
    useEffect(() => {
        (async () => {
            const all = [];
            for (let from = 0; ; from += 1000) {
                const { data, error } = await supabase.from('trails').select(LIST_COLS).order('id').range(from, from + 999);
                if (error) { console.error('Eroare la încărcare trasee:', error); break; }
                all.push(...data);
                if (data.length < 1000) break;
            }
            setTrails(all);
            setIsLoading(false);

            // open the trail from the address (?id=...)
            const id = new URLSearchParams(window.location.search).get('id');
            const t = id && all.find((x) => String(x.id) === id);
            if (t) loadTrail(t);
        })();
    }, []); // eslint-disable-line

    const draftDirty = useMemo(() => full && EDITABLE.some((k) => String(draft[k] ?? '') !== String(toDraft(full)[k] ?? '')), [draft, full]);

    const loadTrail = async (trail) => {
        if (isSavingRef.current) return;
        if ((draftDirty || segmentsDirty) && !confirm('Ai modificări nesalvate. Le pierzi?')) return;

        setActiveTrail(trail.id);
        setFull(null);
        setSegments([]);
        setVariants([]);
        setSegmentsDirty(false);
        window.history.replaceState(null, '', `?id=${encodeURIComponent(trail.id)}`);

        const { data, error } = await supabase.from('trails').select('*').eq('id', trail.id).single();
        if (error) return say(error.message, 'err');

        setFull(data);
        setDraft(toDraft(data));
        setSegments((data.segments || []).map((raw, index) => ({
            id: `${trail.id}-seg-${index}`,
            coordinates: raw.map((c) => ({ lat: c[0], lng: c[1] })),
            directionReversed: false,
        })));
        setVariants((data.variants || []).map((v) => ({
            ...v,
            segments: (v.segments || []).map((seg) => seg.map((c) => ({ lat: c[0], lng: c[1] }))),
        })));
    };

    // ---------- details ----------
    const setField = (k, v) => setDraft((d) => ({ ...d, [k]: v }));

    const saveDetails = useCallback(async () => {
        if (!full || !draftDirty || busy) return;
        const patch = {};
        const orig = toDraft(full);
        for (const k of EDITABLE) if (String(draft[k] ?? '') !== String(orig[k] ?? '')) patch[k] = draft[k];
        setBusy('save');
        try {
            const { trail } = await adminFetch(`/api/trails/${full.id}`, { method: 'PATCH', body: JSON.stringify({ patch }) });
            setFull(trail);
            setDraft(toDraft(trail));
            setTrails((list) => list.map((t) => (t.id === trail.id ? { ...t, ...pickList(trail) } : t)));
            say('Salvat');
            if ('marking_color' in patch || 'marking_shape' in patch || 'name' in patch) {
                say('Salvat. Marcajul/numele de pe hartă se schimbă după ce refaci tileset-ul.', 'info');
            }
        } catch (e) { say(e.message, 'err'); }
        setBusy('');
    }, [full, draft, draftDirty, busy]);

    const pickList = (t) => Object.fromEntries(LIST_COLS.split(',').map((c) => c.trim()).map((c) => [c, t[c]]));

    const generateDescription = async () => {
        if (!full) return;
        if (draft.description && !confirm('Înlocuiești descrierea din formular cu una nouă? (nu se salvează până nu apeși Salvează)')) return;
        setBusy('gemini');
        try {
            const r = await adminFetch(`/api/trails/${full.id}`, { method: 'POST' });
            setField('description', r.description);
            say(`Text nou de la ${r.model}. Citește-l, apoi Salvează.`, 'info');
        } catch (e) { say(e.message, 'err'); }
        setBusy('');
    };

    const removePhoto = async () => {
        if (!full?.image_url || !confirm('Scoți poza traseului?')) return;
        setBusy('photo');
        try {
            const { trail } = await adminFetch(`/api/trails/${full.id}`, { method: 'PATCH', body: JSON.stringify({ clearImage: true }) });
            setFull(trail);
            setTrails((list) => list.map((t) => (t.id === trail.id ? { ...t, image_url: null } : t)));
            say('Poza a fost scoasă');
        } catch (e) { say(e.message, 'err'); }
        setBusy('');
    };

    const suggestPhotos = async () => {
        if (!full) return;
        setBusy('suggest');
        try {
            const r = await adminFetch('/api/photos/suggest', { method: 'POST', body: JSON.stringify({ trailId: full.id }) });
            say(r.added ? `${r.added} propuneri noi. Le aprobi în /poze.` : 'Nu am găsit poze noi lângă traseu.', r.added ? 'ok' : 'info');
        } catch (e) { say(e.message, 'err'); }
        setBusy('');
    };

    const deleteTrail = async () => {
        if (!full) return;
        const typed = prompt(`Ca să ștergi definitiv traseul, scrie-i numele exact:\n\n${full.name}`);
        if (typed == null) return;
        setBusy('delete');
        try {
            await adminFetch(`/api/trails/${full.id}`, { method: 'DELETE', body: JSON.stringify({ confirmName: typed }) });
            setTrails((list) => list.filter((t) => t.id !== full.id));
            setActiveTrail(null);
            setFull(null);
            window.history.replaceState(null, '', window.location.pathname);
            say('Traseul a fost șters');
        } catch (e) { say(e.message, 'err'); }
        setBusy('');
    };

    // ---------- segments (same saving as before) ----------
    const saveSegmentsToDatabase = async (segmentsToSave, recompute = false, variantsToSave = variants) => {
        if (!activeTrail) return false;
        const dbSegments = segmentsToSave.map((s) => s.coordinates.map((c) => [c.lat, c.lng]));
        const dbVariants = variantsToSave.map((v) => ({
            id: v.id, role: v.role, name: v.name, length_km: v.length_km ?? null,
            segments: v.segments.map((seg) => seg.map((c) => [c.lat, c.lng])),
        }));

        let result;
        try {
            result = await adminFetch('/api/trails/segments', {
                method: 'POST',
                body: JSON.stringify({ id: activeTrail, segments: dbSegments, variants: dbVariants, recompute }),
            });
        } catch (e) {
            say('Eroare la salvare: ' + e.message, 'err');
            return false;
        }
        if (recompute && result.elevation && !result.elevation.ok) say('Salvat, dar elevația a eșuat: ' + (result.elevation.error || 'necunoscut'), 'err');
        setTrails((list) => list.map((t) => (t.id === activeTrail ? { ...t, segment_count: dbSegments.length } : t)));
        return true;
    };

    const saveSegmentsOrder = async () => {
        if (isSavingRef.current || !activeTrail || !segments.length) return;
        isSavingRef.current = true;
        setIsSaving(true);
        try {
            if (await saveSegmentsToDatabase(segments, true)) {
                say('Segmentele au fost salvate, iar altitudinea recalculată');
                setSegments((list) => list.map((s) => ({ ...s, directionReversed: false })));
                setSegmentsDirty(false);
            }
        } catch (e) { say('Eroare la salvare: ' + e.message, 'err'); }
        finally { isSavingRef.current = false; setIsSaving(false); }
    };

    const changeSegments = (fn) => { setSegments(fn); setSegmentsDirty(true); };
    const changeVariants = (fn) => { setVariants(fn); setSegmentsDirty(true); };

    const handleMathSort = () => { if (!isSavingRef.current && segments.length) changeSegments(() => [...autoSortSegments(segments)]); };

    const handleDragEnd = ({ active, over }) => {
        if (isSavingRef.current || !active || !over || active.id === over.id) return;
        changeSegments((items) => {
            const a = items.findIndex((i) => i.id === active.id);
            const b = items.findIndex((i) => i.id === over.id);
            return a === -1 || b === -1 ? items : arrayMove(items, a, b);
        });
    };

    const reverseSegment = (segmentId) => changeSegments((list) => list.map((s) => (s.id !== segmentId ? s : {
        ...s, coordinates: [...s.coordinates].reverse(), directionReversed: !s.directionReversed,
    })));

    const moveToVariant = (segId, role = 'alternative') => {
        const seg = segments.find((s) => s.id === segId);
        if (!seg) return;
        changeSegments((list) => list.filter((s) => s.id !== segId));
        changeVariants((list) => [...list, { id: `v${Date.now()}`, role, name: `Varianta ${list.length + 1}`, segments: [seg.coordinates] }]);
    };
    const deleteSegment = (segId) => { changeSegments((list) => list.filter((s) => s.id !== segId)); setHoveredSegmentId(null); };
    const deleteVariant = (varId) => changeVariants((list) => list.filter((v) => v.id !== varId));
    const moveToMain = (varId) => {
        const v = variants.find((x) => x.id === varId);
        if (!v) return;
        changeVariants((list) => list.filter((x) => x.id !== varId));
        changeSegments((list) => [...list, ...v.segments.map((coords, i) => ({ id: `${activeTrail}-seg-back-${varId}-${i}`, coordinates: coords, directionReversed: false }))]);
    };
    const updateVariant = (varId, patch) => changeVariants((list) => list.map((v) => (v.id === varId ? { ...v, ...patch } : v)));

    // ---------- filters ----------
    const availableRegions = useMemo(
        () => [...new Set(trails.flatMap((t) => t.regions || []))].sort((a, b) => a.localeCompare(b, 'ro')),
        [trails]
    );

    const problemCounts = useMemo(() => {
        const c = Object.fromEntries(Object.keys(PROBLEMS).map((k) => [k, 0]));
        for (const t of trails) {
            const i = issues(t);
            for (const k of Object.keys(i)) if (i[k]) c[k]++;
        }
        c.all = trails.length;
        return c;
    }, [trails]);

    const filteredTrails = useMemo(() => {
        const q = norm(searchQuery);
        let r = trails.filter((t) => {
            if (q && !norm([t.name, t.id, t.search_name, t.search_regions, t.near_town, t.from_name, t.to_name, ...(t.regions || [])].join(' ')).includes(q)) return false;
            if (selectedRegion !== 'all' && !(t.regions || []).includes(selectedRegion)) return false;
            if (featuredOnly && !t.featured) return false;
            if (problem !== 'all' && !issues(t)[problem]) return false;
            const d = Number(t.distance_km) || 0;
            switch (distanceFilter) {
                case 'under10': return d < 10;
                case '10to30': return d >= 10 && d < 30;
                case '30to50': return d >= 30 && d < 50;
                case 'over50': return d >= 50;
                default: return true;
            }
        });
        const num = (v) => Number(v) || 0;
        r.sort((a, b) => {
            switch (sortBy) {
                case 'distance_asc': return num(a.distance_km) - num(b.distance_km);
                case 'distance_desc': return num(b.distance_km) - num(a.distance_km);
                case 'segments': return num(b.segment_count) - num(a.segment_count);
                case 'elevation': return num(b.elevation_gain_m) - num(a.elevation_gain_m);
                case 'height': return num(b.max_elevation_m) - num(a.max_elevation_m);
                case 'problems': return Object.values(issues(b)).filter(Boolean).length - Object.values(issues(a)).filter(Boolean).length;
                default: return (a.name || '').localeCompare(b.name || '', 'ro');
            }
        });
        return r;
    }, [trails, searchQuery, selectedRegion, distanceFilter, sortBy, featuredOnly, problem]);

    const resetFilters = () => {
        setSearchQuery(''); setSelectedRegion('all'); setDistanceFilter('all');
        setSortBy('name'); setFeaturedOnly(false); setProblem('all');
    };

    // ---------- keyboard: ↑/↓ or J/K move through the list, Ctrl+S saves ----------
    useEffect(() => {
        const onKey = (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                if (tab === 'segments') saveSegmentsOrder(); else saveDetails();
                return;
            }
            if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
            const down = e.key === 'ArrowDown' || e.key === 'j';
            const up = e.key === 'ArrowUp' || e.key === 'k';
            if (!down && !up) return;
            e.preventDefault();
            const i = filteredTrails.findIndex((t) => t.id === activeTrail);
            const next = filteredTrails[Math.min(filteredTrails.length - 1, Math.max(0, i + (down ? 1 : -1)))];
            if (next && next.id !== activeTrail) {
                loadTrail(next);
                listRef.current?.querySelector(`[data-id="${CSS.escape(String(next.id))}"]`)?.scrollIntoView({ block: 'nearest' });
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    // warn before closing the tab with unsaved changes
    useEffect(() => {
        const onLeave = (e) => { if (draftDirty || segmentsDirty) { e.preventDefault(); e.returnValue = ''; } };
        window.addEventListener('beforeunload', onLeave);
        return () => window.removeEventListener('beforeunload', onLeave);
    }, [draftDirty, segmentsDirty]);

    // ---------- render ----------
    const listItem = trails.find((t) => t.id === activeTrail);
    const descWords = (draft.description || '').trim().split(/\s+/).filter(Boolean).length;

    return (
        <main className="main-content">
            {/* ================= list ================= */}
            <aside className="panel-hikes te-list">
                <div className="te-list-head">
                    <h2>Trasee</h2>
                    <span className="te-count">{filteredTrails.length} / {trails.length}</span>
                </div>

                <input
                    type="search"
                    className="te-input"
                    placeholder="Caută nume, zonă, oraș, id…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                />

                <div className="te-chips">
                    {Object.entries(PROBLEMS).map(([k, label]) => (
                        <button key={k} className={`te-chip${problem === k ? ' on' : ''}`} onClick={() => setProblem(k)}>
                            {label} <span>{problemCounts[k]}</span>
                        </button>
                    ))}
                </div>

                <div className="te-filters">
                    <select className="te-input" value={selectedRegion} onChange={(e) => setSelectedRegion(e.target.value)}>
                        <option value="all">Toate zonele</option>
                        {availableRegions.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                    <select className="te-input" value={distanceFilter} onChange={(e) => setDistanceFilter(e.target.value)}>
                        <option value="all">Orice distanță</option>
                        <option value="under10">Sub 10 km</option>
                        <option value="10to30">10 – 30 km</option>
                        <option value="30to50">30 – 50 km</option>
                        <option value="over50">Peste 50 km</option>
                    </select>
                    <select className="te-input" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
                        <option value="name">Nume A – Z</option>
                        <option value="problems">Cele mai multe lipsuri</option>
                        <option value="distance_asc">Distanță ↑</option>
                        <option value="distance_desc">Distanță ↓</option>
                        <option value="elevation">Cea mai multă urcare</option>
                        <option value="height">Cel mai sus</option>
                        <option value="segments">Cele mai multe segmente</option>
                    </select>
                    <label className="te-check">
                        <input type="checkbox" checked={featuredOnly} onChange={(e) => setFeaturedOnly(e.target.checked)} />
                        Doar recomandate
                    </label>
                    <button className="te-link" onClick={resetFilters}>Resetează filtrele</button>
                </div>

                <div className="te-rows" ref={listRef}>
                    {isLoading ? (
                        <p className="te-muted">Se încarcă traseele…</p>
                    ) : filteredTrails.length === 0 ? (
                        <p className="te-muted">Nimic. <button className="te-link" onClick={resetFilters}>Resetează</button></p>
                    ) : (
                        filteredTrails.map((t) => {
                            const i = issues(t);
                            const missing = Object.keys(i).filter((k) => i[k]);
                            return (
                                <button
                                    key={t.id}
                                    data-id={t.id}
                                    className={`te-row${activeTrail === t.id ? ' on' : ''}`}
                                    onClick={() => loadTrail(t)}
                                >
                                    <div className="te-row-top">
                                        <Mark color={t.marking_color} shape={t.marking_shape} size={16} />
                                        <strong>{t.name || 'Traseu fără nume'}</strong>
                                        {t.featured && <span className="te-star" title="Recomandat">★</span>}
                                    </div>
                                    <div className="te-row-meta">
                                        {[t.regions?.[0], t.distance_km && `${t.distance_km} km`, t.elevation_gain_m != null && `↑${t.elevation_gain_m} m`, `${t.segment_count || 0} seg.`].filter(Boolean).join('  ·  ')}
                                    </div>
                                    {missing.length > 0 && (
                                        <div className="te-row-missing">
                                            {missing.map((k) => <span key={k}>{PROBLEMS[k].replace('Fără ', '').replace(' (de la / până la)', '')}</span>)}
                                        </div>
                                    )}
                                </button>
                            );
                        })
                    )}
                </div>
                <p className="te-hint">↑ ↓ sau J K pentru următorul traseu · Ctrl+S salvează</p>
            </aside>

            {/* ================= map ================= */}
            <section className="panel-map" style={{ padding: 0 }}>
                <MapboxMap segments={segments} variants={variants} hoveredSegmentId={hoveredSegmentId} selectedTrailId={activeTrail} focus={focus} />
            </section>

            {/* ================= editor ================= */}
            <aside className="panel-segments te-edit">
                {!activeTrail ? (
                    <div className="te-empty">
                        <p>Alege un traseu din stânga.</p>
                        <p className="te-muted">Filtrele de sus („Fără poză”, „Fără descriere”…) arată ce mai e de completat.</p>
                    </div>
                ) : !full ? (
                    <p className="te-muted">Se încarcă…</p>
                ) : (
                    <>
                        <div className="te-head">
                            <div>
                                <h2>{full.name}</h2>
                                <p className="te-muted">
                                    {full.id}
                                    {full.osm_id && <> · <a href={`https://www.openstreetmap.org/relation/${full.osm_id}`} target="_blank" rel="noreferrer">OSM</a></>}
                                    {' · '}<a href={`/poze`} target="_blank" rel="noreferrer">Poze</a>
                                </p>
                            </div>
                            <label className="te-switch" title="Apare primul în aplicație">
                                <input type="checkbox" checked={!!draft.featured} onChange={(e) => setField('featured', e.target.checked)} />
                                <span>Recomandat</span>
                            </label>
                        </div>

                        <dl className="te-stats">
                            <div><dt>Distanță</dt><dd>{full.distance_km ?? '–'} km</dd></div>
                            <div><dt>Urcare</dt><dd>{full.elevation_gain_m ?? '–'} m</dd></div>
                            <div><dt>Coborâre</dt><dd>{full.elevation_loss_m ?? '–'} m</dd></div>
                            <div><dt>Altitudine</dt><dd>{full.min_elevation_m ?? '–'}–{full.max_elevation_m ?? '–'} m</dd></div>
                        </dl>

                        <div className="te-tabs">
                            {[['details', 'Detalii', draftDirty], ['segments', `Segmente (${segments.length})`, segmentsDirty], ['photo', 'Poză', false]].map(([k, label, dirty]) => (
                                <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                                    {label}{dirty && <i className="te-dot" title="Nesalvat" />}
                                </button>
                            ))}
                        </div>

                        {/* ---------- details ---------- */}
                        {tab === 'details' && (
                            <div className="te-form">
                                <label className="te-field">
                                    <span>Nume</span>
                                    <input className="te-input" value={draft.name} onChange={(e) => setField('name', e.target.value)} />
                                </label>

                                <div className="te-two">
                                    <label className="te-field">
                                        <span>De la</span>
                                        <input className="te-input" value={draft.from_name} onChange={(e) => setField('from_name', e.target.value)} placeholder="Bușteni" />
                                    </label>
                                    <label className="te-field">
                                        <span>Până la</span>
                                        <input className="te-input" value={draft.to_name} onChange={(e) => setField('to_name', e.target.value)} placeholder="Vârful Omu" />
                                    </label>
                                </div>

                                <fieldset className="te-field te-marking">
                                    <span>Marcaj</span>
                                    <div className="te-mark-row">
                                        <Mark color={draft.marking_color} shape={draft.marking_shape} size={34} />
                                        <div className="te-seg">
                                            {Object.entries(COLORS).map(([k, [label, hex]]) => (
                                                <button key={k} type="button" className={draft.marking_color === k ? 'on' : ''} onClick={() => setField('marking_color', draft.marking_color === k ? '' : k)}>
                                                    <i style={{ background: hex }} />{label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <div className="te-seg">
                                        {Object.entries(SHAPES).map(([k, label]) => (
                                            <button key={k} type="button" className={draft.marking_shape === k ? 'on' : ''} onClick={() => setField('marking_shape', draft.marking_shape === k ? '' : k)}>
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                    <input className="te-input" value={draft.marking} onChange={(e) => setField('marking', e.target.value)} placeholder="Text afișat, ex: Bandă roșie" />
                                </fieldset>

                                <label className="te-field">
                                    <span>Zone <em>separate prin virgulă, prima e cea principală</em></span>
                                    <input className="te-input" value={draft.regions} onChange={(e) => setField('regions', e.target.value)} list="te-regions" />
                                    <datalist id="te-regions">{availableRegions.map((r) => <option key={r} value={r} />)}</datalist>
                                </label>

                                <div className="te-two">
                                    <label className="te-field">
                                        <span>Cel mai apropiat oraș</span>
                                        <input className="te-input" value={draft.near_town} onChange={(e) => setField('near_town', e.target.value)} />
                                    </label>
                                    <label className="te-field">
                                        <span>Rețea</span>
                                        <select className="te-input" value={draft.network || ''} onChange={(e) => setField('network', e.target.value)}>
                                            <option value="">—</option>
                                            {Object.entries(NETWORKS).map(([k, label]) => <option key={k} value={k}>{label} ({k})</option>)}
                                        </select>
                                    </label>
                                </div>

                                <label className="te-field">
                                    <span>Repere pe traseu <em>cabane, vârfuri, izvoare; separate prin virgulă</em></span>
                                    <textarea className="te-input" rows={2} value={draft.places} onChange={(e) => setField('places', e.target.value)} />
                                </label>

                                <label className="te-field">
                                    <span>Cod (ref)</span>
                                    <input className="te-input" value={draft.ref} onChange={(e) => setField('ref', e.target.value)} />
                                </label>

                                <div className="te-field">
                                    <div className="te-field-head">
                                        <span>Descriere <em>{descWords} cuvinte{full.description_source ? ` · ${full.description_source}` : ''}</em></span>
                                        <button type="button" className="te-link" onClick={generateDescription} disabled={!!busy}>
                                            {busy === 'gemini' ? 'Scrie…' : 'Generează cu Gemini'}
                                        </button>
                                    </div>
                                    <textarea className="te-input" rows={9} value={draft.description} onChange={(e) => setField('description', e.target.value)} />
                                </div>

                                <div className="te-save">
                                    <button className="btn-primary" onClick={saveDetails} disabled={!draftDirty || !!busy}>
                                        {busy === 'save' ? 'Se salvează…' : draftDirty ? 'Salvează' : 'Salvat'}
                                    </button>
                                    {draftDirty && <button className="te-link" onClick={() => setDraft(toDraft(full))}>Renunță la modificări</button>}
                                </div>

                                <div className="te-danger">
                                    <p>Ștergerea e definitivă. Un traseu salvat sau înregistrat de cineva nu poate fi șters.</p>
                                    <button className="te-btn-danger" onClick={deleteTrail} disabled={!!busy}>Șterge traseul</button>
                                </div>
                            </div>
                        )}

                        {/* ---------- segments ---------- */}
                        {tab === 'segments' && (
                            <div>
                                <div className="te-seg-actions">
                                    <button className="te-btn" onClick={handleMathSort} disabled={!segments.length || isSaving}>Aranjează automat</button>
                                    <button className="te-btn" onClick={() => setFocus({ coords: segments.flatMap((s) => s.coordinates), key: Date.now() })} disabled={!segments.length}>Arată tot</button>
                                    <button className="btn-primary" onClick={saveSegmentsOrder} disabled={!segments.length || isSaving || !segmentsDirty}>
                                        {isSaving ? 'Se salvează…' : segmentsDirty ? 'Salvează și recalculează' : 'Salvat'}
                                    </button>
                                </div>
                                <p className="te-muted">Inversarea, ștergerea și mutarea se aplică abia după Salvează.</p>

                                <h3 className="te-h3">Traseu principal</h3>
                                {segments.length === 0 ? (
                                    <p className="te-muted">Niciun segment.</p>
                                ) : (
                                    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                                        <SortableContext items={segments.map((s) => s.id)} strategy={verticalListSortingStrategy}>
                                            {segments.map((segment, index) => (
                                                <div key={segment.id} onMouseEnter={() => setHoveredSegmentId(segment.id)} onMouseLeave={() => setHoveredSegmentId(null)}>
                                                    <SortableSegment id={segment.id} segment={{ ...segment, index: index + 1 }} onReverse={() => reverseSegment(segment.id)} />
                                                    <div className="te-mini-actions">
                                                        <button onClick={() => setFocus({ coords: segment.coordinates, key: Date.now() })}>Zoom</button>
                                                        <button onClick={() => moveToVariant(segment.id)} disabled={isSaving}>În variante</button>
                                                        <button className="danger" onClick={() => deleteSegment(segment.id)} disabled={isSaving}>Șterge</button>
                                                    </div>
                                                </div>
                                            ))}
                                        </SortableContext>
                                    </DndContext>
                                )}

                                <h3 className="te-h3">Variante ({variants.length})</h3>
                                {variants.length === 0 ? (
                                    <p className="te-muted">Nicio variantă.</p>
                                ) : variants.map((v) => (
                                    <div key={v.id} className="te-variant">
                                        <input className="te-input" value={v.name} onChange={(e) => updateVariant(v.id, { name: e.target.value })} />
                                        <select className="te-input" value={v.role} onChange={(e) => updateVariant(v.id, { role: e.target.value })}>
                                            {Object.entries(ROLES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                                        </select>
                                        <span className="te-muted">
                                            {v.segments.length} {v.segments.length === 1 ? 'segment' : 'segmente'}{v.length_km != null ? ` · ${v.length_km} km` : ''}
                                        </span>
                                        <div className="te-mini-actions">
                                            <button onClick={() => setFocus({ coords: v.segments.flat(), key: Date.now() })}>Zoom</button>
                                            <button onClick={() => moveToMain(v.id)} disabled={isSaving}>Înapoi în traseu</button>
                                            <button className="danger" onClick={() => deleteVariant(v.id)} disabled={isSaving}>Șterge</button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}

                        {/* ---------- photo ---------- */}
                        {tab === 'photo' && (
                            <div className="te-photo">
                                {full.image_url ? (
                                    <>
                                        <img src={full.image_url} alt="" />
                                        <p className="te-muted">
                                            {[full.image_credit && `Foto: ${full.image_credit}`, full.image_license].filter(Boolean).join(' · ') || 'Fără autor completat'}
                                            {full.image_source && <> · <a href={full.image_source} target="_blank" rel="noreferrer">sursa</a></>}
                                        </p>
                                    </>
                                ) : (
                                    <div className="te-photo-empty">Traseul nu are poză. În aplicație apare harta lui.</div>
                                )}
                                <div className="te-seg-actions">
                                    <button className="te-btn" onClick={suggestPhotos} disabled={!!busy}>{busy === 'suggest' ? 'Caut…' : 'Caută propuneri'}</button>
                                    <a className="te-btn" href="/poze" target="_blank" rel="noreferrer">Deschide /poze</a>
                                    {full.image_url && <button className="te-btn danger" onClick={removePhoto} disabled={!!busy}>Scoate poza</button>}
                                </div>
                            </div>
                        )}
                    </>
                )}
            </aside>

            {toast && <div key={toast.key} className={`te-toast ${toast.tone}`}>{toast.msg}</div>}
        </main>
    );
}
