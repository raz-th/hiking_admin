import { db, json, setTrailPhoto, requireAdmin } from '../../../../lib/adminServer';

// POST { trailId, image: base64 jpeg (already resized in the browser), credit }
// your own photo: goes straight on the trail, and is kept in the history as an approved proposal
export async function POST(req) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const { trailId, image, credit } = await req.json();
    if (!trailId || !image) return json({ error: 'trailId și image sunt necesare' }, 400);

    try {
        const buffer = Buffer.from(image.replace(/^data:image\/\w+;base64,/, ''), 'base64');
        if (buffer.length > 4 * 1024 * 1024) return json({ error: 'Poza e prea mare (max 4 MB).' }, 413);

        const url = await setTrailPhoto(trailId, buffer, { credit: credit || null, license: null, source: null });
        await db.from('trail_photo_candidates').insert({
            trail_id: trailId,
            source: 'upload',
            url,
            thumb_url: url,
            author: credit || null,
            status: 'approved',
            reviewed_at: new Date().toISOString(),
        });
        return json({ ok: true, url });
    } catch (e) {
        return json({ error: e.message }, 500);
    }
}
