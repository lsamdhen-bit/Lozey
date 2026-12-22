// Storage on Cloudflare D1, with the same small API the code used on Netlify Blobs:
//   getStore({name}).get(key, {type:'json'|'arrayBuffer'}), .set, .setJSON, .delete, .list({prefix}) -> {blobs:[{key}]}
// One table: kv(s = store name, k = key, t = 'j' text or 'b' bytes, v = text, b = bytes, n = chunk count).
// Big files (songs) are split into 900 KB chunks in store "<name>#parts", because a D1 row holds at most 2 MB.
export const CHUNK = 900 * 1024;
let ready = null;
const db = () => {
  const d = globalThis.__LOZEY_DB;
  if (!d) throw new Error('No database. In Cloudflare, bind a D1 database named DB to this project.');
  return d;
};
async function init() {
  if (!ready) ready = db().prepare('CREATE TABLE IF NOT EXISTS kv (s TEXT NOT NULL, k TEXT NOT NULL, t TEXT NOT NULL, v TEXT, b BLOB, n INTEGER DEFAULT 0, at INTEGER, PRIMARY KEY (s, k))').run().catch(e => { ready = null; throw e; });
  return ready;
}
const bytes = x => x instanceof Uint8Array ? x : x instanceof ArrayBuffer ? new Uint8Array(x) : ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : Array.isArray(x) ? Uint8Array.from(x) : null;

export function getStore(opts) {
  const s = typeof opts === 'string' ? opts : opts.name, parts = s + '#parts';
  const put = (store, k, t, v, b, n) => db().prepare('INSERT INTO kv (s, k, t, v, b, n, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT (s, k) DO UPDATE SET t = ?3, v = ?4, b = ?5, n = ?6, at = ?7')
    .bind(store, k, t, v, b, n, Date.now()).run();
  const dropParts = k => db().prepare('DELETE FROM kv WHERE s = ?1 AND k LIKE ?2').bind(parts, k + '#%').run();
  return {
    async entriesJSON() {
      await init();
      const rows = await db().prepare("SELECT k,v FROM kv WHERE s=? AND t='j' AND v IS NOT NULL").bind(s).all();
      return rows.results.map(({k,v}) => [k, JSON.parse(v)]);
    },
    async compareJSON(k, before, value) {
      await init();
      const now=Date.now(), v=JSON.stringify(value);
      const result=before===null
        ? await db().prepare("INSERT OR IGNORE INTO kv(s,k,t,v,at) VALUES(?,?,'j',?,?)").bind(s,k,v,now).run()
        : await db().prepare("UPDATE kv SET v=?,at=? WHERE s=? AND k=? AND v=?").bind(v,now,s,k,before).run();
      return result.meta.changes===1;
    },
    async get(k, o = {}) {
      await init();
      const r = await db().prepare('SELECT t, v, b, n FROM kv WHERE s = ?1 AND k = ?2').bind(s, k).first();
      if (!r) return null;
      if (r.t === 'j') return o.type === 'json' ? JSON.parse(r.v) : o.type === 'arrayBuffer' ? new TextEncoder().encode(r.v).buffer : r.v;
      let u;
      if (r.n > 0) {
        const rs = (await db().prepare('SELECT k, b FROM kv WHERE s = ?1 AND k LIKE ?2').bind(parts, k + '#%').all()).results
          .sort((a, b) => +a.k.split('#').pop() - +b.k.split('#').pop()).map(x => bytes(x.b));
        u = new Uint8Array(rs.reduce((a, x) => a + x.length, 0)); let off = 0; for (const x of rs) { u.set(x, off); off += x.length; }
      } else u = bytes(r.b) || new Uint8Array();
      if (o.type === 'arrayBuffer') return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);
      const txt = new TextDecoder().decode(u);
      return o.type === 'json' ? JSON.parse(txt) : txt;
    },
    async set(k, val) {
      await init();
      if (typeof val === 'string') { await dropParts(k); return put(s, k, 'j', val, null, 0); }
      const u = bytes(val); if (!u) throw new Error('store.set: unsupported value');
      await dropParts(k);
      if (u.length <= CHUNK) return put(s, k, 'b', null, u, 0);
      let i = 0;
      for (let off = 0; off < u.length; off += CHUNK, i++) await put(parts, `${k}#${i}`, 'b', null, u.slice(off, off + CHUNK), 0);
      return put(s, k, 'b', null, null, i);
    },
    async setJSON(k, v) { await init(); await dropParts(k); return put(s, k, 'j', JSON.stringify(v), null, 0); },
    async delete(k) { await init(); await dropParts(k); return db().prepare('DELETE FROM kv WHERE s = ?1 AND k = ?2').bind(s, k).run(); },
    async list(o = {}) {
      await init();
      const p = String(o.prefix || '').replace(/[\\%_]/g, c => '\\' + c);
      const rs = (await db().prepare("SELECT k FROM kv WHERE s = ?1 AND k LIKE ?2 ESCAPE '\\' ORDER BY k").bind(s, p + '%').all()).results;
      return { blobs: rs.map(r => ({ key: r.k })) };
    },
  };
}
