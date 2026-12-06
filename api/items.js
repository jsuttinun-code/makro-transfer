const L = require('./_lib');
const GROUP = 12; // buckets per Redis call (keeps each request small)

module.exports = L.wrap(async (req, res) => {
  if (req.method === 'GET') {
    if (req.query.vers) {
      const flat = await L.cmd(['HGETALL', 'items:ver']);
      const vers = {};
      for (let i = 0; i < flat.length; i += 2) vers[flat[i]] = flat[i + 1];
      return res.status(200).json({ vers });
    }
    if (req.query.hist) { // price history of one item (anyone may read)
      const raw = await L.cmd(['HGET', 'phist', String(req.query.hist)]);
      return res.status(200).json({ history: raw ? JSON.parse(raw) : [] });
    }
    if (req.query.histall) { // whole price history for backups (admin)
      if (!L.isAdmin(req)) return res.status(401).json({ error: 'ต้องใช้รหัสผ่านผู้ดูแล' });
      const flat = await L.cmd(['HGETALL', 'phist']);
      const phist = {};
      for (let i = 0; i < flat.length; i += 2) { try { phist[flat[i]] = JSON.parse(flat[i + 1]); } catch (e) { /* skip */ } }
      return res.status(200).json({ phist });
    }
    const bs = String(req.query.b || '').split(',').filter(x => /^b\d+$/.test(x)).slice(0, GROUP);
    const buckets = {};
    if (bs.length) {
      const vals = await L.cmd(['HMGET', 'items', ...bs]);
      bs.forEach((b, i) => { buckets[b] = vals[i] ? JSON.parse(vals[i]) : {}; });
    }
    return res.status(200).json({ buckets });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!L.isAdmin(req)) return res.status(401).json({ error: 'ต้องใช้รหัสผ่านผู้ดูแล' });

  const { upserts = [], deletes = [], mode, audit: auditEntry } = req.body || {};
  const actor = L.actorOf(req);
  const nowIso = new Date().toISOString();
  const byBucket = {};
  const slot = (no) => (byBucket['b' + L.bucketOf(no)] = byBucket['b' + L.bucketOf(no)] || { up: [], del: [] });
  upserts.forEach(it => { if (it && it.itemNo) slot(it.itemNo).up.push(it); });
  deletes.forEach(no => slot(no).del.push(String(no)));

  const names = Object.keys(byBucket);
  let changed = 0;
  for (let i = 0; i < names.length; i += GROUP) {
    const grp = names.slice(i, i + GROUP);
    const cur = await L.cmd(['HMGET', 'items', ...grp]);
    const hsetItems = ['HSET', 'items'], hsetVers = ['HSET', 'items:ver'];
    const stamp = Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    const priceChanges = [];
    grp.forEach((b, idx) => {
      const obj = cur[idx] ? JSON.parse(cur[idx]) : {};
      let dirty = false;
      byBucket[b].up.forEach(it => {
        const k = String(it.itemNo);
        if (mode === 'ignore' && obj[k]) return;
        const nv = [it.dept, it.desc || '', it.uom || 'units', it.price];
        if (!obj[k] || JSON.stringify(obj[k]) !== JSON.stringify(nv)) {
          if (obj[k] && Number(obj[k][3]) !== Number(nv[3])) priceChanges.push([k, Number(obj[k][3]), Number(nv[3])]);
          obj[k] = nv; dirty = true; changed++;
        }
      });
      byBucket[b].del.forEach(k => { if (obj[k]) { delete obj[k]; dirty = true; changed++; } });
      if (dirty) { hsetItems.push(b, JSON.stringify(obj)); hsetVers.push(b, stamp); }
    });
    if (hsetItems.length > 2) { await L.cmd(hsetItems); await L.cmd(hsetVers); }
    if (priceChanges.length) { // keep the last 50 price changes per item
      const keys = priceChanges.map(c => c[0]);
      const oldH = await L.cmd(['HMGET', 'phist', ...keys]);
      const hs = ['HSET', 'phist'];
      keys.forEach((k, idx) => {
        const arr = oldH[idx] ? JSON.parse(oldH[idx]) : [];
        arr.push([nowIso, priceChanges[idx][1], priceChanges[idx][2], actor]);
        hs.push(k, JSON.stringify(arr.slice(-50)));
      });
      await L.cmd(hs);
    }
  }
  if (changed) await L.cmd(['INCR', 'meta:ver']); // bump last so readers never see a version without its data
  if (auditEntry && auditEntry.action) await L.audit(req, auditEntry);
  res.status(200).json({ ok: true, changed });
});
