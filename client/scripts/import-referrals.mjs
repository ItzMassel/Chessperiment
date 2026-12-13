// One-off import of past survey answers (exported from Resend) into public.referral_responses.
// Dry run by default; pass --apply to write. Safe to re-run: rows already present are skipped.
//   node --env-file=.env.local scripts/import-referrals.mjs [csvPath] [--apply]
// --apply creates the table first if it does not exist yet (same definition as db/schema.ts).
import fs from 'node:fs';
import postgres from 'postgres';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const csvPath = args.find((a) => !a.startsWith('--')) ?? '../Claude outputs/resend_referral_responses.csv';

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x !== '')) rows.push(row); row = []; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

const [header, ...data] = parseCsv(fs.readFileSync(csvPath, 'utf8').replace(/^﻿/, ''));
if (header.join() !== 'date_utc,category,answer') throw new Error('Unexpected CSV header: ' + header.join());

const items = data.map(([date, , answer]) => {
  const m = /^Other:\s*([\s\S]*)$/.exec(answer);
  const source = m ? 'Other' : answer;
  const detail = m ? (m[1].trim().slice(0, 500) || null) : null;
  const createdAt = new Date(date);
  if (isNaN(createdAt)) throw new Error('Bad date: ' + date);
  return { source, detail, createdAt };
});

const counts = {};
for (const i of items) counts[i.source] = (counts[i.source] ?? 0) + 1;
console.log(`${items.length} rows parsed from ${csvPath}`); console.table(counts);
if (!apply) { console.log('Dry run. Re-run with --apply to insert.'); process.exit(0); }

const dbUrl = process.env.SUPABASE_DB_URL;
// No TLS for localhost (e.g. an SSH tunnel); the app's own db/index.ts still uses ssl: 'require'.
const sql = postgres(dbUrl, { prepare: false, ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(dbUrl) ? false : 'require' });
try {
  await sql`create table if not exists referral_responses (
    id uuid primary key default gen_random_uuid(),
    source text not null,
    detail text,
    created_at timestamptz not null default now()
  )`;
  await sql`alter table referral_responses enable row level security`;
  const have = new Set((await sql`select created_at, source, detail from referral_responses`)
    .map((r) => `${r.created_at.toISOString()}|${r.source}|${r.detail ?? ''}`));
  const fresh = items.filter((i) => !have.has(`${i.createdAt.toISOString()}|${i.source}|${i.detail ?? ''}`));
  for (let k = 0; k < fresh.length; k += 200) {
    await sql`insert into referral_responses ${sql(fresh.slice(k, k + 200).map((i) => ({ source: i.source, detail: i.detail, created_at: i.createdAt })))}`;
  }
  console.log(`Inserted ${fresh.length}, skipped ${items.length - fresh.length} already present.`);
} finally { await sql.end(); }
