import { NextResponse } from 'next/server';
import { requireAdmin } from '../../../../lib/adminAuth';
import { supabaseAdmin } from '../../../../lib/supabaseAdmin';

// one trail, for the /trasee editor
//   PATCH  { patch: {...}, clearImage? }  -> save details
//   DELETE { confirmName }                -> delete (the name must match)
//   POST                                  -> description draft from Gemini (not saved)

const norm = (s = '') => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const text = (v) => (v == null ? null : String(v).trim() || null);
const list = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
const fail = (error, status = 500) => NextResponse.json({ error }, { status });

// what can be edited, and how each value is cleaned
const FIELDS = {
    name: text, featured: (v) => !!v, regions: list, places: list,
    near_town: text, from_name: text, to_name: text, ref: text, network: text,
    marking: text, marking_color: text, marking_shape: text, description: text,
};

export async function PATCH(req, { params }) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { id } = await params;
    const { patch = {}, clearImage } = await req.json();

    const row = {};
    for (const [k, clean] of Object.entries(FIELDS)) if (k in patch) row[k] = clean(patch[k]);
    if ('name' in row) {
        if (!row.name) return fail('Numele nu poate fi gol.', 400);
        row.search_name = norm(row.name);
    }
    if ('regions' in row) row.search_regions = norm(row.regions.join(' '));
    if ('description' in row) {
        row.description_source = row.description ? 'manual' : null;
        row.description_updated_at = new Date().toISOString();
    }
    if (clearImage) {
        Object.assign(row, { image_url: null, image_credit: null, image_license: null, image_source: null, image_updated_at: new Date().toISOString() });
    }
    if (!Object.keys(row).length) return fail('Nimic de salvat.', 400);

    const { data, error } = await supabaseAdmin().from('trails').update(row).eq('id', id).select('*').single();
    if (error) return fail(error.message);
    return NextResponse.json({ trail: data });
}

export async function DELETE(req, { params }) {
    const denied = await requireAdmin();
    if (denied) return denied;
    const { id } = await params;
    const { confirmName } = await req.json().catch(() => ({}));

    const db = supabaseAdmin();
    const { data: trail, error } = await db.from('trails').select('name').eq('id', id).single();
    if (error) return fail(error.message, 404);
    if ((confirmName || '').trim() !== (trail.name || '').trim()) return fail('Numele scris nu se potrivește.', 400);

    const { error: delErr } = await db.from('trails').delete().eq('id', id);
    if (delErr) {
        return fail(/foreign key/i.test(delErr.message)
            ? 'Traseul e folosit (salvat sau înregistrat de cineva) și nu poate fi șters.'
            : delErr.message, 409);
    }
    return NextResponse.json({ ok: true });
}

const MODELS = [process.env.GEMINI_MODEL || 'gemini-3.7-flash', process.env.GEMINI_FALLBACK || 'gemini-3.5-flash-lite'];

export async function POST(req, { params }) {
    const denied = await requireAdmin();
    if (denied) return denied;
    if (!process.env.GEMINI_API_KEY) return fail('Lipsește GEMINI_API_KEY în .env-ul admin-ului.');
    const { id } = await params;

    const { data: t, error } = await supabaseAdmin()
        .from('trails')
        .select('name, regions, near_town, from_name, to_name, places, marking, distance_km, elevation_gain_m, elevation_loss_m, min_elevation_m, max_elevation_m')
        .eq('id', id).single();
    if (error) return fail(error.message, 404);

    const facts = [
        `Nume: ${t.name}`,
        t.regions?.length && `Zonă: ${t.regions.join(', ')}`,
        t.near_town && `Cel mai apropiat oraș: ${t.near_town}`,
        (t.from_name || t.to_name) && `De la ${t.from_name || '?'} la ${t.to_name || '?'}`,
        t.marking && `Marcaj: ${t.marking}`,
        t.distance_km && `Distanță: ${t.distance_km} km`,
        t.elevation_gain_m != null && `Urcare totală: ${t.elevation_gain_m} m, coborâre: ${t.elevation_loss_m ?? '?'} m`,
        t.max_elevation_m != null && `Altitudine: între ${t.min_elevation_m ?? '?'} și ${t.max_elevation_m} m`,
        t.places?.length && `Repere pe traseu: ${t.places.join(', ')}`,
    ].filter(Boolean).join('\n');

    const prompt = `Scrie o descriere scurtă (2 paragrafe, 80–130 de cuvinte) în română naturală pentru un traseu montan dintr-o aplicație de drumeții.
Folosește doar faptele de mai jos; nu inventa cabane, izvoare, timpi sau dificultăți care nu reies din ele.
Primul paragraf: pe unde trece și ce vezi. Al doilea: cât de solicitant e și un sfat practic.
Fără titlu, fără liste, fără emoji, fără superlative de reclamă.

${facts}`;

    for (const model of MODELS) {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.6, maxOutputTokens: 4096 } }),
        });
        if (!res.ok) continue; // busy / unknown model -> try the next one
        const data = await res.json();
        const cand = data.candidates?.[0];
        const out = cand?.content?.parts?.map((p) => p.text || '').join('').trim();
        if (out && cand.finishReason === 'STOP') return NextResponse.json({ description: out, model });
    }
    return fail('Gemini nu a răspuns. Încearcă din nou peste un minut.', 502);
}
