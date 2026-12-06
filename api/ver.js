const L = require('./_lib');
module.exports = L.wrap(async (req, res) => {
  const v = await L.cmd(['GET', 'meta:ver']);
  res.status(200).json({ ver: Number(v) || 0 });
});
