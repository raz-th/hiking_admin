import { Suspense } from 'react';
import Link from 'next/link';
import { supabaseAdmin } from '../lib/supabaseAdmin';
import './overview.css';
import { connection } from 'next/server';

const DAY = 864e5;
const WEEKDAYS = ['D', 'L', 'Ma', 'Mi', 'J', 'V', 'S'];

const fmt = (n) => (n == null ? '–' : new Intl.NumberFormat('ro-RO').format(Math.round(n)));

// count rows; returns null if the table doesn't exist yet
async function count(db, table, build = (q) => q) {
  const { count: c, error } = await build(db.from(table).select('*', { count: 'exact', head: true }));
  return error ? null : c;
}

async function loadOverview() {
  await connection(); 
  const db = supabaseAdmin();
  const now = Date.now();
  const weekAgo = new Date(now - 7 * DAY).toISOString();
  const twoWeeksAgo = new Date(now - 14 * DAY).toISOString();
  const monthAgo = new Date(now - 30 * DAY).toISOString();

  const [
    users, newUsers,
    hikesTotal, posts7, reports7,
    trails, featured, noElevation, manualEdits, tracks,
    recentHikes, monthHikes,
  ] = await Promise.all([
    count(db, 'profiles'),
    count(db, 'profiles', (q) => q.gte('created_at', weekAgo)),
    count(db, 'hikes'),
    count(db, 'posts', (q) => q.gte('created_at', weekAgo)),
    count(db, 'reports', (q) => q.gte('created_at', weekAgo)),
    count(db, 'trails'),
    count(db, 'trails', (q) => q.eq('featured', true)),
    count(db, 'trails', (q) => q.is('elevation_gain_m', null)),
    count(db, 'trails', (q) => q.eq('manual_edit', true)),
    count(db, 'running_tracks'),
    db.from('hikes').select('started_at, distance_km').gte('started_at', twoWeeksAgo),
    db.from('hikes').select('trail_id').gte('started_at', monthAgo).not('trail_id', 'is', null),
  ]);

  // 14 days of activity
  const days = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(now - (13 - i) * DAY);
    d.setHours(0, 0, 0, 0);
    return { t: d.getTime(), count: 0, km: 0 };
  });
  let hikesWeek = 0;
  let kmWeek = 0;
  for (const h of recentHikes.data || []) {
    const t = new Date(h.started_at);
    t.setHours(0, 0, 0, 0);
    const day = days.find((d) => d.t === t.getTime());
    if (day) {
      day.count += 1;
      day.km += Number(h.distance_km) || 0;
    }
    if (new Date(h.started_at).getTime() >= now - 7 * DAY) {
      hikesWeek += 1;
      kmWeek += Number(h.distance_km) || 0;
    }
  }

  // most-walked trails (30 days)
  const perTrail = new Map();
  for (const h of monthHikes.data || []) perTrail.set(h.trail_id, (perTrail.get(h.trail_id) || 0) + 1);
  const topIds = [...perTrail.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  let topTrails = [];
  if (topIds.length) {
    const { data } = await db.from('trails').select('id, name').in('id', topIds.map(([id]) => id));
    const names = new Map((data || []).map((t) => [t.id, t.name]));
    topTrails = topIds.map(([id, n]) => ({ id, n, name: names.get(id) || `Traseu ${id}` }));
  }

  return {
    users, newUsers, hikesTotal, hikesWeek, kmWeek, posts7, reports7,
    trails, featured, noElevation, manualEdits, tracks,
    days, topTrails,
    at: now,
  };
}

function Stat({ label, value, note, tone }) {
  return (
    <div className="ov-stat">
      <div className="ov-stat-label">{label}</div>
      <div className={`ov-stat-value${tone ? ` is-${tone}` : ''}`}>{value}</div>
      {note && <div className="ov-stat-note">{note}</div>}
    </div>
  );
}

async function OverviewData() {
  const d = await loadOverview();
  const maxDay = Math.max(1, ...d.days.map((x) => x.count));

  const attention = [
    d.reports7 ? { href: '/rapoarte', text: `${d.reports7} rapoarte noi în ultima săptămână`, tone: 'danger' } : null,
    d.noElevation ? { href: '/trasee', text: `${fmt(d.noElevation)} trasee fără date de altitudine`, tone: 'warn' } : null,
    d.manualEdits ? { href: '/trasee', text: `${fmt(d.manualEdits)} trasee editate manual (protejate la reimport)` } : null,
    d.reports7 === null ? { href: '/rapoarte', text: 'Tabelul de rapoarte nu există încă', tone: 'warn' } : null,
  ].filter(Boolean);

  return (
    <>
      <section className="ov-stats">
        <Stat label="Utilizatori" value={fmt(d.users)} note={d.newUsers ? `+${d.newUsers} săptămâna asta` : 'niciunul nou săptămâna asta'} />
        <Stat label="Activități · 7 zile" value={fmt(d.hikesWeek)} note={`${fmt(d.kmWeek)} km parcurși · ${fmt(d.hikesTotal)} în total`} />
        <Stat label="Postări · 7 zile" value={fmt(d.posts7)} />
        <Stat label="Rapoarte · 7 zile" value={fmt(d.reports7)} tone={d.reports7 ? 'danger' : null} />
      </section>

      <section className="ov-grid">
        <div className="panel ov-chart">
          <div className="ov-panel-head">
            <h2>Activitate</h2>
            <span className="ov-muted">ultimele 14 zile</span>
          </div>
          <div className="ov-bars">
            {d.days.map((day) => {
              const date = new Date(day.t);
              return (
                <div
                  key={day.t}
                  className="ov-bar-col"
                  title={`${date.toLocaleDateString('ro-RO')} · ${day.count} activități · ${Math.round(day.km)} km`}
                >
                  <div className="ov-bar-track">
                    <div
                      className={`ov-bar${day.count ? '' : ' is-empty'}`}
                      style={{ height: `${Math.max(4, (day.count / maxDay) * 100)}%` }}
                    />
                  </div>
                  <span className="ov-bar-label">{WEEKDAYS[date.getDay()]}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="panel ov-attention">
          <div className="ov-panel-head">
            <h2>De verificat</h2>
          </div>
          {attention.length === 0 ? (
            <p className="ov-muted">Nimic de rezolvat acum.</p>
          ) : (
            <ul className="ov-list">
              {attention.map((a) => (
                <li key={a.text}>
                  <Link href={a.href} className={`ov-attn${a.tone ? ` is-${a.tone}` : ''}`}>
                    {a.text}
                    <span aria-hidden>→</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="panel">
          <div className="ov-panel-head">
            <h2>Cele mai parcurse trasee</h2>
            <span className="ov-muted">30 zile</span>
          </div>
          {d.topTrails.length === 0 ? (
            <p className="ov-muted">Încă nu sunt activități pe trasee.</p>
          ) : (
            <ol className="ov-rank">
              {d.topTrails.map((t) => (
                <li key={t.id}>
                  <span className="ov-rank-name">{t.name}</span>
                  <span className="ov-rank-n">{t.n}</span>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="panel">
          <div className="ov-panel-head">
            <h2>Catalog</h2>
          </div>
          <dl className="ov-catalog">
            <div><dt>Trasee</dt><dd>{fmt(d.trails)}</dd></div>
            <div><dt>Recomandate</dt><dd>{fmt(d.featured)}</dd></div>
            <div><dt>Piste de alergare</dt><dd>{fmt(d.tracks)}</dd></div>
          </dl>
        </div>
      </section>

      <p className="ov-foot">
        Actualizat la {new Date(d.at).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' })}
      </p>
    </>
  );
}

function OverviewSkeleton() {
  return (
    <>
      <section className="ov-stats">
        {[0, 1, 2, 3].map((i) => <div key={i} className="ov-stat ov-skel" />)}
      </section>
      <section className="ov-grid">
        {[0, 1, 2, 3].map((i) => <div key={i} className="panel ov-skel ov-skel-tall" />)}
      </section>
    </>
  );
}

export default function OverviewPage() {
  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-sub">Ce se întâmplă în aplicație.</p>
        </div>
      </div>

      <Suspense fallback={<OverviewSkeleton />}>
        <OverviewData />
      </Suspense>
    </>
  );
}