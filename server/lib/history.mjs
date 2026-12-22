// Owner-only inventory of the current D1 database. One SELECT, no remote calls.
// Check the storage layout without returning any customer details or file contents.
import { ID_RE, json, publicView, orders } from './shared.mjs';
import { CHUNK } from './store.mjs';

export async function historyCheck(input) {
  const codes = [...new Set(String(input ?? '').trim().toUpperCase().split(/[\s,]+/).filter(Boolean))];
  if (codes.length > 50 || codes.some(id => !ID_RE.test(id))) {
    return json({error:'Enter up to 50 complete order codes, separated by commas or spaces.'}, 400);
  }
  const filter = codes.length ? 'WHERE ids.id IN (' + codes.map(() => '?').join(',') + ')' : '';
  const sql = `
    WITH chunks AS (
      SELECT substr(k,1,instr(k,'#')-1) AS id,
        count(*) AS total, count(DISTINCT CAST(substr(k,instr(k,'#')+1) AS INTEGER)) AS numbered,
        min(CAST(substr(k,instr(k,'#')+1) AS INTEGER)) AS firstPart,
        max(CAST(substr(k,instr(k,'#')+1) AS INTEGER)) AS lastPart,
        sum(CASE WHEN t='b' AND length(b)>0 AND k=printf('%s#%d',substr(k,1,instr(k,'#')-1),
          CAST(substr(k,instr(k,'#')+1) AS INTEGER)) THEN 0 ELSE 1 END) AS bad
      FROM kv WHERE s='lozey-songs#parts' GROUP BY id
    ), ids AS (
      SELECT k AS id FROM kv WHERE s IN ('lozey-orders','lozey-shots','lozey-songs')
      UNION SELECT id FROM chunks
    )
    SELECT ids.id, o.k IS NOT NULL AS present, json_extract(o.v,'$.id') AS recorded,
      json_extract(o.v,'$.status') AS status, json_extract(o.v,'$.test') AS test,
      json_extract(o.v,'$.price') AS price, json_extract(o.v,'$.hasAudio') AS hasAudio,
      json_extract(o.v,'$.imported') IS NOT NULL AS imported,
      length(json_extract(o.v,'$.edit'))>0 AS editable,
      json_extract(o.v,'$.memberId') IS NOT NULL AND m.k IS NULL AS lostMember,
      p.v LIKE 'data:image/%;base64,_%' AS proof,
      a.k IS NOT NULL OR c.id IS NOT NULL AS files,
      a.t='b' AND ((a.n=0 AND length(a.b)>0 AND c.id IS NULL)
        OR (a.n>0 AND a.n=c.total AND c.numbered=a.n AND c.firstPart=0
          AND c.lastPart=a.n-1 AND c.bad=0)) AS audio
    FROM ids LEFT JOIN kv o ON o.s='lozey-orders' AND o.k=ids.id
      LEFT JOIN kv p ON p.s='lozey-shots' AND p.k=ids.id
      LEFT JOIN kv a ON a.s='lozey-songs' AND a.k=ids.id
      LEFT JOIN kv m ON m.s='lozey-members' AND m.k=json_extract(o.v,'$.memberId')
      LEFT JOIN chunks c ON c.id=ids.id
    ${filter} ORDER BY ids.id`;
  const stmt = globalThis.__LOZEY_DB.prepare(sql);
  const {results} = await (codes.length ? stmt.bind(...codes) : stmt).all();
  const rows = new Map(results.map(row => [row.id,row]));
  const report = {orders:0, tests:0, ready:0, recordings:0, proofs:0, imported:0, flagged:0, details:[]};
  for (const id of codes.length ? codes : rows.keys()) {
    const row = rows.get(id);
    const issues = [];
    if (!row?.present) {
      issues.push(row ? 'Files without an order' : 'Order missing');
    } else {
      if (row.test) report.tests++;
      else {
        report.orders++;
        if (row.proof) report.proofs++;
        if (row.imported) report.imported++;
        if (row.status === 'ready') report.ready++;
        if (row.status === 'ready' && row.audio) report.recordings++;
        if (row.price !== 0 && !row.proof) issues.push('Check payment proof');
        if (!row.editable) issues.push('Buyer edit key missing');
        if (row.lostMember) issues.push('Member record missing');
        if (row.imported) issues.push('Compare with original private records');
      }
      if (row.recorded !== id) issues.push('Order code mismatch');
      if (row.status === 'ready' && !(row.hasAudio || row.imported)) issues.push('Song link missing');
      if ((row.status === 'ready' || row.hasAudio || row.files) && !row.audio) issues.push('Audio missing or incomplete');
      if (row.status !== 'ready' && row.files) issues.push('Audio on an unfinished order');
    }
    if (issues.length) report.flagged++;
    if ((codes.length || issues.length) && report.details.length < 50) {
      report.details.push({id, status:row?.test ? 'test' : row?.status || 'missing', issues});
    }
  }
  return Response.json(report, {headers:{'cache-control':'private, no-store'}});
}

// The Pages API only exposes the public card. Never invent payment, membership,
// refund or owner credentials. Keep this separate from a full database migration.
const OLD = 'https://lozey.pages.dev';
async function getRecording(id) {
  const opts = {redirect:'error', signal:AbortSignal.timeout(15000)};
  const r = await fetch(OLD + '/api/orders?id=' + id, opts);
  if (!r.ok) return;
  const o = await r.json();
  if (o?.id !== id || o.status !== 'ready' || !o.audio ||
      !['name','title','lyrics','occ'].every(k => typeof o[k] === 'string')) return;
  const sound = await fetch(OLD + '/api/audio?id=' + id, opts);
  if (sound.status !== 200 || !/^audio\/(mpeg|mp3|wav)\b/i.test(sound.headers.get('content-type') || '')) return;
  const max = 10 * 1024 * 1024, size = Number(sound.headers.get('content-length'));
  if (size > max) return;
  const data = new Uint8Array(await sound.arrayBuffer());
  if (data.length < 1024 || data.length > max || (size && size !== data.length)) return;
  const tag = String.fromCharCode(...data.slice(0,4));
  if (!tag.startsWith('ID3') && !(data[0] === 255 && (data[1] & 224) === 224) &&
      !(tag === 'RIFF' && String.fromCharCode(...data.slice(8,12)) === 'WAVE')) return;
  const card = publicView(o);
  delete card.audio;
  delete card.refundState;
  return {card, data};
}

// One D1 transaction per recording. Never overwrite a concurrent checkout or
// attach a public card to an orphan payment, recording or leftover song part.
export async function insertRecording(card, data) {
  const db = globalThis.__LOZEY_DB, now = Date.now(), id = card.id;
  const marker = crypto.randomUUID();
  const value = JSON.stringify({...card, imported:'old site', importedAt:now, importMarker:marker,
    hasAudio:true, counted:true});
  const writes = [db.prepare(`INSERT OR IGNORE INTO kv(s,k,t,v,at)
    SELECT 'lozey-orders',?,'j',?,? WHERE NOT EXISTS (
      SELECT 1 FROM kv WHERE (s IN ('lozey-songs','lozey-shots') AND k=?)
        OR (s='lozey-songs#parts' AND k LIKE ?))`).bind(id,value,now,id,id+'#%')];
  function add(store, key, bytes, count) {
    writes.push(db.prepare(`INSERT INTO kv(s,k,t,b,n,at)
      SELECT ?,?,'b',?,?,? WHERE EXISTS (SELECT 1 FROM kv
        WHERE s='lozey-orders' AND k=? AND json_extract(v,'$.importMarker')=?)`)
      .bind(store,key,bytes,count,now,id,marker));
  }
  const parts = data.length > CHUNK ? Math.ceil(data.length / CHUNK) : 0;
  for (let i=0;i<parts;i++) add('lozey-songs#parts',id+'#'+i,data.slice(i*CHUNK,(i+1)*CHUNK),0);
  add('lozey-songs',id,parts ? null : data,parts);
  const [insert] = await db.batch(writes);
  return insert.meta.changes === 1;
}

export async function recoverSongs(input) {
  const ids = [...new Set(String(input ?? '').trim().toUpperCase().split(/[\s,]+/).filter(Boolean))];
  if (!ids.length || ids.length > 10 || ids.some(id => !ID_RE.test(id))) {
    return json({error:'Use 1 to 10 complete order codes separated by spaces or commas.'},400);
  }
  const done = [], skipped = [], missing = [];
  for (const id of ids) {
    if (await orders().get(id)) { skipped.push(id); continue; }
    const item = await getRecording(id).catch(() => null);
    if (!item) { missing.push(id); continue; }
    if (await insertRecording(item.card,item.data)) done.push(id);
    else skipped.push(id);
  }
  return json({done,skipped,missing});
}
