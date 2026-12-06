const L = require('./_lib');
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!L.configured()) return res.status(200).json({ ok: true, redis: false, defaultPassword: !process.env.ADMIN_PASSWORD });
  try {
    await L.cmd(['PING']);
    res.status(200).json({ ok: true, redis: true, defaultPassword: !process.env.ADMIN_PASSWORD });
  } catch (e) {
    res.status(200).json({ ok: true, redis: false, error: String(e.message).slice(0, 120) });
  }
};
