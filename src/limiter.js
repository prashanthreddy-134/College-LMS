'use strict';
// Login throttle: 5 failures per username and 30 per IP in a 15-minute window.
// Single process only. Use a shared store (e.g. Redis) when running more than one server.
const WINDOW = 15 * 60 * 1000;
const MAX = { u: 5, ip: 30 };
const MAX_KEYS = 20000;
const hits = new Map();

const max = key => MAX[key.split(':')[0]] || 5;
function live(key) {
  const h = hits.get(key);
  if (!h) return null;
  if (Date.now() - h.first > WINDOW) { hits.delete(key); return null; }
  return h;
}
function sweep() {
  const now = Date.now();
  for (const [k, v] of hits) if (now - v.first > WINDOW) hits.delete(k);
}
module.exports = {
  blocked: key => { const h = live(key); return !!h && h.count >= max(key); },
  fail: key => {
    const h = live(key) || { count: 0, first: Date.now() };
    h.count++;
    hits.set(key, h);
    if (hits.size > MAX_KEYS) sweep(); // bounds memory under username-spraying attacks
  },
  clear: key => hits.delete(key),
};
