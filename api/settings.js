const L = require('./_lib');
module.exports = L.wrap(async (req, res) => {
  if (req.method === 'GET') {
    const flat = await L.cmd(['HGETALL', 'settings']);
    const values = {};
    for (let i = 0; i < flat.length; i += 2) { try { values[flat[i]] = JSON.parse(flat[i + 1]); } catch (e) { /* skip */ } }
    return res.status(200).json({ values });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!L.isAdmin(req)) return res.status(401).json({ error: 'ต้องใช้รหัสผ่านผู้ดูแล' });
  const { key, value } = req.body || {};
  if (!key || !/^[a-z_]{1,40}$/.test(key)) return res.status(400).json({ error: 'bad key' });
  await L.cmd(['HSET', 'settings', key, JSON.stringify(value)]);
  await L.cmd(['INCR', 'meta:ver']);
  if (key === 'requesters') await L.audit(req, { action: 'แก้ไขรายชื่อผู้ขอเบิก', detail: `${Array.isArray(value) ? value.length : 0} รายชื่อ` });
  else if (key === 'seq_state') await L.audit(req, { action: 'ตั้งเลขรันใบเบิก', detail: JSON.stringify(value).slice(0, 120) });
  res.status(200).json({ ok: true });
});
