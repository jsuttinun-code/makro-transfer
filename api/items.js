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

  const { upserts = [], deletes = [], mode } = req.body || {};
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
    grp.forEach((b, idx) => {
      const obj = cur[idx] ? JSON.parse(cur[idx]) : {};
      let dirty = false;
      byBucket[b].up.forEach(it => {
        const k = String(it.itemNo);
        if (mode === 'ignore' && obj[k]) return;
        const nv = [it.dept, it.desc || '', it.uom || 'units', it.price];
        if (!obj[k] || JSON.stringify(obj[k]) !== JSON.stringify(nv)) { obj[k] = nv; dirty = true; changed++; }
      });
      byBucket[b].del.forEach(k => { if (obj[k]) { delete obj[k]; dirty = true; changed++; } });
      if (dirty) { hsetItems.push(b, JSON.stringify(obj)); hsetVers.push(b, stamp); }
    });
    if (hsetItems.length > 2) { await L.cmd(hsetItems); await L.cmd(hsetVers); }
  }
  if (changed) await L.cmd(['INCR', 'meta:ver']); // bump last so readers never see a version without its data
  res.status(200).json({ ok: true, changed });
});
