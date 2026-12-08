// Server-only helpers for the admin API routes.
import { supabaseAdmin } from './supabaseAdmin';
export { requireAdmin } from './adminAuth';

export const db = supabaseAdmin();

export const UA = `HikeAdmin/1.0 (${process.env.CONTACT_EMAIL || 'contact@example.com'})`;
export const BUCKET = 'trail-photos';

export const json = (data, status = 200) => Response.json(data, { status });

// a few hundred points are plenty for a small map
export function sampleSegments(segments, max = 220) {
    const segs = Array.isArray(segments) ? segments : [];
    const total = segs.reduce((n, s) => n + s.length, 0) || 1;
    const step = Math.max(1, Math.ceil(total / max));
    return segs
        .map((s) => s.filter((_, i) => i % step === 0 || i === s.length - 1))
        .filter((s) => s.length > 1);
}

// puts an approved image in storage and on the trail
export async function setTrailPhoto(trailId, buffer, { credit, license, source }) {
    const path = `${trailId}/${Date.now()}.jpg`;
    const up = await db.storage.from(BUCKET).upload(path, buffer, { contentType: 'image/jpeg', upsert: true });
    if (up.error) throw up.error;
    const url = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

    const now = new Date().toISOString();
    const { error } = await db.from('trails').update({
        image_url: url,
        image_credit: credit || null,
        image_license: license || null,
        image_source: source || null,
        image_updated_at: now,
    }).eq('id', trailId);
    if (error) throw error;

    // whatever else was waiting for this trail is no longer needed
    await db.from('trail_photo_candidates')
        .update({ status: 'rejected', reviewed_at: now })
        .eq('trail_id', trailId).eq('status', 'pending');

    return url;
}
