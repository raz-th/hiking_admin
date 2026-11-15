'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Map, { Layer, Source } from 'react-map-gl/mapbox';
import 'mapbox-gl/dist/mapbox-gl.css';
import { Search, EyeOff, Eye, ExternalLink, Lightbulb, LightbulbOff, Save } from 'lucide-react';
import './piste.css';

const SURFACES = [
    { key: '', label: 'Necunoscută' },
    { key: 'tartan', label: 'Tartan' },
    { key: 'rubber', label: 'Cauciuc' },
    { key: 'asphalt', label: 'Asfalt' },
    { key: 'fine_gravel', label: 'Pietriș fin' },
    { key: 'gravel', label: 'Pietriș' },
    { key: 'compacted', label: 'Compactat' },
    { key: 'dirt', label: 'Pământ' },
    { key: 'grass', label: 'Iarbă' },
    { key: 'clay', label: 'Zgură' },
];
const surfaceLabel = (k) => SURFACES.find((s) => s.key === (k || ''))?.label ?? k;

const FILTERS = [
    { key: 'all', label: 'Toate' },
    { key: 'unnamed', label: 'Fără nume' },
    { key: 'hidden', label: 'Ascunse' },
    { key: 'edited', label: 'Editate' },
];

const norm = (s) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const meters = (m) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m} m`);

// same secret the trail editor uses
function adminSecret() {
    let s = sessionStorage.getItem('admin_secret');
    if (!s) {
        s = window.prompt('Parola de admin:') || '';
        if (s) sessionStorage.setItem('admin_secret', s);
    }
    return s;
}

export default function PistePage() {
    const mapRef = useRef(null);
    const [tracks, setTracks] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState('all');
    const [surfaceFilter, setSurfaceFilter] = useState('');
    const [selectedId, setSelectedId] = useState(null);
    const [draft, setDraft] = useState(null);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState(null);

    useEffect(() => {
        fetch('/api/tracks')
            .then((r) => r.json())
            .then((data) => {
                if (data.error) throw new Error(data.error);
                setTracks(data);
            })
            .catch((e) => setError(e.message))
            .finally(() => setLoading(false));
    }, []);

    const selected = tracks.find((t) => t.id === selectedId) || null;

    // draft follows the selected track
    useEffect(() => {
        setDraft(selected ? { name: selected.name || '', surface: selected.surface || '', lit: selected.lit, hidden: selected.hidden } : null);
    }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

    const shown = useMemo(() => {
        const q = norm(query.trim());
        return tracks.filter((t) => {
            if (filter === 'unnamed' && t.name) return false;
            if (filter === 'hidden' && !t.hidden) return false;
            if (filter === 'edited' && !t.manual_edit) return false;
            if (surfaceFilter && (t.surface || '') !== surfaceFilter) return false;
            if (q && !norm(t.name).includes(q) && !String(t.id).includes(q)) return false;
            return true;
        });
    }, [tracks, query, filter, surfaceFilter]);

    const counts = useMemo(() => ({
        all: tracks.length,
        unnamed: tracks.filter((t) => !t.name).length,
        hidden: tracks.filter((t) => t.hidden).length,
        edited: tracks.filter((t) => t.manual_edit).length,
    }), [tracks]);

    // all visible tracks as lines; selected one gets its own layer
    const geo = useMemo(() => ({
        type: 'FeatureCollection',
        features: shown
            .filter((t) => Array.isArray(t.shape) && t.shape.length > 1)
            .map((t) => ({
                type: 'Feature',
                properties: { id: t.id, hidden: t.hidden },
                geometry: { type: 'LineString', coordinates: t.shape.map(([lat, lon]) => [lon, lat]) },
            })),
    }), [shown]);

    const select = (t) => {
        setSelectedId(t.id);
        setNotice(null);
        const coords = (t.shape || []).map(([lat, lon]) => [lon, lat]);
        if (!coords.length || !mapRef.current) return;
        const lons = coords.map((c) => c[0]);
        const lats = coords.map((c) => c[1]);
        mapRef.current.fitBounds(
            [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
            { padding: 80, duration: 700, maxZoom: 17 }
        );
    };

    const onMapClick = (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const t = tracks.find((x) => x.id === f.properties.id);
        if (t) select(t);
    };

    const save = async (patch = draft) => {
        if (!selected) return;
        const secret = adminSecret();
        if (!secret) return;
        setSaving(true);
        setNotice(null);
        try {
            const res = await fetch('/api/tracks', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret },
                body: JSON.stringify({ id: selected.id, ...patch }),
            });
            const data = await res.json();
            if (res.status === 401) {
                sessionStorage.removeItem('admin_secret');
                throw new Error('Parolă greșită.');
            }
            if (!res.ok) throw new Error(data.error || 'Eroare la salvare.');
            setTracks((list) => list.map((t) => (t.id === data.id ? data : t)));
            setDraft({ name: data.name || '', surface: data.surface || '', lit: data.lit, hidden: data.hidden });
            setNotice({ ok: true, text: 'Salvat.' });
        } catch (e) {
            setNotice({ ok: false, text: e.message });
        } finally {
            setSaving(false);
        }
    };

    const dirty = selected && draft && (
        (draft.name || '') !== (selected.name || '') ||
        (draft.surface || '') !== (selected.surface || '') ||
        draft.lit !== selected.lit
    );

    return (
        <div className="piste">
            {/* ---------- list ---------- */}
            <aside className="piste-list">
                <div className="piste-head">
                    <h1 className="page-title">Piste de alergare</h1>
                    <p className="page-sub">{counts.all} piste · {counts.hidden} ascunse</p>
                </div>

                <label className="piste-search">
                    <Search size={15} />
                    <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Caută după nume sau ID" />
                </label>

                <div className="piste-filters">
                    {FILTERS.map((f) => (
                        <button
                            key={f.key}
                            className={`piste-chip${filter === f.key ? ' is-on' : ''}`}
                            onClick={() => setFilter(f.key)}
                        >
                            {f.label} <span>{counts[f.key]}</span>
                        </button>
                    ))}
                    <select className="piste-select" value={surfaceFilter} onChange={(e) => setSurfaceFilter(e.target.value)}>
                        <option value="">Orice suprafață</option>
                        {SURFACES.filter((s) => s.key).map((s) => (
                            <option key={s.key} value={s.key}>{s.label}</option>
                        ))}
                    </select>
                </div>

                {/* editor */}
                {selected && draft && (
                    <div className="piste-editor">
                        <div className="piste-editor-top">
                            <span className="piste-id">#{selected.id}</span>
                            <a
                                href={`https://www.openstreetmap.org/way/${String(selected.id).split(/[^0-9]/)[0]}`}
                                target="_blank"
                                rel="noreferrer"
                                className="piste-link"
                            >
                                OSM <ExternalLink size={12} />
                            </a>
                        </div>

                        <label className="piste-field">
                            <span>Nume</span>
                            <input
                                value={draft.name}
                                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                                placeholder="Pistă de alergare (fără nume)"
                            />
                        </label>

                        <div className="piste-row">
                            <label className="piste-field">
                                <span>Suprafață</span>
                                <select value={draft.surface} onChange={(e) => setDraft({ ...draft, surface: e.target.value })}>
                                    {SURFACES.map((s) => (
                                        <option key={s.key} value={s.key}>{s.label}</option>
                                    ))}
                                </select>
                            </label>
                            <label className="piste-field">
                                <span>Iluminată</span>
                                <select
                                    value={draft.lit === true ? 'yes' : draft.lit === false ? 'no' : ''}
                                    onChange={(e) =>
                                        setDraft({ ...draft, lit: e.target.value === 'yes' ? true : e.target.value === 'no' ? false : null })
                                    }
                                >
                                    <option value="">Necunoscut</option>
                                    <option value="yes">Da</option>
                                    <option value="no">Nu</option>
                                </select>
                            </label>
                        </div>

                        <div className="piste-meta">
                            {meters(selected.length_m)} · {selected.sport || 'fără sport'}
                            {selected.manual_edit && ' · editată manual'}
                        </div>

                        <div className="piste-actions">
                            <button className="btn-primary" disabled={!dirty || saving} onClick={() => save()}>
                                <Save size={14} /> {saving ? 'Se salvează…' : 'Salvează'}
                            </button>
                            <button
                                className={`piste-ghost${selected.hidden ? '' : ' is-danger'}`}
                                disabled={saving}
                                onClick={() => save({ hidden: !selected.hidden })}
                            >
                                {selected.hidden ? <><Eye size={14} /> Arată în aplicație</> : <><EyeOff size={14} /> Ascunde</>}
                            </button>
                        </div>

                        {notice && <p className={`piste-notice${notice.ok ? '' : ' is-error'}`}>{notice.text}</p>}
                    </div>
                )}

                {/* list */}
                <div className="piste-items">
                    {loading && <p className="piste-empty">Se încarcă…</p>}
                    {error && <p className="piste-empty is-error">{error}</p>}
                    {!loading && !error && shown.length === 0 && <p className="piste-empty">Nicio pistă.</p>}
                    {shown.map((t) => (
                        <button
                            key={t.id}
                            className={`piste-item${t.id === selectedId ? ' is-selected' : ''}${t.hidden ? ' is-hidden' : ''}`}
                            onClick={() => select(t)}
                        >
                            <div className="piste-item-main">
                                <span className={`piste-item-name${t.name ? '' : ' is-unnamed'}`}>
                                    {t.name || 'Fără nume'}
                                </span>
                                <span className="piste-item-sub">
                                    {meters(t.length_m)} · {surfaceLabel(t.surface)}
                                </span>
                            </div>
                            <div className="piste-item-icons">
                                {t.lit === true && <Lightbulb size={14} />}
                                {t.lit === false && <LightbulbOff size={14} />}
                                {t.hidden && <EyeOff size={14} />}
                            </div>
                        </button>
                    ))}
                </div>
            </aside>

            {/* ---------- map ---------- */}
            <section className="piste-map">
                <Map
                    ref={mapRef}
                    mapboxAccessToken={process.env.NEXT_PUBLIC_MAPBOX_TOKEN}
                    initialViewState={{ longitude: 25.0, latitude: 45.9, zoom: 6 }}
                    mapStyle="mapbox://styles/mapbox/dark-v11"
                    interactiveLayerIds={['tracks-hit']}
                    onClick={onMapClick}
                    cursor="pointer"
                >
                    <Source id="tracks" type="geojson" data={geo}>
                        {/* wide invisible line: easier to click */}
                        <Layer id="tracks-hit" type="line" paint={{ 'line-color': '#000', 'line-opacity': 0, 'line-width': 14 }} />
                        <Layer
                            id="tracks-line"
                            type="line"
                            paint={{
                                'line-color': ['case', ['get', 'hidden'], '#5e605a', '#a1c87d'],
                                'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 16, 5],
                                'line-dasharray': ['case', ['get', 'hidden'], ['literal', [1, 2]], ['literal', [1, 0]]],
                            }}
                        />
                        <Layer
                            id="tracks-selected"
                            type="line"
                            filter={['==', ['get', 'id'], selectedId ?? '']}
                            paint={{ 'line-color': '#ff7300', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 4, 16, 8] }}
                        />
                    </Source>
                </Map>
            </section>
        </div>
    );
}