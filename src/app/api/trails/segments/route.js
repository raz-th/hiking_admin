import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { createClient } from '@supabase/supabase-js';

// export const runtime = 'nodejs';

const run = promisify(execFile);
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

export async function POST(req) {
    if (req.headers.get('x-admin-secret') !== process.env.ADMIN_SECRET) {
        return Response.json({ error: 'unauthorized' }, { status: 401 });
    }
    const { id, segments, recompute } = await req.json();
    if (!/^\d+$/.test(String(id)) || !Array.isArray(segments)) {
        return Response.json({ error: 'bad request' }, { status: 400 });
    }

    const { data, error } = await admin
        .from('trails')
        .update({ segments, segment_count: segments.length })
        .eq('id', id)
        .select('id');
    if (error) return Response.json({ error: error.message }, { status: 500 });
    if (!data.length) return Response.json({ error: 'no row updated' }, { status: 404 });

    let elevation = null;
    if (recompute) {
        const script = process.env.ELEVATION_SCRIPT;
        if (!script) {
            elevation = { ok: false, error: 'ELEVATION_SCRIPT is not set' };
        } else {
            try {
                const { stdout } = await run(process.execPath, [script, '--ids', String(id)], {
                    cwd: path.dirname(script),
                    timeout: 120000,
                });
                elevation = { ok: true, log: stdout.trim().split('\n').slice(-2).join(' | ') };
            } catch (e) {
                elevation = { ok: false, error: String(e.stderr || e.message).slice(0, 300) };
            }
        }
    }

    return Response.json({ ok: true, elevation });
}