'use client';

import { useMemo, useRef, useEffect } from 'react';
import Map, { Source, Layer, Marker } from 'react-map-gl/mapbox';
import 'mapbox-gl/dist/mapbox-gl.css';

const ROLE_COLORS = {
    alternative: '#F4D35E',
    excursion: '#60A5FA',
    approach: '#C084FC',
    branch: '#38BDF8',
};

export function MapboxMap({
    segments = [],
    variants = [],
    hoveredSegmentId = null,
    selectedTrailId = null,
    focus = null,
}) {
    const mapboxToken = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
    const mapRef = useRef(null);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !focus?.coords?.length) return;

        let minLng = 180, maxLng = -180, minLat = 90, maxLat = -90;
        for (const c of focus.coords) {
            const lng = Number(c.lng), lat = Number(c.lat);
            if (lng < minLng) minLng = lng;
            if (lng > maxLng) maxLng = lng;
            if (lat < minLat) minLat = lat;
            if (lat > maxLat) maxLat = lat;
        }

        map.fitBounds([[minLng, minLat], [maxLng, maxLat]], {
            padding: 100,
            maxZoom: 17,
            duration: 900,
            essential: true,
        });
    }, [focus?.key]);

    // GeoJSON traseu principal
    const geojsonData = useMemo(() => ({
        type: 'FeatureCollection',
        features: segments
            .filter(seg => seg.coordinates?.length > 1)
            .map(seg => ({
                type: 'Feature',
                properties: { id: seg.id },
                geometry: {
                    type: 'LineString',
                    coordinates: seg.coordinates.map(
                        c => [Number(c.lng), Number(c.lat)]
                    )
                }
            }))
    }), [segments]);

    // GeoJSON variante (fiecare segment al unei variante = un feature)
    const variantsGeojson = useMemo(() => ({
        type: 'FeatureCollection',
        features: variants.flatMap(v =>
            (v.segments || [])
                .filter(seg => seg.length > 1)
                .map((seg, i) => ({
                    type: 'Feature',
                    properties: { id: `${v.id}-${i}`, role: v.role },
                    geometry: {
                        type: 'LineString',
                        coordinates: seg.map(c => [Number(c.lng), Number(c.lat)])
                    }
                }))
        )
    }), [variants]);

    // Markere numerotate pentru segmente
    const markers = useMemo(() => {
        return segments.map((seg, index) => {
            if (!seg.coordinates?.length) return null;

            const point = seg.coordinates[
                Math.floor(seg.coordinates.length / 2)
            ];

            return {
                id: seg.id ?? index,
                index: index + 1,
                lat: Number(point.lat),
                lng: Number(point.lng)
            };
        }).filter(marker =>
            marker &&
            Number.isFinite(marker.lat) &&
            Number.isFinite(marker.lng)
        );
    }, [segments]);

    // Markere pentru variante (V1, V2...)
    const variantMarkers = useMemo(() => {
        return variants.map((v, index) => {
            const seg = (v.segments || []).find(s => s.length > 0);
            if (!seg) return null;
            const point = seg[Math.floor(seg.length / 2)];
            return {
                id: v.id,
                label: `V${index + 1}`,
                color: ROLE_COLORS[v.role] ?? '#60A5FA',
                lat: Number(point.lat),
                lng: Number(point.lng)
            };
        }).filter(m =>
            m &&
            Number.isFinite(m.lat) &&
            Number.isFinite(m.lng)
        );
    }, [variants]);

    // Zoom automat pe traseu + variante
    const zoomToTrail = () => {
        const map = mapRef.current;
        if (!map) return;

        const all = [
            ...segments.map(seg => seg.coordinates || []),
            ...variants.flatMap(v => v.segments || [])
        ];

        const coordinates = all.flatMap(seg =>
            seg
                .map(c => [Number(c.lng), Number(c.lat)])
                .filter(([lng, lat]) =>
                    Number.isFinite(lng) &&
                    Number.isFinite(lat) &&
                    Math.abs(lng) <= 180 &&
                    Math.abs(lat) <= 90
                )
        );

        if (coordinates.length === 0) return;

        let minLng = 180, maxLng = -180, minLat = 90, maxLat = -90;
        for (const [lng, lat] of coordinates) {
            if (lng < minLng) minLng = lng;
            if (lng > maxLng) maxLng = lng;
            if (lat < minLat) minLat = lat;
            if (lat > maxLat) maxLat = lat;
        }

        // Un singur punct
        if (Math.abs(maxLng - minLng) < 0.0001 && Math.abs(maxLat - minLat) < 0.0001) {
            map.easeTo({ center: [minLng, minLat], zoom: 14, duration: 1500, essential: true });
            return;
        }

        map.fitBounds(
            [[minLng, minLat], [maxLng, maxLat]],
            {
                padding: { top: 80, bottom: 80, left: 80, right: 80 },
                maxZoom: 15,
                duration: 1800,
                essential: true
            }
        );
    };

    const fittedFor = useRef(null);

    useEffect(() => {
        if (!selectedTrailId) {
            fittedFor.current = null;
            return;
        }
        if (!segments.length && !variants.length) return;
        // segmentele trebuie să aparțină traseului selectat
        if (segments.length && !String(segments[0].id).startsWith(`${selectedTrailId}-seg-`)) return;
        if (fittedFor.current === selectedTrailId) return; // o dată per traseu

        fittedFor.current = selectedTrailId;
        zoomToTrail();
    }, [selectedTrailId, segments, variants]);

    const lineStyle = {
        id: 'hike-route',
        type: 'line',
        layout: {
            'line-join': 'round',
            'line-cap': 'round'
        },
        paint: {
            'line-color': [
                'case',
                ['==', ['get', 'id'], hoveredSegmentId ?? ''],
                '#F4D35E',
                '#ff0000'
            ],
            'line-width': [
                'case',
                ['==', ['get', 'id'], hoveredSegmentId ?? ''],
                8,
                5
            ],
            'line-opacity': 0.95
        }
    };

    const variantLineStyle = {
        id: 'variant-route',
        type: 'line',
        layout: {
            'line-join': 'round',
            'line-cap': 'round'
        },
        paint: {
            'line-color': [
                'match',
                ['get', 'role'],
                'alternative', ROLE_COLORS.alternative,
                'excursion', ROLE_COLORS.excursion,
                'approach', ROLE_COLORS.approach,
                'branch', ROLE_COLORS.branch,
                '#60A5FA'
            ],
            'line-width': 4,
            'line-dasharray': [2, 1.5],
            'line-opacity': 0.9
        }
    };

    if (!mapboxToken || !mapboxToken.startsWith('pk.')) {
        return (
            <div style={{ padding: 20 }}>
                Token Mapbox invalid sau lipsă.
                Verifică .env.local.
            </div>
        );
    }

    const firstPoint = segments.find(
        seg => seg.coordinates?.length > 0
    )?.coordinates[0];

    return (
        <div style={{
            width: '100%',
            height: '100%',
            borderRadius: '12px',
            overflow: 'hidden',
            position: 'relative'
        }}>
            <Map
                ref={mapRef}
                initialViewState={{
                    longitude: firstPoint ? Number(firstPoint.lng) : 25,
                    latitude: firstPoint ? Number(firstPoint.lat) : 46,
                    zoom: 7
                }}
                mapboxAccessToken={mapboxToken}
                mapStyle="mapbox://styles/raz-th/cmwaqfx60006201sbgwhj9ixn"
                style={{ width: '100%', height: '100%' }}
            >
                {variantsGeojson.features.length > 0 && (
                    <Source id="variants-source" type="geojson" data={variantsGeojson}>
                        <Layer {...variantLineStyle} />
                    </Source>
                )}

                {geojsonData.features.length > 0 && (
                    <Source id="route-source" type="geojson" data={geojsonData}>
                        <Layer {...lineStyle} />
                    </Source>
                )}

                {markers.map(marker => (
                    <Marker
                        key={`marker-${marker.id}`}
                        longitude={marker.lng}
                        latitude={marker.lat}
                        anchor="center"
                    >
                        <div style={{
                            backgroundColor: '#121311',
                            color: '#A1C87D',
                            border: '2px solid #A1C87D',
                            borderRadius: '50%',
                            width: '28px',
                            height: '28px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontWeight: 'bold',
                            fontSize: '14px',
                            boxShadow: '0 2px 4px rgba(0,0,0,0.5)',
                            cursor: 'pointer'
                        }}>
                            {marker.index}
                        </div>
                    </Marker>
                ))}

                {variantMarkers.map(m => (
                    <Marker
                        key={`vmarker-${m.id}`}
                        longitude={m.lng}
                        latitude={m.lat}
                        anchor="center"
                    >
                        <div style={{
                            backgroundColor: '#121311',
                            color: m.color,
                            border: `2px dashed ${m.color}`,
                            borderRadius: '8px',
                            padding: '2px 6px',
                            fontWeight: 'bold',
                            fontSize: '12px',
                            boxShadow: '0 2px 4px rgba(0,0,0,0.5)'
                        }}>
                            {m.label}
                        </div>
                    </Marker>
                ))}
            </Map>

            {variants.length > 0 && (
                <div style={{
                    position: 'absolute',
                    left: 12,
                    bottom: 12,
                    background: 'rgba(18,19,17,0.9)',
                    borderRadius: 8,
                    padding: '8px 10px',
                    fontSize: 12,
                    color: '#ddd',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4
                }}>
                    <span><b style={{ color: '#ff0000' }}>━</b> Traseu principal</span>
                    {Object.entries(ROLE_COLORS)
                        .filter(([role]) => variants.some(v => v.role === role))
                        .map(([role, color]) => (
                            <span key={role}><b style={{ color }}>┅</b> {role}</span>
                        ))}
                </div>
            )}
        </div>
    );
}