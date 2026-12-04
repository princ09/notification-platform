import http from 'node:http';
import { Platform } from './docs/engine.js';
const p = new Platform();
const seedT = { category: 'orders', subject: 'Order {{id}} shipped', body: 'Hi {{name}}, order {{id}} is on its way.' };
p.setTemplate('order-shipped', seedT);
p.setTemplate('weekly-news', { category: 'weekly-news', subject: 'News: {{title}}', body: '{{title}}' });
p.setTemplate('otp', { category: 'security', urgent: true, subject: 'Your code is {{code}}', body: 'Code {{code}}. Do not share it.' });
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,PUT,OPTIONS', 'access-control-allow-headers': 'content-type' };
const send = (res, c, o) => { res.writeHead(c, { 'content-type': 'application/json', ...CORS }); res.end(JSON.stringify(o)); };
const pub = u => ({ ...u, opens: u.opens, sentToday: undefined, bestHour: p.bestHour(u) });
export const handler = (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  const run = fn => { let d = '', n = 0; req.on('data', c => { n += c.length; if (n > 20000) req.destroy(); else d += c; }); req.on('end', () => { try { send(res, 200, fn(JSON.parse(d || '{}'))); } catch (e) { send(res, 400, { error: e.message }); } }); };
  if (u.pathname === '/health') return send(res, 200, { ok: true });
  if (u.pathname === '/templates' && req.method === 'GET') return send(res, 200, p.templates);
  if (u.pathname === '/templates' && req.method === 'POST') return run(b => { if (Object.keys(p.templates).length > 50) throw new Error('template limit'); p.setTemplate(String(b.id).slice(0, 30), b.template); return { ok: true }; });
  if (u.pathname.startsWith('/users/') && req.method === 'PUT') return run(b => pub(p.setPrefs(u.pathname.slice(7).slice(0, 30), b)));
  if (u.pathname.startsWith('/users/')) return send(res, 200, pub(p.user(u.pathname.slice(7).slice(0, 30))));
  if (u.pathname === '/notify' && req.method === 'POST') return run(b => { if (p.outbox.length + p.queue.length > 3000) throw new Error('demo store full'); return p.notify({ ...b, at: b.at ?? Date.now() }); });
  if (u.pathname === '/open' && req.method === 'POST') return run(b => { p.recordOpen(b.userId, b.at ?? Date.now()); return { ok: true }; });
  if (u.pathname === '/tick' && req.method === 'POST') return run(b => ({ released: p.tick(b.now ?? Date.now()) }));
  if (u.pathname === '/outbox') return send(res, 200, { outbox: p.outbox.slice(-100), queue: p.queue.slice(-100), suppressed: p.suppressed.slice(-100) });
  send(res, 404, { error: 'not found' });
};
if (process.argv[1] === new URL(import.meta.url).pathname) http.createServer(handler).listen(process.env.PORT || 3000, () => console.log('listening'));
