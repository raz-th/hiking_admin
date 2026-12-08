import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { NextResponse } from 'next/server';
import { requireAdmin } from '../../../../lib/adminAuth';
import { supabaseAdmin } from '../../../../lib/supabaseAdmin';

const run = promisify(execFile);

// POST { id, segments, variants?, recompute? }
// same login check as the other admin routes (no more x-admin-secret), and variants are saved too
export async function POST(req) {
    const denied = await requireAdmin();
    if (denied) return denied;

    const { id, segments, variants, recompute } = await req.json();
    if (!/^\d+$/.test(String(id)) || !Array.isArray(segments)) {
        return NextResponse.json({ error: 'bad request' }, { status: 400 });
    }

    const row = { segments, segment_count: segments.length };
    if (Array.isArray(variants)) row.variants = variants;

    const { data, error } = await supabaseAdmin().from('trails').update(row).eq('id', id).select('id');
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!data.length) return NextResponse.json({ error: 'no row updated' }, { status: 404 });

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

    return NextResponse.json({ ok: true, elevation });
}
