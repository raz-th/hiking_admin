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
    marking, marking_color, marking_shape, near_town, from_name, to_name, osm_id, places,
    bbox_min_lon, bbox_min_lat, bbox_max_lon, bbox_max_lat`;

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
// km from a point to a trail's bounding box (0 = the trail passes around it)
function boxDistance(lon, lat, t) {
    if (t.bbox_min_lon == null) return Infinity;
    const cx = Math.min(Math.max(lon, t.bbox_min_lon), t.bbox_max_lon);
    const cy = Math.min(Math.max(lat, t.bbox_min_lat), t.bbox_max_lat);
    return Math.hypot((cx - lon) * Math.cos((lat * Math.PI) / 180) * 111.32, (cy - lat) * 110.57);
}
const thumb = (c, w = 500) => (c.thumb_url || c.url || '').replace(/\/\d+px-/, `/${w}px-`);
const fmtDist = (m) => (m == null ? null : m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
const photoLine = (c) => [c.author && `Foto: ${c.author}`, c.license, fmtDist(c.distance_m)].filter(Boolean).join(' · ');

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
const placeText = (p) => [p.kind, p.area && `jud. ${p.area}`].filter(Boolean).join(', ');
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
    // place search: villages, peaks, huts... looked up when the text is not (only) a trail name
    const [places, setPlaces] = useState({ key: '', list: [] });
    const [picked, setPicked] = useState(0);
    const [nearMode, setNearMode] = useState('auto'); // auto: on when no name matches
    const [radius, setRadius] = useState(10);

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

    // ---------- photo tab: everything for this one trail ----------
    const [photos, setPhotos] = useState({ id: null, pending: [], history: [], loading: false });
    const [preview, setPreview] = useState(null);   // candidate shown big
    const [photoRadius, setPhotoRadius] = useState(3000);
    const [credit, setCredit] = useState('');
    const [people, setPeople] = useState([]);       // user suggestions for the author field
    const [peopleOpen, setPeopleOpen] = useState(false);
    const [peopleIndex, setPeopleIndex] = useState(0);

    useEffect(() => {
        const q = credit.trim().replace(/^@/, '');
        if (q.length < 2) { setPeople([]); return; }
        let live = true;
        const id = setTimeout(async () => {
            try {
                const list = await adminFetch(`/api/users/search?q=${encodeURIComponent(q)}`);
                if (live) { setPeople(Array.isArray(list) ? list : []); setPeopleIndex(0); }
            } catch { if (live) setPeople([]); }
        }, 200);
        return () => { live = false; clearTimeout(id); };
    }, [credit]);

    const pickPerson = (u) => {
        setCredit(u.username && u.name && u.name !== u.username ? `${u.name} (@${u.username})` : u.username ? `@${u.username}` : u.name || '');
        setPeopleOpen(false);
    };
    const fileRef = useRef(null);

    const loadPhotos = useCallback(async (id) => {
        setPhotos((p) => ({ ...p, id, loading: true }));
        try {
            const r = await adminFetch(`/api/photos/trail?id=${encodeURIComponent(id)}`);
            setPhotos({ id, pending: r.pending, history: r.history, loading: false });
            setPreview((cur) => (cur && r.pending.some((c) => c.id === cur.id) ? cur : r.pending[0] || null));
        } catch (e) {
            setPhotos({ id, pending: [], history: [], loading: false });
            say(e.message, 'err');
        }
    }, []);

    useEffect(() => {
        if (tab === 'photo' && full?.id && photos.id !== full.id) { setPreview(null); loadPhotos(full.id); }
    }, [tab, full?.id, photos.id, loadPhotos]);

    const applyPhoto = (url, meta) => {
        setFull((f) => ({ ...f, image_url: url, ...meta }));
        setTrails((list) => list.map((t) => (t.id === full.id ? { ...t, image_url: url } : t)));
    };

    const suggestPhotos = async () => {
        if (!full) return;
        setBusy('suggest');
        try {
            const r = await adminFetch('/api/photos/suggest', { method: 'POST', body: JSON.stringify({ trailId: full.id, radius: photoRadius }) });
            say(r.added ? `${r.added} propuneri noi` : `Nimic nou pe o rază de ${photoRadius / 1000} km. Încearcă o rază mai mare.`, r.added ? 'ok' : 'info');
            await loadPhotos(full.id);
        } catch (e) { say(e.message, 'err'); }
        setBusy('');
    };

    const approvePhoto = async (c) => {
        setBusy(`ok-${c.id}`);
        try {
            const r = await adminFetch('/api/photos/approve', { method: 'POST', body: JSON.stringify({ candidateId: c.id }) });
            applyPhoto(r.url, { image_credit: c.author || null, image_license: c.license || null, image_source: c.page_url || null });
            say('Poza e pe traseu');
            setPreview(null);
            await loadPhotos(full.id);
        } catch (e) { say(e.message, 'err'); }
        setBusy('');
    };

    const rejectPhoto = async (c) => {
        try {
            await adminFetch('/api/photos/reject', { method: 'POST', body: JSON.stringify({ candidateId: c.id }) });
            setPhotos((p) => {
                const pending = p.pending.filter((x) => x.id !== c.id);
                const i = p.pending.findIndex((x) => x.id === c.id);
                setPreview(pending[Math.min(i, pending.length - 1)] || null);
                return { ...p, pending, history: [{ ...c, status: 'rejected' }, ...p.history] };
            });
        } catch (e) { say(e.message, 'err'); }
    };

    const rejectAll = async () => {
        if (!photos.pending.length) return;
        try {
            await adminFetch('/api/photos/reject', { method: 'POST', body: JSON.stringify({ trailId: full.id }) });
            setPreview(null);
            await loadPhotos(full.id);
            say('Toate propunerile au fost respinse');
        } catch (e) { say(e.message, 'err'); }
    };

    const uploadPhoto = async (file) => {
        if (!file || !full) return;
        setBusy('upload');
        try {
            const image = await resizeToJpeg(file);
            const r = await adminFetch('/api/photos/upload', { method: 'POST', body: JSON.stringify({ trailId: full.id, image, credit: credit.trim() || null }) });
            applyPhoto(r.url, { image_credit: credit.trim() || null, image_license: null, image_source: null });
            say('Poza ta e pe traseu');
            await loadPhotos(full.id);
        } catch (e) { say(e.message, 'err'); }
        if (fileRef.current) fileRef.current.value = '';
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

    const qKey = norm(searchQuery);
    const words = useMemo(() => qKey.split(/\s+/).filter(Boolean), [qKey]);

    useEffect(() => {
        if (qKey.length < 3 || /^\d+$/.test(qKey)) return;
        let live = true;
        const id = setTimeout(async () => {
            const cacheKey = `loc:${qKey}`;
            let list = null;
            try { list = JSON.parse(sessionStorage.getItem(cacheKey)); } catch {}
            if (!list) {
                try {
                    list = await adminFetch(`/api/locuri?q=${encodeURIComponent(qKey)}`);
                    sessionStorage.setItem(cacheKey, JSON.stringify(list));
                } catch { list = []; }
            }
            if (live) { setPlaces({ key: qKey, list }); setPicked(0); setNearMode('auto'); }
        }, 350);
        return () => { live = false; clearTimeout(id); };
    }, [qKey]);

    const placeList = places.key === qKey ? places.list : [];
    const place = placeList[picked] || null;

    const passesOther = useCallback((t) => {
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
    }, [selectedRegion, featuredOnly, problem, distanceFilter]);

    // every word must appear somewhere: name, id, zone, town, ends or places on the way
    const textMatches = useMemo(() => {
        if (!words.length) return null;
        return trails.filter((t) => {
            const hay = norm([t.name, t.id, t.search_name, t.search_regions, t.near_town, t.from_name, t.to_name, ...(t.regions || []), ...(t.places || []).map((p) => (typeof p === 'string' ? p : p?.name))].join(' '));
            return words.every((w) => hay.includes(w));
        });
    }, [trails, words]);

    const nearActive = !!place && (nearMode === 'on' || (nearMode === 'auto' && !textMatches?.length));

    const nearDist = useMemo(() => {
        if (!nearActive) return null;
        const m = new Map();
        for (const t of trails) {
            const d = boxDistance(place.lon, place.lat, t);
            if (d <= radius) m.set(t.id, d);
        }
        return m;
    }, [nearActive, place, trails, radius]);

    const filteredTrails = useMemo(() => {
        const base = nearDist ? trails.filter((t) => nearDist.has(t.id)) : textMatches ?? trails;
        const r = base.filter(passesOther);
        const num = (v) => Number(v) || 0;
        r.sort((a, b) => {
            switch (sortBy) {
                case 'distance_asc': return num(a.distance_km) - num(b.distance_km);
                case 'distance_desc': return num(b.distance_km) - num(a.distance_km);
                case 'segments': return num(b.segment_count) - num(a.segment_count);
                case 'elevation': return num(b.elevation_gain_m) - num(a.elevation_gain_m);
                case 'height': return num(b.max_elevation_m) - num(a.max_elevation_m);
                case 'problems': return Object.values(issues(b)).filter(Boolean).length - Object.values(issues(a)).filter(Boolean).length;
                default:
                    if (nearDist) return nearDist.get(a.id) - nearDist.get(b.id); // closest first
                    return (a.name || '').localeCompare(b.name || '', 'ro');
            }
        });
        return r;
    }, [trails, textMatches, nearDist, passesOther, sortBy]);

    const resetFilters = () => {
        setSearchQuery(''); setSelectedRegion('all'); setDistanceFilter('all');
        setSortBy('name'); setFeaturedOnly(false); setProblem('all'); setNearMode('auto');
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
                    placeholder="Caută traseu, zonă, id sau un loc (sat, vârf, cabană)…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                />

                {place && (
                    <div className={`te-place${nearActive ? ' on' : ''}`}>
                        <button className="te-place-main" onClick={() => setNearMode(nearActive ? 'off' : 'on')}>
                            <span className="te-place-pin" aria-hidden="true" />
                            <span>
                                <strong>{nearActive ? 'Pe lângă' : 'Caută pe lângă'} {place.name}</strong>
                                <small>{placeText(place) || 'loc'}{nearActive ? ` · ${filteredTrails.length} trasee` : ''}</small>
                            </span>
                        </button>
                        {nearActive && (
                            <div className="te-place-opts">
                                {[5, 10, 20].map((km) => (
                                    <button key={km} className={`te-chip${radius === km ? ' on' : ''}`} onClick={() => setRadius(km)}>{km} km</button>
                                ))}
                                <button className="te-link" onClick={() => setNearMode('off')}>după nume</button>
                            </div>
                        )}
                        {placeList.length > 1 && (
                            <div className="te-place-opts">
                                {placeList.map((p, i) => (
                                    <button key={`${p.name}${p.lon}`} className={`te-chip${i === picked ? ' on' : ''}`} onClick={() => { setPicked(i); setNearMode('on'); }}>
                                        {p.name}{p.area && <span>{p.area}</span>}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                )}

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
                                        {[nearDist && (nearDist.get(t.id) < 1 ? 'chiar acolo' : `~${Math.round(nearDist.get(t.id))} km de ${place.name}`), t.regions?.[0], t.distance_km && `${t.distance_km} km`, t.elevation_gain_m != null && `↑${t.elevation_gain_m} m`, `${t.segment_count || 0} seg.`].filter(Boolean).join('  ·  ')}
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
                                <section>
                                    <div className="te-field-head"><span>Poza actuală</span></div>
                                    {full.image_url ? (
                                        <>
                                            <img className="te-photo-current" src={full.image_url} alt="" />
                                            <p className="te-muted">
                                                {[full.image_credit && `Foto: ${full.image_credit}`, full.image_license].filter(Boolean).join(' · ') || 'Fără autor completat'}
                                                {full.image_source && <> · <a href={full.image_source} target="_blank" rel="noreferrer">sursa</a></>}
                                                {' · '}<button className="te-link danger" onClick={removePhoto} disabled={!!busy}>scoate</button>
                                            </p>
                                        </>
                                    ) : (
                                        <div className="te-photo-empty">Fără poză. În aplicație apare harta traseului.</div>
                                    )}
                                </section>

                                <section>
                                    <div className="te-field-head">
                                        <span>Propuneri <em>{photos.pending.length || ''}</em></span>
                                        {photos.pending.length > 1 && <button className="te-link" onClick={rejectAll}>niciuna nu e bună</button>}
                                    </div>

                                    {preview && (
                                        <div className="te-photo-preview">
                                            <a href={preview.page_url || preview.url} target="_blank" rel="noreferrer">
                                                <img src={thumb(preview, 960)} alt={preview.title || ''} />
                                            </a>
                                            <div className="te-photo-info">
                                                <strong>{preview.title || 'Fără titlu'}</strong>
                                                <small>{photoLine(preview) || 'Autor necunoscut'}</small>
                                            </div>
                                            <div className="te-photo-do">
                                                <button className="btn-primary" onClick={() => approvePhoto(preview)} disabled={!!busy}>
                                                    {busy === `ok-${preview.id}` ? 'Se pune…' : 'Pune pe traseu'}
                                                </button>
                                                <button className="te-btn" onClick={() => rejectPhoto(preview)} disabled={!!busy}>Nu</button>
                                            </div>
                                        </div>
                                    )}

                                    {photos.pending.length > 0 && (
                                        <div className="te-photo-grid">
                                            {photos.pending.map((c) => (
                                                <button key={c.id} className={preview?.id === c.id ? 'on' : ''} onClick={() => setPreview(c)} title={c.title || ''}>
                                                    <img src={thumb(c)} alt="" loading="lazy" />
                                                    {c.distance_m != null && <span>{fmtDist(c.distance_m)}</span>}
                                                </button>
                                            ))}
                                        </div>
                                    )}

                                    {!photos.loading && !photos.pending.length && (
                                        <p className="te-muted">Nicio propunere în așteptare.</p>
                                    )}
                                    {photos.loading && <p className="te-muted">Se încarcă…</p>}

                                    <div className="te-photo-row">
                                        <select className="te-input" value={photoRadius} onChange={(e) => setPhotoRadius(Number(e.target.value))}>
                                            <option value={1000}>pe 1 km de traseu</option>
                                            <option value={3000}>pe 3 km de traseu</option>
                                            <option value={6000}>pe 6 km de traseu</option>
                                            <option value={12000}>pe 12 km de traseu</option>
                                        </select>
                                        <button className="te-btn" onClick={suggestPhotos} disabled={!!busy}>{busy === 'suggest' ? 'Caut…' : 'Caută pe Commons'}</button>
                                    </div>
                                </section>

                                <section>
                                    <div className="te-field-head"><span>Poza ta</span></div>
                                    <div className="te-photo-row">
                                        <div className="te-people">
                                            <input
                                                className="te-input"
                                                placeholder="Autor: nume sau @utilizator"
                                                value={credit}
                                                autoComplete="off"
                                                onChange={(e) => { setCredit(e.target.value); setPeopleOpen(true); }}
                                                onFocus={() => setPeopleOpen(true)}
                                                onBlur={() => setTimeout(() => setPeopleOpen(false), 120)}
                                                onKeyDown={(e) => {
                                                    if (!peopleOpen || !people.length) return;
                                                    if (e.key === 'ArrowDown') { e.preventDefault(); setPeopleIndex((i) => Math.min(people.length - 1, i + 1)); }
                                                    else if (e.key === 'ArrowUp') { e.preventDefault(); setPeopleIndex((i) => Math.max(0, i - 1)); }
                                                    else if (e.key === 'Enter') { e.preventDefault(); pickPerson(people[peopleIndex]); }
                                                    else if (e.key === 'Escape') setPeopleOpen(false);
                                                }}
                                            />
                                            {peopleOpen && people.length > 0 && (
                                                <ul className="te-people-list">
                                                    {people.map((u, i) => (
                                                        <li key={u.id}>
                                                            <button className={i === peopleIndex ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pickPerson(u); }} onMouseEnter={() => setPeopleIndex(i)}>
                                                                {u.avatar ? <img src={u.avatar} alt="" /> : <span className="te-people-letter">{(u.name || u.username || '?')[0].toUpperCase()}</span>}
                                                                <span>
                                                                    <strong>{u.name || u.username}</strong>
                                                                    {u.username && <small>@{u.username}</small>}
                                                                </span>
                                                            </button>
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                        </div>
                                        <button className="te-btn" onClick={() => fileRef.current?.click()} disabled={!!busy}>{busy === 'upload' ? 'Se urcă…' : 'Alege poza'}</button>
                                        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => uploadPhoto(e.target.files?.[0])} />
                                    </div>
                                    <p className="te-muted">Se micșorează la 1600 px și se pune direct pe traseu.</p>
                                </section>

                                {photos.history.length > 0 && (
                                    <section>
                                        <div className="te-field-head"><span>Folosite sau respinse înainte</span></div>
                                        <div className="te-photo-grid small">
                                            {photos.history.map((c) => (
                                                <button
                                                    key={c.id}
                                                    className={c.status === 'rejected' ? 'off' : ''}
                                                    title={`${c.status === 'approved' ? 'Folosită' : 'Respinsă'} · click ca s-o pui din nou`}
                                                    onClick={() => confirm('Pui poza asta din nou pe traseu?') && approvePhoto(c)}
                                                    disabled={!!busy}
                                                >
                                                    <img src={thumb(c)} alt="" loading="lazy" />
                                                </button>
                                            ))}
                                        </div>
                                    </section>
                                )}
                            </div>
                        )}
                    </>
                )}
            </aside>

            {toast && <div key={toast.key} className={`te-toast ${toast.tone}`}>{toast.msg}</div>}
        </main>
    );
}
