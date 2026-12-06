const L = require('./_lib');
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  const pw = (req.body && req.body.password) || '';
  if (L.safeEqual(pw, L.adminPassword())) return res.status(200).json({ ok: true });
  await new Promise(r => setTimeout(r, 400)); // slow down guessing
  res.status(401).json({ ok: false, error: 'รหัสผ่านไม่ถูกต้อง' });
};
