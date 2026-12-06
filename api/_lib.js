// Shared helpers for the Vercel serverless API (no npm dependencies).
// Storage: Upstash Redis via its REST API. The Vercel Marketplace "Upstash Redis" integration
// injects KV_REST_API_URL / KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL / _TOKEN).
const crypto = require('crypto');

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const NUM_BUCKETS = 256;

const configured = () => !!(REDIS_URL && REDIS_TOKEN);

async function cmd(args) {
  const res = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args)
  });
  const j = await res.json();
  if (j.error) throw new Error('redis: ' + j.error);
  return j.result;
}

async function pipeline(cmds) {
  const res = await fetch(REDIS_URL.replace(/\/+$/, '') + '/pipeline', {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds)
  });
  const arr = await res.json();
  if (!Array.isArray(arr)) throw new Error('redis pipeline failed');
  return arr.map(x => { if (x.error) throw new Error('redis: ' + x.error); return x.result; });
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
const adminPassword = () => process.env.ADMIN_PASSWORD || '1010';
function readPassword(req) {
  const raw = req.headers['x-admin-password'] || '';
  try { return decodeURIComponent(raw); } catch (e) { return raw; }
}
const isAdmin = (req) => safeEqual(readPassword(req), adminPassword());

// ---- who did what (self-declared name sent in the x-actor header) ----
function actorOf(req) {
  try { return (decodeURIComponent(req.headers['x-actor'] || '') || 'ผู้ใช้งาน').slice(0, 60); }
  catch (e) { return 'ผู้ใช้งาน'; }
}
async function audit(req, entry) {
  const rec = {
    at: new Date().toISOString(),
    actor: actorOf(req),
    action: String(entry.action || '').slice(0, 80),
    target: String(entry.target || '').slice(0, 80),
    detail: String(entry.detail || '').slice(0, 400)
  };
  try { await pipeline([['RPUSH', 'audit', JSON.stringify(rec)], ['LTRIM', 'audit', -10000, -1]]); }
  catch (e) { console.error('audit failed', e.message); }
}

function bucketOf(itemNo) {
  let h = 0;
  const s = String(itemNo);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % NUM_BUCKETS;
}

// Atomic: (optionally refuse if exists) + HSET + bump global version + record change
const DOC_SET_LUA = `
if ARGV[3] == 'new' and redis.call('HEXISTS', KEYS[1], ARGV[1]) == 1 then return -1 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
local v = redis.call('INCR', KEYS[3])
redis.call('ZADD', KEYS[2], v, ARGV[1])
return v`;
const docSetCmd = (docNo, json, mode) => ['EVAL', DOC_SET_LUA, 3, 'docs', 'docs:chg', 'meta:ver', docNo, json, mode];

function wrap(fn) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!configured()) return res.status(503).json({ error: 'Redis ยังไม่ได้เชื่อมต่อกับโปรเจกต์นี้' });
      await fn(req, res);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: String(e.message || e).slice(0, 200) });
    }
  };
}

module.exports = { configured, cmd, pipeline, isAdmin, adminPassword, safeEqual, actorOf, audit, bucketOf, NUM_BUCKETS, docSetCmd, wrap };
