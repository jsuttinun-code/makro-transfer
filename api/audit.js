const L = require('./_lib');
// GET  /api/audit?limit=200&offset=0   newest first (anyone may read)
// GET  /api/audit?all=1                 whole log for backups (admin)
// POST /api/audit {action,target,detail} summary entries written by the app (admin)
module.exports = L.wrap(async (req, res) => {
  if (req.method === 'GET') {
    const all = req.query.all === '1';
    if (all && !L.isAdmin(req)) return res.status(401).json({ error: 'ต้องใช้รหัสผ่านผู้ดูแล' });
    const total = Number(await L.cmd(['LLEN', 'audit'])) || 0;
    const limit = all ? 10000 : Math.min(Math.max(parseInt(req.query.limit || '200', 10) || 200, 1), 500);
    const offset = all ? 0 : Math.max(parseInt(req.query.offset || '0', 10) || 0, 0);
    const end = total - 1 - offset;
    if (end < 0) return res.status(200).json({ entries: [], total });
    const start = Math.max(0, end - limit + 1);
    const rows = await L.cmd(['LRANGE', 'audit', start, end]);
    const entries = rows.map(r => { try { return JSON.parse(r); } catch (e) { return null; } }).filter(Boolean).reverse();
    return res.status(200).json({ entries, total });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!L.isAdmin(req)) return res.status(401).json({ error: 'ต้องใช้รหัสผ่านผู้ดูแล' });
  const b = req.body || {};
  if (!b.action) return res.status(400).json({ error: 'missing action' });
  await L.audit(req, b);
  res.status(200).json({ ok: true });
});
