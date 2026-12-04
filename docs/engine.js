// Notification platform: templates, per-user preferences, quiet hours, digests, smart send time, rate caps.
const HOUR = 3600e3, DAY = 24 * HOUR;
export const render = (tpl, vars) => String(tpl).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => { if (!(k in vars)) throw new Error(`missing variable "${k}"`); return String(vars[k]); });
export const localHour = (ms, tzMin) => new Date(ms + tzMin * 60e3).getUTCHours();
export class Platform {
  constructor() { this.templates = {}; this.users = {}; this.queue = []; this.outbox = []; this.suppressed = []; this.seen = new Set(); this.nextId = 1; }
  setTemplate(id, t) { // t: {category, urgent?, subject, body, digestLine?}
    for (const f of ['category', 'subject', 'body']) if (!t[f]) throw new Error(`template needs ${f}`);
    render(t.subject, Object.fromEntries([...(t.subject + t.body).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(m => [m[1], ''])));
    this.templates[id] = { digestLine: t.subject, ...t, id };
  }
  user(id) { return this.users[id] || (this.users[id] = { id, tz: 0, channels: { email: true, push: true, sms: false }, optOut: [], quiet: [22, 8], digest: { 'weekly-news': true }, smart: true, opens: new Array(24).fill(0), sentToday: {}, }); }
  setPrefs(id, p) { const u = this.user(id); for (const k of ['tz', 'channels', 'optOut', 'quiet', 'digest', 'smart']) if (p[k] !== undefined) u[k] = p[k]; return u; }
  recordOpen(id, at) { const u = this.user(id); u.opens[localHour(at, u.tz)]++; }
  // best local hour to send: most-opened hour with additive smoothing toward 10:00; falls back to 10 with no data
  bestHour(u) { const total = u.opens.reduce((a, b) => a + b, 0); if (total < 3) return 10; let best = 10, bs = -1; u.opens.forEach((n, h) => { const s = n + (h === 10 ? 0.5 : 0); if (s > bs) { bs = s; best = h; } }); return best; }
  inQuiet(u, at) { const h = localHour(at, u.tz), [s, e] = u.quiet; return s === e ? false : s < e ? h >= s && h < e : h >= s || h < e; }
  nextLocalHour(u, at, hour) { const base = at + u.tz * 60e3; let t = Math.floor(base / DAY) * DAY + hour * HOUR; if (t <= base) t += DAY; return t - u.tz * 60e3; }
  channelFor(u, urgent) { const order = urgent ? ['sms', 'push', 'email'] : ['push', 'email']; return order.find(c => u.channels[c]) || null; }
  notify({ userId, templateId, vars = {}, dedupeKey, at }) {
    const t = this.templates[templateId]; if (!t) throw new Error('unknown template'); const u = this.user(userId);
    if (dedupeKey) { const k = userId + '|' + dedupeKey; if (this.seen.has(k)) return this._sup(userId, templateId, 'duplicate', at); this.seen.add(k); }
    const msg = { subject: render(t.subject, vars), body: render(t.body, vars), line: render(t.digestLine, vars) };
    if (u.optOut.includes(t.category) && !t.urgent) return this._sup(userId, templateId, 'opted out of ' + t.category, at);
    const ch = this.channelFor(u, t.urgent); if (!ch) return this._sup(userId, templateId, 'no enabled channel', at);
    if (!t.urgent && u.digest[t.category]) { this.queue.push({ id: this.nextId++, userId, templateId, category: t.category, line: msg.line, at, kind: 'digest' }); return { status: 'queued-digest' }; }
    if (t.urgent) return this._send(u, ch, msg, templateId, at, 'urgent');
    let when = at, why = 'now';
    if (u.smart) { const h = this.bestHour(u); const nh = this.nextLocalHour(u, at, h); if (localHour(at, u.tz) !== h) { when = nh; why = `smart send time (${h}:00 local)`; } }
    if (this.inQuiet(u, when)) { when = this.nextLocalHour(u, when, u.quiet[1]); why = 'after quiet hours'; }
    if (when > at) { this.queue.push({ id: this.nextId++, userId, templateId, category: t.category, msg, at, sendAt: when, kind: 'timed', why }); return { status: 'scheduled', sendAt: when, why }; }
    return this._send(u, ch, msg, templateId, at, why);
  }
  _sup(userId, templateId, reason, at) { this.suppressed.push({ userId, templateId, reason, at }); return { status: 'suppressed', reason }; }
  _send(u, ch, msg, templateId, at, why) {
    const day = Math.floor((at + u.tz * 60e3) / DAY); u.sentToday[day] = (u.sentToday[day] || 0) + 1;
    if (u.sentToday[day] > 5 && why !== 'urgent') return this._sup(u.id, templateId, 'daily cap (5) reached', at);
    const o = { id: this.nextId++, userId: u.id, channel: ch, subject: msg.subject, body: msg.body, at, why, templateId }; this.outbox.push(o); return { status: 'sent', channel: ch, id: o.id };
  }
  // advance the clock: release timed items that are due, and flush digests for users whose digest hour has arrived (08:00 local)
  tick(now) {
    const out = [];
    for (const q of this.queue.filter(x => x.kind === 'timed' && x.sendAt <= now)) { this.queue.splice(this.queue.indexOf(q), 1); const u = this.user(q.userId); const ch = this.channelFor(u, false); if (!ch) continue; out.push(this._send(u, ch, q.msg, q.templateId, q.sendAt, q.why)); }
    const byUser = {};
    for (const q of this.queue.filter(x => x.kind === 'digest')) { const u = this.user(q.userId); if (this.nextLocalHour(u, q.at, 8) <= now) (byUser[q.userId] ||= []).push(q); }
    for (const [uid, items] of Object.entries(byUser)) {
      const u = this.user(uid); const ch = this.channelFor(u, false); items.forEach(i => this.queue.splice(this.queue.indexOf(i), 1)); if (!ch) continue;
      const when = Math.max(...items.map(i => this.nextLocalHour(u, i.at, 8)));
      out.push(this._send(u, ch, { subject: `Your digest (${items.length} update${items.length > 1 ? 's' : ''})`, body: items.map(i => '- ' + i.line).join('\n') }, 'digest', when, 'digest'));
    }
    return out;
  }
}
