'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { autoSortSegments } from '../../utils/geometry';
import { SortableSegment } from '../../components/SortableSegment';
import { MapboxMap } from '../../components/MapboxMap';
import "./trasee.css"

// dnd-kit
import {
    DndContext,
    closestCenter,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
} from '@dnd-kit/core';

import {
    arrayMove,
    SortableContext,
    sortableKeyboardCoordinates,
    verticalListSortingStrategy,
} from '@dnd-kit/sortable';

const filterSelectStyle = {
    width: '100%',
    padding: '10px',
    borderRadius: '8px',
    border: '1px solid var(--border-color)',
    background: 'var(--bg-secondary, #1b1c19)',
    color: 'var(--text-color, white)',
    cursor: 'pointer',
    outline: 'none',
    fontSize: '0.85rem'
};

const ROLES = ['alternative', 'excursion', 'approach', 'branch'];

const smallBtnStyle = {
    background: 'transparent',
    border: '1px solid var(--border-color)',
    borderRadius: '7px',
    padding: '6px 8px',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    fontSize: '0.75rem',
};

export default function TraseePage() {
    const [trails, setTrails] = useState([]);
    const [activeTrail, setActiveTrail] = useState(null);
    const [segments, setSegments] = useState([]);
    const [variants, setVariants] = useState([]);

    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);

    // blochează instant click-urile duble
    const isSavingRef = useRef(false);

    const [hoveredSegmentId, setHoveredSegmentId] = useState(null);

    const [searchQuery, setSearchQuery] = useState('');
    const [selectedRegion, setSelectedRegion] = useState('all');
    const [distanceFilter, setDistanceFilter] = useState('all');
    const [sortBy, setSortBy] = useState('name');
    const [featuredOnly, setFeaturedOnly] = useState(false);

    const sensors = useSensors(
        useSensor(PointerSensor),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates
        })
    );

    const [focus, setFocus] = useState(null);

    useEffect(() => {
        const fetchTrails = async () => {
            const cols = `id, name, search_name, distance_km, segment_count, regions,
                search_regions, elevation_gain_m, elevation_loss_m, min_elevation_m, max_elevation_m, featured`;
            const all = [];
            for (let from = 0; ; from += 1000) {
                const { data, error } = await supabase
                    .from('trails').select(cols).order('id').range(from, from + 999);
                if (error) { console.error('Eroare la încărcare trasee:', error); break; }
                all.push(...data);
                if (data.length < 1000) break;
            }
            setTrails(all);
            setIsLoading(false);
        };
        fetchTrails();
    }, []);

    const loadTrailSegments = async (trail) => {
        if (isSavingRef.current) return;
        setActiveTrail(trail.id);
        setSegments([]);
        setVariants([]);

        const { data, error } = await supabase
            .from('trails')
            .select('segments, variants')
            .eq('id', trail.id)
            .single();
        if (error) return console.error(error);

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

    const saveSegmentsToDatabase = async (segmentsToSave, recompute = false, variantsToSave = variants) => {
        if (!activeTrail) {
            alert('Selectează mai întâi un traseu!');
            return false;
        }

        const dbSegmentsFormat = segmentsToSave.map(segment =>
            segment.coordinates.map(coord => [coord.lat, coord.lng])
        );

        const dbVariants = variantsToSave.map((v) => ({
            id: v.id,
            role: v.role,
            name: v.name,
            length_km: v.length_km ?? null,
            segments: v.segments.map((seg) => seg.map((c) => [c.lat, c.lng])),
        }));

        const secret = sessionStorage.getItem('adminSecret') || prompt('Admin secret');
        if (!secret) return false;
        sessionStorage.setItem('adminSecret', secret);

        const res = await fetch('/api/trails/segments', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret },
            body: JSON.stringify({
                id: activeTrail,
                segments: dbSegmentsFormat,
                variants: dbVariants,
                recompute,
            }),
        });
        if (!res.ok) {
            if (res.status === 401) sessionStorage.removeItem('adminSecret');
            alert('Eroare la salvare: ' + (await res.text()));
            return false;
        }

        const result = await res.json();
        if (recompute && result.elevation && !result.elevation.ok) {
            alert('Salvat, dar elevația a eșuat: ' + (result.elevation.error || 'necunoscut'));
        }

        setTrails(currentTrails =>
            currentTrails.map(trail =>
                trail.id === activeTrail
                    ? { ...trail, segment_count: dbSegmentsFormat.length }
                    : trail
            )
        );

        return true;
    };

    const saveSegmentsOrder = async () => {
        if (isSavingRef.current || !activeTrail || segments.length === 0) return;

        isSavingRef.current = true;
        setIsSaving(true);

        try {
            const success = await saveSegmentsToDatabase(segments, true);
            if (success) {
                alert('Segmentele au fost salvate cu succes!');
                setSegments(currentSegments =>
                    currentSegments.map(seg => ({ ...seg, directionReversed: false }))
                );
            }
        } catch (error) {
            console.error('Eroare la salvare:', error);
            alert('A apărut o eroare la salvare.');
        } finally {
            isSavingRef.current = false;
            setIsSaving(false);
        }
    };

    const handleMathSort = () => {
        if (isSavingRef.current || segments.length === 0) return;
        const sorted = autoSortSegments(segments);
        setSegments([...sorted]);
    };

    const handleDragEnd = (event) => {
        if (isSavingRef.current) return;
        const { active, over } = event;
        if (active && over && active.id !== over.id) {
            setSegments(items => {
                const oldIndex = items.findIndex(item => item.id === active.id);
                const newIndex = items.findIndex(item => item.id === over.id);
                if (oldIndex === -1 || newIndex === -1) return items;
                return arrayMove(items, oldIndex, newIndex);
            });
        }
    };

    const reverseSegmentDirection = async (segmentId) => {
        if (isSavingRef.current || !activeTrail) return;

        isSavingRef.current = true;
        setIsSaving(true);

        try {
            const updatedSegments = segments.map(segment => {
                if (segment.id !== segmentId) return segment;
                return {
                    ...segment,
                    coordinates: [...segment.coordinates].reverse(),
                    directionReversed: !segment.directionReversed,
                };
            });

            setSegments(updatedSegments);

            const success = await saveSegmentsToDatabase(updatedSegments);
            if (success) console.log('Direcția segmentului a fost inversată și salvată.');
        } catch (error) {
            console.error('Eroare la inversarea segmentului:', error);
            alert('Eroare la inversare: ' + error.message);
        } finally {
            isSavingRef.current = false;
            setIsSaving(false);
        }
    };

    // ---------- variante ----------
    const moveToVariant = (segId, role = 'alternative') => {
        if (isSavingRef.current) return;
        const seg = segments.find((s) => s.id === segId);
        if (!seg) return;
        setSegments((list) => list.filter((s) => s.id !== segId));
        setVariants((list) => [...list, {
            id: `v${Date.now()}`,
            role,
            name: `Varianta ${list.length + 1}`,
            segments: [seg.coordinates],
        }]);
    };

    const deleteSegment = (segId) => {
        if (isSavingRef.current) return;
        if (!confirm('Ștergi acest segment? Se aplică după ce apeși Salvează.')) return;
        setSegments((list) => list.filter((s) => s.id !== segId));
        setHoveredSegmentId(null);
    };

    const deleteVariant = (varId) => {
        if (isSavingRef.current) return;
        if (!confirm('Ștergi această variantă? Se aplică după ce apeși Salvează.')) return;
        setVariants((list) => list.filter((v) => v.id !== varId));
    };

    const moveToMain = (varId) => {
        if (isSavingRef.current) return;
        const v = variants.find((x) => x.id === varId);
        if (!v) return;
        setVariants((list) => list.filter((x) => x.id !== varId));
        setSegments((list) => [...list, ...v.segments.map((coords, i) => ({
            id: `${activeTrail}-seg-back-${varId}-${i}`,
            coordinates: coords,
            directionReversed: false,
        }))]);
    };

    const updateVariant = (varId, patch) =>
        setVariants((list) => list.map((v) => (v.id === varId ? { ...v, ...patch } : v)));

    // ---------- filtre ----------
    const normalizeText = (value) =>
        String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

    const availableRegions = useMemo(() => {
        const regions = trails.flatMap(trail => Array.isArray(trail.regions) ? trail.regions : []);
        return [...new Set(regions)].sort((a, b) => a.localeCompare(b, 'ro'));
    }, [trails]);

    const filteredTrails = useMemo(() => {
        let result = [...trails];

        if (searchQuery.trim()) {
            const query = normalizeText(searchQuery);
            result = result.filter(trail => {
                const searchableText = normalizeText([
                    trail.name, trail.id, trail.search_name, trail.search_regions, ...(trail.regions || [])
                ].join(' '));
                return searchableText.includes(query);
            });
        }

        if (selectedRegion !== 'all') {
            result = result.filter(trail => (trail.regions || []).includes(selectedRegion));
        }

        result = result.filter(trail => {
            const distance = Number(trail.distance_km) || 0;
            switch (distanceFilter) {
                case 'under10': return distance < 10;
                case '10to30': return distance >= 10 && distance < 30;
                case '30to50': return distance >= 30 && distance < 50;
                case 'over50': return distance >= 50;
                default: return true;
            }
        });

        if (featuredOnly) result = result.filter(trail => trail.featured === true);

        result.sort((a, b) => {
            const distanceA = Number(a.distance_km) || 0;
            const distanceB = Number(b.distance_km) || 0;
            const segmentsA = Number(a.segment_count) || 0;
            const segmentsB = Number(b.segment_count) || 0;
            const elevationA = Number(a.elevation_gain_m) || 0;
            const elevationB = Number(b.elevation_gain_m) || 0;

            switch (sortBy) {
                case 'name': return (a.name || '').localeCompare(b.name || '', 'ro');
                case 'distance_asc': return distanceA - distanceB;
                case 'distance_desc': return distanceB - distanceA;
                case 'segments': return segmentsB - segmentsA;
                case 'elevation': return elevationB - elevationA;
                default: return 0;
            }
        });

        return result;
    }, [trails, searchQuery, selectedRegion, distanceFilter, sortBy, featuredOnly]);

    const resetFilters = () => {
        setSearchQuery(''); setSelectedRegion('all'); setDistanceFilter('all');
        setSortBy('name'); setFeaturedOnly(false);
    };

    return (
        <main className="main-content">
            <aside className="panel-hikes">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
                    <h2 style={{ margin: 0 }}>Trasee</h2>
                    <span style={{ fontSize: '0.75rem', padding: '4px 9px', borderRadius: '20px', background: 'var(--accent)', color: '#121311', fontWeight: 'bold' }}>
                        {filteredTrails.length} / {trails.length}
                    </span>
                </div>

                <div style={{ position: 'relative', marginBottom: '1rem' }}>
                    <input
                        type="search"
                        placeholder="Caută traseu sau regiune..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        style={{
                            width: '100%', padding: '12px 38px 12px 12px', borderRadius: '8px',
                            border: '1px solid var(--border-color)', background: 'var(--bg-secondary, #1b1c19)',
                            color: 'var(--text-color, white)', outline: 'none', boxSizing: 'border-box'
                        }}
                    />
                    <span style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}>🔎</span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '1rem' }}>
                    <select value={selectedRegion} onChange={(e) => setSelectedRegion(e.target.value)} style={filterSelectStyle}>
                        <option value="all">Toate regiunile</option>
                        {availableRegions.map(region => <option key={region} value={region}>{region}</option>)}
                    </select>
                    <select value={distanceFilter} onChange={(e) => setDistanceFilter(e.target.value)} style={filterSelectStyle}>
                        <option value="all">Orice distanță</option>
                        <option value="under10">Sub 10 km</option>
                        <option value="10to30">10 – 30 km</option>
                        <option value="30to50">30 – 50 km</option>
                        <option value="over50">Peste 50 km</option>
                    </select>
                    <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} style={filterSelectStyle}>
                        <option value="name">Nume: A – Z</option>
                        <option value="distance_asc">Distanță: mică → mare</option>
                        <option value="distance_desc">Distanță: mare → mică</option>
                        <option value="segments">Cele mai multe segmente</option>
                        <option value="elevation">Cel mai mare nivel de urcare</option>
                    </select>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                        <input type="checkbox" checked={featuredOnly} onChange={(e) => setFeaturedOnly(e.target.checked)} />
                        Doar trasee recomandate ⭐
                    </label>
                    <button onClick={resetFilters} style={{ background: 'transparent', border: '1px solid var(--border-color)', borderRadius: '7px', padding: '8px', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '0.8rem' }}>
                        ↺ Resetează filtrele
                    </button>
                </div>

                <div style={{ borderTop: '1px solid var(--border-color)', marginBottom: '0.8rem' }} />

                {isLoading ? (
                    <p style={{ color: 'var(--text-muted)' }}>Se încarcă traseele...</p>
                ) : filteredTrails.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '25px 10px', color: 'var(--text-muted)' }}>
                        <div style={{ fontSize: '2rem' }}>🔍</div>
                        <p>Nu am găsit trasee.</p>
                        <button onClick={resetFilters} className="btn-primary">Resetează căutarea</button>
                    </div>
                ) : (
                    filteredTrails.map(trail => (
                        <div
                            key={trail.id}
                            className="segment-item"
                            onClick={() => loadTrailSegments(trail)}
                            style={{
                                cursor: 'pointer',
                                borderColor: activeTrail === trail.id ? 'var(--accent)' : 'var(--border-color)',
                                backgroundColor: activeTrail === trail.id ? 'rgba(255,255,255,0.1)' : '',
                                marginBottom: '8px',
                                transition: 'all 0.2s ease'
                            }}
                        >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '6px' }}>
                                <strong style={{ fontSize: '0.9rem', lineHeight: '1.4' }}>{trail.name || 'Traseu fără nume'}</strong>
                                {trail.featured && <span title="Traseu recomandat">⭐</span>}
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                                <span>{trail.distance_km} km</span><span>•</span><span>{trail.segment_count || 0} segmente</span>
                                {trail.elevation_gain_m != null && (<><span>•</span><span>↑ {trail.elevation_gain_m} m</span></>)}
                            </div>
                            {trail.regions?.length > 0 && <div style={{ marginTop: '7px', fontSize: '0.75rem', color: 'var(--accent)' }}>{trail.regions.join(', ')}</div>}
                        </div>
                    ))
                )}
            </aside>

            <section className="panel-map" style={{ padding: 0 }}>
                <MapboxMap
                    segments={segments}
                    variants={variants}
                    hoveredSegmentId={hoveredSegmentId}
                    selectedTrailId={activeTrail}
                    focus={focus}
                />
            </section>

            <aside className="panel-segments">
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <h2>Aranjare Segmente: {activeTrail}</h2>
                    <button className="btn-primary" onClick={handleMathSort} disabled={segments.length === 0 || isSaving}>
                        Aranjează Matematic
                    </button>
                    <button
                        className="btn-primary"
                        onClick={saveSegmentsOrder}
                        disabled={segments.length === 0 || isSaving}
                        style={{ backgroundColor: 'transparent', border: '1px solid var(--accent)', color: 'var(--accent)' }}
                    >
                        {isSaving ? 'Se salvează...' : 'Salvează'}
                    </button>
                </div>

                <div className="segments-list" style={{ marginTop: '1.5rem' }}>
                    {!activeTrail ? (
                        <p style={{ color: 'var(--text-muted)' }}>Selectează un traseu din stânga.</p>
                    ) : (
                        <>
                            <h3 style={{ margin: '0 0 0.8rem' }}>Traseu principal ({segments.length})</h3>
                            {segments.length === 0 ? (
                                <p style={{ color: 'var(--text-muted)' }}>Niciun segment în traseul principal.</p>
                            ) : (
                                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                                    <SortableContext items={segments.map(s => s.id)} strategy={verticalListSortingStrategy}>
                                        {segments.map((segment, index) => (
                                            <div
                                                key={segment.id}
                                                onMouseEnter={() => setHoveredSegmentId(segment.id)}
                                                onMouseLeave={() => setHoveredSegmentId(null)}
                                            >
                                                <SortableSegment
                                                    id={segment.id}
                                                    segment={{ ...segment, index: index + 1 }}
                                                    onReverse={() => reverseSegmentDirection(segment.id)}
                                                />
                                                <button
                                                    onClick={() => moveToVariant(segment.id)}
                                                    disabled={isSaving}
                                                    style={{ ...smallBtnStyle, margin: '2px 0 10px' }}
                                                >
                                                    → Mută în variante
                                                </button>
                                                <button
                                                    onClick={() => setFocus({ coords: segment.coordinates, key: Date.now() })}
                                                    style={{ ...smallBtnStyle, margin: '2px 6px 10px 0' }}
                                                >
                                                    🔍 Zoom
                                                </button>
                                                <button
                                                    onClick={() => deleteSegment(segment.id)}
                                                    disabled={isSaving}
                                                    style={{ ...smallBtnStyle, margin: '2px 0 10px', color: '#FF6B6B', borderColor: 'rgba(255,107,107,0.4)' }}
                                                >
                                                    🗑 Șterge
                                                </button>
                                            </div>
                                        ))}
                                    </SortableContext>
                                </DndContext>
                            )}

                            <h3 style={{ margin: '1.5rem 0 0.8rem' }}>Variante ({variants.length})</h3>
                            {variants.length === 0 ? (
                                <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Nicio variantă.</p>
                            ) : (
                                variants.map((v) => (
                                    <div
                                        key={v.id}
                                        className="segment-item"
                                        style={{ marginBottom: 8, display: 'flex', flexDirection: 'column', gap: 6 }}
                                    >
                                        <input
                                            value={v.name}
                                            onChange={(e) => updateVariant(v.id, { name: e.target.value })}
                                            style={filterSelectStyle}
                                        />
                                        <select
                                            value={v.role}
                                            onChange={(e) => updateVariant(v.id, { role: e.target.value })}
                                            style={filterSelectStyle}
                                        >
                                            {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                                        </select>
                                        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                                            {v.segments.length} {v.segments.length === 1 ? 'segment' : 'segmente'}
                                            {v.length_km != null ? ` • ${v.length_km} km` : ''}
                                        </span>
                                        <button
                                            onClick={() => setFocus({ coords: v.segments.flat(), key: Date.now() })}
                                            style={smallBtnStyle}
                                        >
                                            🔍 Zoom
                                        </button>
                                        <button
                                            onClick={() => deleteVariant(v.id)}
                                            disabled={isSaving}
                                            style={{ ...smallBtnStyle, color: '#FF6B6B', borderColor: 'rgba(255,107,107,0.4)' }}
                                        >
                                            🗑 Șterge varianta
                                        </button>
                                        <button onClick={() => moveToMain(v.id)} disabled={isSaving} style={smallBtnStyle}>
                                            ← Înapoi în traseu
                                        </button>
                                    </div>
                                ))
                            )}
                        </>
                    )}
                </div>
            </aside>
        </main>
    );
}