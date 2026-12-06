const L = require('./_lib');
const LIMIT = 300;

module.exports = L.wrap(async (req, res) => {
  if (req.method === 'GET') {
    const since = Number(req.query.since || 0) || 0;
    const z = await L.cmd(['ZRANGEBYSCORE', 'docs:chg', '(' + since, '+inf', 'WITHSCORES', 'LIMIT', 0, LIMIT]);
    const nos = [], scores = [];
    for (let i = 0; i < z.length; i += 2) { nos.push(z[i]); scores.push(Number(z[i + 1])); }
    let docs = [];
    if (nos.length) {
      const vals = await L.cmd(['HMGET', 'docs', ...nos]);
      docs = nos.map((n, i) => (vals[i] ? { docNo: n, data: JSON.parse(vals[i]) } : null)).filter(Boolean);
    }
    return res.status(200).json({ docs, max: scores.length ? scores[scores.length - 1] : since, more: nos.length === LIMIT });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });

  const body = req.body || {};

  // One-time migration: insert only documents that do not exist yet
  if (body.mode === 'import' && Array.isArray(body.docs)) {
    if (!L.isAdmin(req)) return res.status(401).json({ error: 'ต้องใช้รหัสผ่านผู้ดูแล' });
    const cmds = body.docs.filter(d => d && d.docNo).map(d => L.docSetCmd(String(d.docNo), JSON.stringify(d), 'new'));
    const out = cmds.length ? await L.pipeline(cmds) : [];
    const added = out.filter(v => v !== -1).length;
    if (added) await L.audit(req, { action: 'ย้ายข้อมูลใบเบิกขึ้นระบบกลาง', target: '', detail: `เพิ่ม ${added} ใบ` });
    return res.status(200).json({ ok: true, added });
  }

  // Restore from a backup file: overwrite these documents (admin)
  if (body.mode === 'restore' && Array.isArray(body.docs)) {
    if (!L.isAdmin(req)) return res.status(401).json({ error: 'ต้องใช้รหัสผ่านผู้ดูแล' });
    const cmds = body.docs.filter(d => d && d.docNo).map(d => L.docSetCmd(String(d.docNo), JSON.stringify(d), 'set'));
    if (cmds.length) await L.pipeline(cmds);
    return res.status(200).json({ ok: true, restored: cmds.length });
  }

  const doc = body.doc;
  if (!doc || !doc.docNo) return res.status(400).json({ error: 'missing doc' });

  if (body.mode === 'new') {
    // Allocate a number atomically; if taken, move to the next free number of the same month
    const prefix = String(body.prefix || '');
    if (!/^\d{4,8}$/.test(prefix) || !String(doc.docNo).startsWith(prefix)) return res.status(400).json({ error: 'bad prefix' });
    const asked = String(doc.docNo);
    let no = asked;
    for (let attempt = 0; attempt < 12; attempt++) {
      doc.docNo = no;
      const r = await L.cmd(L.docSetCmd(no, JSON.stringify(doc), 'new'));
      if (r !== -1) {
        const tot = (doc.items || []).reduce((a, i) => a + (Number(i.total) || 0), 0);
        await L.audit(req, { action: 'สร้างใบเบิก', target: no, detail: `${doc.dept || ''} • ${(doc.items || []).length} รายการ • ฿${tot.toFixed(2)}${no !== asked ? ` • เลขเดิม ${asked} ถูกใช้แล้ว` : ''}` });
        return res.status(200).json({ ok: true, doc, renumbered: no !== asked });
      }
      const keys = await L.cmd(['HKEYS', 'docs']);
      let max = parseInt(no.slice(prefix.length), 10) || 0;
      keys.forEach(k => {
        if (String(k).startsWith(prefix)) {
          const n = parseInt(String(k).slice(prefix.length), 10);
          if (!isNaN(n) && n > max) max = n;
        }
      });
      no = prefix + String(max + 1).padStart(2, '0');
    }
    return res.status(409).json({ error: 'ออกเลขที่ไม่สำเร็จ (ชนกันหลายครั้ง)' });
  }

  // update: changing status (Pending/Adjusted/Void/restore) needs the admin password
  const existingRaw = await L.cmd(['HGET', 'docs', String(doc.docNo)]);
  let entry = null;
  if (existingRaw) {
    const ex = JSON.parse(existingRaw);
    if ((ex.status !== doc.status || ex.status === 'Void') && !L.isAdmin(req)) {
      return res.status(401).json({ error: 'ต้องใช้รหัสผ่านผู้ดูแล' });
    }
    if (JSON.stringify(ex) === JSON.stringify(doc)) return res.status(200).json({ ok: true, unchanged: true });
    if (ex.status !== doc.status) {
      if (doc.status === 'Void') entry = { action: 'ยกเลิกใบเบิก (Void)', detail: doc.voidReason || '' };
      else if (ex.status === 'Void') entry = { action: 'กู้คืนใบเบิก', detail: `กลับเป็น ${doc.status}` };
      else entry = { action: 'เปลี่ยนสถานะใบเบิก', detail: `${ex.status} → ${doc.status}` };
    } else if ((doc.printCount || 0) > (ex.printCount || 0)) {
      entry = { action: 'พิมพ์ใบเบิก', detail: `ครั้งที่ ${doc.printCount}` };
    } else {
      const tot = (doc.items || []).reduce((a, i) => a + (Number(i.total) || 0), 0);
      entry = { action: 'แก้ไขใบเบิก', detail: `${(doc.items || []).length} รายการ • ฿${tot.toFixed(2)}` };
    }
  } else {
    entry = { action: 'บันทึกใบเบิก', detail: '' };
  }
  await L.cmd(L.docSetCmd(String(doc.docNo), JSON.stringify(doc), 'set'));
  if (entry) await L.audit(req, { ...entry, target: doc.docNo });
  res.status(200).json({ ok: true });
});
