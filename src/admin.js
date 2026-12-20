// หลังบ้าน: ผู้ใช้ 2 ระดับ
//   admin = เห็นทุกอย่าง โหลด CSV แก้ตลาด ซ่อนรายการ จัดการผู้ใช้ ดูบันทึก
//   staff = ดูได้อย่างเดียว เฉพาะตลาดในภาคของตัวเอง เบอร์แสดงบางส่วน ไม่เห็น uid
// เข้าระบบด้วยรหัสส่วนตัว (เก็บเป็น SHA-256) ส่งมาทาง header x-admin-key
// env.ADMIN_KEY ยังใช้ได้เสมอในฐานะ "แอดมินหลัก"

import { xlsx } from './xlsx.js';

export const REGIONS = ['ภาคเหนือ', 'ภาคกลางและตะวันออก', 'ภาคตะวันออกเฉียงเหนือ', 'ภาคใต้'];
const KEY_PREFIX = { 'ภาคเหนือ': 'NTH', 'ภาคกลางและตะวันออก': 'CEN', 'ภาคตะวันออกเฉียงเหนือ': 'NE', 'ภาคใต้': 'STH' };
const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
const fail = (status, error, message) => json({ ok: false, error, message }, status);
const todayTH = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const D = /^\d{4}-\d{2}-\d{2}$/;
const maskPhone = (p) => (p && p.length >= 10 ? p.slice(0, 3) + '-XXX-' + p.slice(6) : p ? 'XXX' : '');
const fmtPhone = (p) => (p && p.length === 10 ? p.slice(0, 3) + '-' + p.slice(3, 6) + '-' + p.slice(6) : p || '');

async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function newKey(role, region) {
  const r = crypto.getRandomValues(new Uint8Array(8));
  const c = [...r].map((x) => CODE_CHARS[x % CODE_CHARS.length]).join('');
  return (role === 'admin' ? 'ADM' : KEY_PREFIX[region] || 'TEAM') + '-' + c.slice(0, 4) + '-' + c.slice(4);
}
const normKey = (k) => String(k || '').trim().toUpperCase();

async function log(env, user, action, detail, form = null, regId = null) {
  await env.DB.prepare('INSERT INTO audit_log (form, reg_id, action, actor, detail) VALUES (?1,?2,?3,?4,?5)')
    .bind(form, regId, action, user ? user.name : null, detail == null ? null : String(detail)).run();
}

// ---------- ยืนยันตัวตน ----------
const IDLE_DAYS = 7;
const KICK = {
  idle: 'ไม่ได้ใช้งานเกิน 7 วัน กรุณาเข้าสู่ระบบใหม่',
  rekey: 'มีการเปลี่ยนรหัส กรุณาเข้าสู่ระบบใหม่ด้วยรหัสใหม่',
  disabled: 'บัญชีนี้ถูกปิดใช้งาน กรุณาติดต่อแอดมิน',
  gone: 'กรุณาเข้าสู่ระบบใหม่',
};
const ENV_ADMIN = { id: 0, name: 'แอดมินหลัก', role: 'admin', region: null };
const keyFp = async (u, env) => (u.id ? await sha256('fp:' + u.key_hash) : await sha256('fp:' + (env.ADMIN_KEY || '')));

// คืน { user } หรือ { kick: เหตุผล }
export async function authUser(req, env, url) {
  // รหัสแอดมินหลัก (env) ยังใช้ได้ทาง header x-admin-key หรือ ?key= สำหรับสคริปต์/ลิงก์ CSV เดิม
  const raw = req.headers.get('x-admin-key') || url.searchParams.get('key');
  if (raw && env.ADMIN_KEY && raw === env.ADMIN_KEY) return { user: ENV_ADMIN };
  const tok = req.headers.get('x-admin-session');
  if (!tok) return { kick: 'gone' };
  const s = await env.DB.prepare(
    "SELECT id, user_id, key_fp, revoked, last_seen < datetime('now', ?2) AS idle, last_seen < datetime('now', '-10 minutes') AS stale FROM admin_sessions WHERE token_hash = ?1")
    .bind(await sha256('s:' + tok), `-${IDLE_DAYS} days`).first();
  if (!s) return { kick: 'gone' };
  let u = s.user_id ? await env.DB.prepare('SELECT id, name, role, region, key_hash, active FROM admin_users WHERE id = ?1').bind(s.user_id).first() : { ...ENV_ADMIN, active: 1 };
  let why = s.revoked || (s.idle ? 'idle' : null);
  if (!why && (!u || !u.active)) why = 'disabled';
  if (!why && s.key_fp !== (await keyFp(u, env))) why = 'rekey';
  if (why) {
    await env.DB.prepare('DELETE FROM admin_sessions WHERE id = ?1').bind(s.id).run();
    if (why === 'idle') await log(env, u, 'session_expired', 'ไม่ได้ใช้งานเกิน 7 วัน');
    return { kick: KICK[why] ? why : 'gone' };
  }
  if (s.stale) await env.DB.prepare("UPDATE admin_sessions SET last_seen = datetime('now') WHERE id = ?1").bind(s.id).run();
  return { user: { id: u.id, name: u.name, role: u.role, region: u.region, sid: s.id } };
}
export const kickMessage = (why) => KICK[why] || KICK.gone;

// ยกเลิกบัตรผ่านทุกเครื่องของผู้ใช้คนหนึ่ง
async function revokeAll(env, actor, userId, why, name) {
  const r = await env.DB.prepare('UPDATE admin_sessions SET revoked = ?1 WHERE user_id = ?2 AND revoked IS NULL').bind(why, userId).run();
  const n = r.meta?.changes || 0;
  if (n) await log(env, actor, 'sessions_revoked', `${name}: ${n} เครื่อง (${why === 'rekey' ? 'เปลี่ยนรหัส' : 'ปิดผู้ใช้'})`);
}

async function login(req, env) {
  const body = await req.json().catch(() => ({}));
  const raw = String(body.key || '').trim();
  const remember = body.remember ? 1 : 0;
  let u = null;
  if (env.ADMIN_KEY && raw === env.ADMIN_KEY) u = { ...ENV_ADMIN };
  else if (raw) u = await env.DB.prepare('SELECT id, name, role, region, key_hash FROM admin_users WHERE key_hash = ?1 AND active = 1')
    .bind(await sha256(normKey(raw))).first();
  if (!u) {
    await log(env, null, 'login_failed', null);
    return fail(401, 'bad_key', 'รหัสไม่ถูกต้อง หรือถูกปิดใช้งานแล้ว');
  }
  const tok = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
  await env.DB.prepare('INSERT INTO admin_sessions (user_id, token_hash, key_fp, remember, ua) VALUES (?1,?2,?3,?4,?5)')
    .bind(u.id, await sha256('s:' + tok), await keyFp(u, env), remember, (req.headers.get('user-agent') || '').slice(0, 200)).run();
  // เก็บกวาดบัตรที่หมดอายุนานแล้ว
  await env.DB.prepare("DELETE FROM admin_sessions WHERE last_seen < datetime('now', '-30 days') OR (revoked IS NOT NULL AND last_seen < datetime('now', '-8 days'))").run();
  if (u.id) await env.DB.prepare("UPDATE admin_users SET last_login = datetime('now') WHERE id = ?1").bind(u.id).run();
  await log(env, u, 'login', remember ? 'จำการเข้าสู่ระบบไว้' : 'ไม่จำ (ปิดแท็บแล้วออก)');
  return json({ ok: true, token: tok, user: { id: u.id, name: u.name, role: u.role, region: u.region } });
}

// ---------- ตัวช่วยสร้าง query ตามฟอร์ม + สิทธิ์ ----------
const FORMS = {
  coupon: { t: 'reg_coupon', name: "r.first_name || ' ' || r.last_name", photo: false, line: true },
  orange: { t: 'reg_orange', name: "r.first_name || ' ' || r.last_name", photo: true, line: true },
  return: { t: 'reg_return', name: 'r.name', photo: false, line: false },
};
const DAY = "date(datetime(r.created_at, '+7 hours'))";

// เงื่อนไขขอบเขต (ภาค/ตลาด) ที่ใช้ร่วมกันทุก query; staff ถูกล็อกให้เห็นแค่ภาคตัวเอง
function scope(user, q) {
  const w = [], b = [];
  const region = user.role === 'staff' ? user.region : q.get('region') || '';
  if (region) { w.push('m.region = ?'); b.push(region); }
  const market = q.get('market') || '';
  if (market) { w.push('r.market_id = ?'); b.push(market); }
  return { w, b, region };
}
function listWhere(user, form, q, { withDate = true, withHidden = true } = {}) {
  const F = FORMS[form];
  const { w, b } = scope(user, q);
  const date = q.get('date') || '';
  if (withDate && D.test(date)) { w.push(`${DAY} = ?`); b.push(date); }
  // ช่วงวันที่ (หน้าส่งออก Excel)
  const from = q.get('from') || '', to = q.get('to') || '';
  if (withDate && D.test(from)) { w.push(`${DAY} >= ?`); b.push(from); }
  if (withDate && D.test(to)) { w.push(`${DAY} <= ?`); b.push(to); }
  const hidden = q.get('hidden') || '0';
  if (withHidden) {
    if (user.role !== 'admin' || hidden === '0') w.push('r.hidden = 0');
    else if (hidden === '1') w.push('r.hidden = 1');
  }
  if (form !== 'return' && user.role === 'admin') {
    const rm = q.get('remark') || '';
    if (rm === 'A') w.push("r.remark = 'A'");
    else if (rm === 'none') w.push('r.remark IS NULL');
    const lp = q.get('lp') || '';
    if (['0', '1', '2'].includes(lp)) { w.push(`${LP} = ?`); b.push(Number(lp)); }
  }
  const s = String(q.get('q') || '').trim();
  if (s) {
    const like = '%' + s.replace(/[%_]/g, '') + '%';
    const digits = s.replace(/\D/g, '');
    const parts = [`${F.name} LIKE ?`, 'r.ref_code LIKE ?'];
    b.push(like, like);
    if (digits.length >= 3) { parts.push('r.phone LIKE ?'); b.push('%' + digits + '%'); }
    if (F.line && user.role === 'admin') { parts.push('r.line_uid LIKE ?'); b.push(like); }
    if (form !== 'return' && user.role === 'admin') { parts.push('r.real_line_uid LIKE ?'); b.push(like); }
    w.push('(' + parts.join(' OR ') + ')');
  }
  return { sql: w.length ? ' WHERE ' + w.join(' AND ') : '', b };
}
// มาจาก LINE ชุดไหน: 2 = ใหม่ · 1 = เดิม (รายการก่อนมีคอลัมน์ที่ลงผ่าน LINE นับเป็นชุดเดิม) · 0 = ไม่ผ่าน LINE
const LP = "(CASE WHEN r.line_profile = 2 THEN 2 WHEN r.line_profile = 1 OR r.source = 'liff' THEN 1 ELSE 0 END)";
const FROM = (form) => ` FROM ${FORMS[form].t} r LEFT JOIN markets m ON m.id = r.market_id`;

const SORTS = {
  time: 'r.created_at', code: 'r.ref_code', name: null, phone: 'r.phone', market: 'r.market_name',
  province: 'm.province', region: 'm.region', remark: 'r.remark', count: 'r.coupon_count', amount: 'r.amount',
};
function shapeRow(user, form, r) {
  const o = {
    id: r.id, form, ref_code: r.ref_code, name: r.name, phone: user.role === 'admin' ? fmtPhone(r.phone) : maskPhone(r.phone),
    market_id: r.market_id, market_name: r.market_name, province: r.province, region: r.region, created_at: r.created_at,
    has_sig: !!r.signature_key, has_photo: !!r.photo_key, hidden: !!r.hidden,
  };
  if (form === 'return') Object.assign(o, { coupon_count: r.coupon_count, coupon_value: r.coupon_value, amount: r.amount });
  if (user.role === 'admin' && FORMS[form].line) {
    o.line_uid = r.line_uid; o.line_name = r.line_name;
    if (form !== 'return') { o.remark = r.remark; o.real_line_uid = r.real_line_uid; o.lp = r.lp; }
  }
  return o;
}
function selectCols(form) {
  const F = FORMS[form];
  let c = `r.id, r.ref_code, ${F.name} AS name, r.phone, r.market_id, r.market_name, r.created_at, r.signature_key, r.hidden, m.province, m.region`;
  if (F.photo) c += ', r.photo_key';
  if (F.line) c += ', r.line_uid, r.line_name';
  if (form !== 'return') c += `, r.remark, r.real_line_uid, ${LP} AS lp`;
  if (form === 'return') c += ', r.coupon_count, r.coupon_value, r.amount';
  return c;
}

// ---------- รายการลงทะเบียน + กล่องสรุปด้านบน ----------
async function list(env, user, q) {
  const form = q.get('form');
  if (!FORMS[form]) return fail(400, 'bad_form', 'ฟอร์มไม่ถูกต้อง');
  const { sql, b } = listWhere(user, form, q);
  let sortKey = q.get('sort') || 'time';
  let sortCol = SORTS[sortKey] === undefined ? 'r.created_at' : SORTS[sortKey];
  if (sortKey === 'name') sortCol = 'name';
  if ((sortKey === 'remark' && (form === 'return' || user.role !== 'admin')) || ((sortKey === 'count' || sortKey === 'amount') && form !== 'return')) sortCol = 'r.created_at';
  const dir = q.get('dir') === 'asc' ? 'ASC' : 'DESC';
  const limit = [25, 50, 100, 500].includes(+q.get('limit')) ? +q.get('limit') : 25;
  const page = Math.max(1, parseInt(q.get('page')) || 1);
  const total = (await env.DB.prepare('SELECT COUNT(*) AS n' + FROM(form) + sql).bind(...b).first()).n;
  const { results } = await env.DB.prepare(`SELECT ${selectCols(form)}${FROM(form)}${sql} ORDER BY ${sortCol} ${dir}, r.created_at DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`)
    .bind(...b).all();

  // กล่องสรุป: ตามวัน/ภาค/ตลาดที่เลือก (ไม่สนช่องค้นหา)
  const q2 = new URLSearchParams(q); q2.delete('q'); q2.delete('remark'); q2.set('hidden', '0');
  const day = listWhere(user, form, q2);
  const all = listWhere(user, form, q2, { withDate: false });
  const sumCols = form === 'return' ? ', COALESCE(SUM(r.coupon_count),0) AS coupons, COALESCE(SUM(r.amount),0) AS amount, COUNT(DISTINCT r.phone) AS shops' : '';
  const remarkCol = form !== 'return' ? ", SUM(CASE WHEN r.remark = 'A' THEN 1 ELSE 0 END) AS remark_a" : '';
  const sDay = await env.DB.prepare(`SELECT COUNT(*) AS n, COUNT(DISTINCT r.market_id) AS markets${sumCols}${remarkCol}${FROM(form)}${day.sql}`).bind(...day.b).first();
  const sAll = await env.DB.prepare(`SELECT COUNT(*) AS n${sumCols}${FROM(form)}${all.sql}`).bind(...all.b).first();
  let hiddenN = 0;
  if (user.role === 'admin') {
    const q3 = new URLSearchParams(q2); q3.set('hidden', '1');
    const h = listWhere(user, form, q3);
    hiddenN = (await env.DB.prepare('SELECT COUNT(*) AS n' + FROM(form) + h.sql).bind(...h.b).first()).n;
  }
  const last = await env.DB.prepare(`SELECT r.created_at, r.market_name${FROM(form)}${day.sql} ORDER BY r.created_at DESC LIMIT 1`).bind(...day.b).first();
  return json({
    ok: true, total, page, limit,
    rows: results.map((r) => shapeRow(user, form, r)),
    summary: { day: sDay, all: sAll, hidden: hiddenN, last },
  });
}

async function entry(env, user, q) {
  const form = q.get('form');
  if (!FORMS[form]) return fail(400, 'bad_form', 'ฟอร์มไม่ถูกต้อง');
  const r = await env.DB.prepare(`SELECT ${selectCols(form)}${FROM(form)} WHERE r.id = ?1`).bind(q.get('id') || '').first();
  if (!r || (user.role === 'staff' && (r.region !== user.region || r.hidden))) return fail(404, 'not_found', 'ไม่พบรายการ');
  const o = shapeRow(user, form, r);
  if (form !== 'return' && user.role === 'admin' && r.real_line_uid) {
    o.real_uid_count = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${FORMS[form].t} WHERE real_line_uid = ?1`).bind(r.real_line_uid).first()).n;
  }
  await log(env, user, 'view_entry', r.ref_code, form, r.id);
  return json({ ok: true, entry: o });
}

async function file(env, user, q) {
  const form = q.get('form'), kind = q.get('kind');
  if (!FORMS[form] || !['sig', 'photo'].includes(kind)) return fail(400, 'bad_request', 'bad request');
  const r = await env.DB.prepare(`SELECT r.signature_key, ${FORMS[form].photo ? 'r.photo_key' : 'NULL AS photo_key'}, r.hidden, m.region${FROM(form)} WHERE r.id = ?1`)
    .bind(q.get('id') || '').first();
  if (!r || (user.role === 'staff' && (r.region !== user.region || r.hidden))) return fail(404, 'not_found', 'ไม่พบไฟล์');
  const k = kind === 'sig' ? r.signature_key : r.photo_key;
  if (!k) return fail(404, 'not_found', 'ไม่พบไฟล์');
  let body, type;
  if (env.FILES) {
    const o = await env.FILES.get(k);
    if (o) { body = o.body; type = o.httpMetadata?.contentType; }
  }
  if (!body) {
    const o = await env.DB.prepare('SELECT content_type, data FROM files WHERE key = ?1').bind(k).first();
    if (o) { body = new Uint8Array(o.data); type = o.content_type; }
  }
  if (!body) return fail(404, 'not_found', 'ไม่พบไฟล์');
  return new Response(body, { headers: { 'content-type': type || 'application/octet-stream', 'cache-control': 'private, no-store' } });
}

async function hide(req, env, user) {
  const b = await req.json().catch(() => ({}));
  if (!FORMS[b.form]) return fail(400, 'bad_form', 'ฟอร์มไม่ถูกต้อง');
  const r = await env.DB.prepare(`SELECT id, ref_code FROM ${FORMS[b.form].t} WHERE id = ?1`).bind(String(b.id || '')).first();
  if (!r) return fail(404, 'not_found', 'ไม่พบรายการ');
  const h = b.hidden ? 1 : 0;
  await env.DB.prepare(`UPDATE ${FORMS[b.form].t} SET hidden = ?1 WHERE id = ?2`).bind(h, r.id).run();
  await log(env, user, h ? 'hide' : 'unhide', r.ref_code + (b.reason ? ' · ' + String(b.reason).slice(0, 200) : ''), b.form, r.id);
  return json({ ok: true });
}

// ---------- ภาพรวม ----------
async function stats(env, user, q) {
  // date=all = ทุกวัน (ไม่กรองวัน)
  const allDays = q.get('date') === 'all';
  const date = allDays ? '' : D.test(q.get('date') || '') ? q.get('date') : todayTH();
  const qq = new URLSearchParams(q); qq.set('date', date); qq.set('hidden', '0'); qq.delete('q');
  const out = { ok: true, date: allDays ? 'all' : date, forms: {} };
  for (const form of Object.keys(FORMS)) {
    const day = listWhere(user, form, qq), all = listWhere(user, form, qq, { withDate: false });
    const extra = form === 'return' ? ', COALESCE(SUM(r.coupon_count),0) AS coupons, COALESCE(SUM(r.amount),0) AS amount, COUNT(DISTINCT r.phone) AS shops'
      : ", SUM(CASE WHEN r.remark = 'A' THEN 1 ELSE 0 END) AS remark_a";
    out.forms[form] = {
      day: await env.DB.prepare(`SELECT COUNT(*) AS n${extra}${FROM(form)}${day.sql}`).bind(...day.b).first(),
      all: await env.DB.prepare(`SELECT COUNT(*) AS n${extra}${FROM(form)}${all.sql}`).bind(...all.b).first(),
    };
  }
  // ตลาดที่จัดในวันนั้น (ตามขอบเขต)
  const { w, b, region } = scope(user, qq);
  const mw = w.map((x) => x.replace('r.market_id', 'm.id'));
  // ทุกวัน: ทุกตลาดในขอบเขต นับยอดรวมทุกวัน (?1 = '' ทำให้เงื่อนไขวันเป็นจริงเสมอ)
  const dayCond = `(?1 = '' OR ${DAY} = ?1)`;
  const mk = await env.DB.prepare(`SELECT m.id, m.name, m.province, m.region,
      (SELECT COUNT(*) FROM reg_coupon r WHERE r.market_id = m.id AND r.hidden = 0 AND ${dayCond}) AS coupon,
      (SELECT COUNT(*) FROM reg_orange r WHERE r.market_id = m.id AND r.hidden = 0 AND ${dayCond}) AS orange,
      (SELECT COALESCE(SUM(coupon_count),0) FROM reg_return r WHERE r.market_id = m.id AND r.hidden = 0 AND ${dayCond}) AS returned
    FROM markets m WHERE m.active = 1 AND (?1 = '' OR ?1 BETWEEN m.event_date AND COALESCE(m.end_date, m.event_date))${mw.length ? ' AND ' + mw.join(' AND ') : ''}
    ORDER BY coupon + orange DESC, m.event_date`).bind(date, ...b).all();
  out.markets_today = mk.results;
  const mc = await env.DB.prepare(`SELECT COUNT(*) AS n FROM markets m WHERE m.active = 1${mw.length ? ' AND ' + mw.join(' AND ') : ''}`).bind(...b).first();
  out.markets_total = mc.n;
  if (user.role === 'admin' && !region) {
    const rg = await env.DB.prepare(`SELECT m.region,
        SUM(CASE WHEN t.f = 'c' THEN 1 ELSE 0 END) AS coupon, SUM(CASE WHEN t.f = 'o' THEN 1 ELSE 0 END) AS orange
      FROM (SELECT market_id, 'c' AS f, created_at, hidden FROM reg_coupon UNION ALL SELECT market_id, 'o', created_at, hidden FROM reg_orange) t
      JOIN markets m ON m.id = t.market_id
      WHERE t.hidden = 0 AND (?1 = '' OR date(datetime(t.created_at, '+7 hours')) = ?1) GROUP BY m.region`).bind(date).all();
    // ตลาดต่อภาค: จัดแล้ว = ถึงวันจัด (<= วันที่เลือก/วันนี้) และมีคนลงทะเบียนคูปองหรือส้มแล้วอย่างน้อย 1 คน
    const upTo = `(?1 = '' OR ${DAY} <= ?1)`;
    const mr = await env.DB.prepare(`SELECT m.region, COUNT(*) AS mk_total,
        SUM(CASE WHEN m.event_date <= ?2 AND (EXISTS (SELECT 1 FROM reg_coupon r WHERE r.market_id = m.id AND r.hidden = 0 AND ${upTo})
                   OR EXISTS (SELECT 1 FROM reg_orange r WHERE r.market_id = m.id AND r.hidden = 0 AND ${upTo})) THEN 1 ELSE 0 END) AS mk_done
      FROM markets m WHERE m.active = 1 GROUP BY m.region`).bind(date, date || todayTH()).all();
    out.by_region = REGIONS.map((r) => ({ region: r, coupon: 0, orange: 0, ...(rg.results.find((x) => x.region === r) || {}),
      mk_total: 0, mk_done: 0, ...(mr.results.find((x) => x.region === r) || {}) }));
  }
  return json(out);
}

// ---------- ตลาด ----------
async function markets(env, user, q) {
  const { w, b } = scope(user, q);
  const mw = w.map((x) => x.replace('r.market_id', 'm.id'));
  const today = todayTH();
  const { results } = await env.DB.prepare(`SELECT m.*,
      (SELECT COUNT(*) FROM reg_coupon r WHERE r.market_id = m.id AND r.hidden = 0) AS coupon,
      (SELECT COUNT(*) FROM reg_orange r WHERE r.market_id = m.id AND r.hidden = 0) AS orange,
      (SELECT COALESCE(SUM(coupon_count),0) FROM reg_return r WHERE r.market_id = m.id AND r.hidden = 0) AS returned
    FROM markets m${mw.length ? ' WHERE ' + mw.join(' AND ') : ''} ORDER BY m.event_date, m.province, m.name`).bind(...b).all();
  const rows = user.role === 'admin' ? results : results.filter((m) => m.active);
  return json({ ok: true, today, markets: rows, regions: REGIONS });
}
const cleanText = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
async function upsertMarkets(req, env, user) {
  const list = await req.json().catch(() => null);
  if (!Array.isArray(list) || !list.length || list.length > 1000) return fail(400, 'bad_request', 'ส่งเป็นรายการตลาด 1–1000 แห่ง');
  const stmts = [];
  for (const [i, m] of list.entries()) {
    const id = cleanText(m.id).toUpperCase(), name = cleanText(m.name), prov = cleanText(m.province);
    const region = cleanText(m.region), ed = String(m.event_date || ''), en = m.end_date ? String(m.end_date) : null;
    if (!/^[A-Z0-9_-]{1,20}$/.test(id) || !name || !prov || !D.test(ed) || (en && (!D.test(en) || en < ed)))
      return fail(400, 'invalid', `แถวที่ ${i + 1}: ต้องมี รหัส, ชื่อตลาด, จังหวัด, วันที่ (ปปปป-ดด-วว)`);
    if (region && !REGIONS.includes(region)) return fail(400, 'invalid', `แถวที่ ${i + 1}: ภาคต้องเป็น ${REGIONS.join(' / ')}`);
    stmts.push(env.DB.prepare(`INSERT INTO markets (id, name, province, region, event_date, end_date, active) VALUES (?1,?2,?3,?4,?5,?6,?7)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, province=excluded.province, region=COALESCE(excluded.region, markets.region),
      event_date=excluded.event_date, end_date=excluded.end_date, active=excluded.active, updated_at=datetime('now')`)
      .bind(id, name, prov, region || null, ed, en, m.active === 0 || m.active === false ? 0 : 1));
  }
  await env.DB.batch(stmts);
  await log(env, user, 'market_edit', list.length === 1 ? `${cleanText(list[0].id).toUpperCase()} ${cleanText(list[0].name)}` : `นำเข้า ${list.length} ตลาด`);
  return json({ ok: true, saved: list.length });
}
async function marketActive(req, env, user) {
  const b = await req.json().catch(() => ({}));
  const m = await env.DB.prepare('SELECT id, name FROM markets WHERE id = ?1').bind(String(b.id || '')).first();
  if (!m) return fail(404, 'not_found', 'ไม่พบตลาด');
  await env.DB.prepare("UPDATE markets SET active = ?1, updated_at = datetime('now') WHERE id = ?2").bind(b.active ? 1 : 0, m.id).run();
  await log(env, user, 'market_edit', `${m.id} ${b.active ? 'เปิด' : 'ปิด'}รับลงทะเบียน`);
  return json({ ok: true });
}

// ---------- ผู้ใช้ ----------
async function users(env) {
  const { results } = await env.DB.prepare('SELECT id, name, role, region, active, created_at, last_login FROM admin_users ORDER BY role, region, name').all();
  return json({ ok: true, users: results, regions: REGIONS });
}
function checkUser(b) {
  const name = cleanText(b.name).slice(0, 60);
  if (!name) return 'กรุณาใส่ชื่อ';
  if (!['admin', 'staff'].includes(b.role)) return 'ระดับไม่ถูกต้อง';
  if (b.role === 'staff' && !REGIONS.includes(b.region)) return 'ทีมงานต้องเลือกภาค';
  return null;
}
async function createUser(req, env, user) {
  const b = await req.json().catch(() => ({}));
  const err = checkUser(b);
  if (err) return fail(400, 'invalid', err);
  const key = newKey(b.role, b.region);
  const region = b.role === 'staff' ? b.region : null;
  const r = await env.DB.prepare('INSERT INTO admin_users (name, role, region, key_hash) VALUES (?1,?2,?3,?4) RETURNING id')
    .bind(cleanText(b.name).slice(0, 60), b.role, region, await sha256(key)).first();
  await log(env, user, 'user_add', `${cleanText(b.name)} (${b.role === 'admin' ? 'แอดมิน' : 'ทีมงาน ' + region})`);
  return json({ ok: true, id: r.id, key });
}
async function updateUser(req, env, user) {
  const b = await req.json().catch(() => ({}));
  const u = await env.DB.prepare('SELECT * FROM admin_users WHERE id = ?1').bind(+b.id || 0).first();
  if (!u) return fail(404, 'not_found', 'ไม่พบผู้ใช้');
  const next = { name: b.name ?? u.name, role: b.role ?? u.role, region: b.region ?? u.region };
  const err = checkUser(next);
  if (err) return fail(400, 'invalid', err);
  const active = b.active === undefined ? u.active : b.active ? 1 : 0;
  if (user.id && u.id === user.id && (!active || next.role !== 'admin')) return fail(400, 'invalid', 'ปิดหรือลดสิทธิ์ตัวเองไม่ได้');
  await env.DB.prepare('UPDATE admin_users SET name = ?1, role = ?2, region = ?3, active = ?4 WHERE id = ?5')
    .bind(cleanText(next.name).slice(0, 60), next.role, next.role === 'staff' ? next.region : null, active, u.id).run();
  await log(env, user, b.active !== undefined && !!b.active !== !!u.active ? (active ? 'user_enable' : 'user_disable') : 'user_edit', cleanText(next.name));
  if (!active && u.active) await revokeAll(env, user, u.id, 'disabled', u.name);
  return json({ ok: true });
}
async function rekeyUser(req, env, user) {
  const b = await req.json().catch(() => ({}));
  const u = await env.DB.prepare('SELECT * FROM admin_users WHERE id = ?1').bind(+b.id || 0).first();
  if (!u) return fail(404, 'not_found', 'ไม่พบผู้ใช้');
  const key = newKey(u.role, u.region);
  await env.DB.prepare('UPDATE admin_users SET key_hash = ?1 WHERE id = ?2').bind(await sha256(key), u.id).run();
  await log(env, user, 'user_rekey', u.name);
  await revokeAll(env, user, u.id, 'rekey', u.name);
  return json({ ok: true, key });
}

// ---------- บันทึกการใช้งาน ----------
const LOG_GROUPS = {
  login: ["'login'", "'logout'", "'session_expired'", "'sessions_revoked'"], login_failed: ["'login_failed'"], export: ["'export_csv'", "'export_xlsx'"], line: ["'line_edit'", "'line_switch'"],
  edit: ["'market_edit'", "'hide'", "'unhide'", "'upsert'"], view: ["'view_entry'", "'view_file'"],
  users: ["'user_add'", "'user_edit'", "'user_disable'", "'user_enable'", "'user_rekey'", "'sessions_revoked'"],
};
async function auditLog(env, q) {
  const w = [], b = [];
  const days = [1, 7, 30, 365].includes(+q.get('days')) ? +q.get('days') : 7;
  w.push(`at >= datetime('now', '-${days} days')`);
  const g = LOG_GROUPS[q.get('action')];
  if (g) w.push(`action IN (${g.join(',')})`);
  if (q.get('user')) { w.push('actor = ?'); b.push(q.get('user')); }
  const s = cleanText(q.get('q'));
  if (s) { w.push('(detail LIKE ? OR actor LIKE ?)'); b.push('%' + s + '%', '%' + s + '%'); }
  const where = ' WHERE ' + w.join(' AND ');
  const limit = [25, 50, 100, 500].includes(+q.get('limit')) ? +q.get('limit') : 25;
  const page = Math.max(1, parseInt(q.get('page')) || 1);
  const dir = q.get('dir') === 'asc' ? 'ASC' : 'DESC';
  const sortCol = { actor: 'actor', action: 'action' }[q.get('sort')] || 'at';
  const total = (await env.DB.prepare('SELECT COUNT(*) AS n FROM audit_log' + where).bind(...b).first()).n;
  const { results } = await env.DB.prepare(`SELECT id, at, actor, action, form, detail FROM audit_log${where} ORDER BY ${sortCol} ${dir}, id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`).bind(...b).all();
  const today = "date(datetime(at, '+7 hours')) = date(datetime('now', '+7 hours'))";
  const sum = await env.DB.prepare(`SELECT COUNT(*) AS n,
      SUM(CASE WHEN action = 'login' THEN 1 ELSE 0 END) AS logins, COUNT(DISTINCT CASE WHEN action = 'login' THEN actor END) AS login_users,
      SUM(CASE WHEN action IN ('export_csv','export_xlsx') THEN 1 ELSE 0 END) AS exports,
      SUM(CASE WHEN action IN ('market_edit','hide','unhide','upsert') THEN 1 ELSE 0 END) AS edits,
      SUM(CASE WHEN action = 'login_failed' THEN 1 ELSE 0 END) AS failed
    FROM audit_log WHERE ${today}`).first();
  const actors = (await env.DB.prepare('SELECT DISTINCT actor FROM audit_log WHERE actor IS NOT NULL ORDER BY actor').all()).results.map((x) => x.actor);
  return json({ ok: true, total, page, limit, rows: results, summary: sum, total_days: total, actors });
}

// ---------- CSV ตามตัวกรอง (แอดมินเท่านั้น) ----------
const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
async function exportCsv(env, user, q) {
  const form = q.get('form');
  if (!FORMS[form]) return fail(400, 'bad_form', 'ฟอร์มไม่ถูกต้อง');
  const { sql, b } = listWhere(user, form, q);
  const { results } = await env.DB.prepare(`SELECT r.*, m.province, m.region${FROM(form)}${sql} ORDER BY r.created_at`).bind(...b).all();
  const base = ['ref_code', 'created_at', 'market_id', 'market_name', 'province', 'region'];
  const cols = form === 'return'
    ? base.concat(['name', 'phone', 'coupon_count', 'coupon_value', 'amount', 'hidden', 'signature_key'])
    : base.concat(['first_name', 'last_name', 'phone', 'line_uid', 'line_name', 'source', 'hidden', 'signature_key'], form === 'orange' ? ['photo_key', 'remark', 'real_line_uid'] : form === 'coupon' ? ['remark', 'real_line_uid'] : []);
  const lines = [cols.join(',')];
  for (const r of results) lines.push(cols.map((c) => csvCell(c === 'created_at' ? new Date(new Date(r[c]).getTime() + 7 * 3600e3).toISOString().slice(0, 19).replace('T', ' ') : r[c])).join(','));
  const label = [form, q.get('date') || 'ทุกวัน', q.get('region') || 'ทุกภาค', q.get('market') || ''].filter(Boolean).join(' · ');
  await log(env, user, 'export_csv', `${label} (${results.length} แถว)`, form);
  return new Response('﻿' + lines.join('\n'), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${FORMS[form].t}-${q.get('date') || 'all'}.csv"`,
      'cache-control': 'no-store',
    },
  });
}

// ---------- ส่งออก Excel เลือกฟิลด์ได้ (แอดมินเท่านั้น) ----------
const LP_NAME = { 0: 'ไม่ผ่าน LINE', 1: 'LINE เดิม', 2: 'LINE ใหม่' };
const thTimeStr = (iso) => iso ? new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString().slice(0, 19).replace('T', ' ') : '';
const XF = {
  ref_code: ['รหัสอ้างอิง', 'all'], created_at: ['วันเวลา', 'all', (r) => thTimeStr(r.created_at)],
  reg_date: ['วันที่', 'all', (r) => thTimeStr(r.created_at).slice(0, 10)],
  market_id: ['รหัสตลาด', 'all'], market_name: ['ตลาด', 'all'], province: ['จังหวัด', 'all'], region: ['ภาค', 'all'],
  first_name: ['ชื่อ', 'cu'], last_name: ['นามสกุล', 'cu'], full_name: ['ชื่อ-นามสกุล', 'cu', (r) => `${r.first_name || ''} ${r.last_name || ''}`.trim()],
  name: ['ชื่อร้าน / ผู้คืน', 'ret'], phone: ['เบอร์โทร', 'all'],
  coupon_count: ['จำนวนคูปอง (ใบ)', 'ret', (r) => Number(r.coupon_count) || 0], coupon_value: ['มูลค่าต่อใบ', 'ret', (r) => Number(r.coupon_value) || 0],
  amount: ['ยอดเงิน (บาท)', 'ret', (r) => Number(r.amount) || 0],
  remark: ['remark', 'cu'], line_uid: ['uid LINE ที่บันทึก', 'cu'], real_line_uid: ['uid LINE จริง', 'cu'], line_name: ['ชื่อใน LINE', 'cu'],
  line_set: ['มาจาก LINE', 'cu', (r) => LP_NAME[r.lp] || ''],
  source: ['ช่องทาง', 'cu', (r) => r.source === 'liff' ? 'LINE' : r.source === 'web' ? 'เว็บ' : r.source || ''],
  hidden: ['ซ่อนไว้', 'all', (r) => r.hidden ? 'ซ่อน' : ''],
  // รูปจริงในเซลล์: หลังบ้านดึงรูปมาย่อแล้วใส่ในไฟล์เอง (ส่งข้อมูลแบบ JSON)
  sig_img: ['ลายเซ็น (รูป)', 'all', () => ''], photo_img: ['รูปรับส้ม (รูป)', 'or', () => ''],
};
const IMG_FIELDS = new Set(['sig_img', 'photo_img']);
export const XLSX_FIELDS = (form) => Object.entries(XF).filter(([, v]) => v[1] === 'all' || (v[1] === 'or' ? form === 'orange' : (v[1] === 'cu') === (form !== 'return'))).map(([k, v]) => [k, v[0]]);
async function exportXlsx(env, user, q) {
  const form = q.get('form');
  if (!FORMS[form]) return fail(400, 'bad_form', 'ฟอร์มไม่ถูกต้อง');
  const allowed = new Set(XLSX_FIELDS(form).map((x) => x[0]));
  const fields = String(q.get('fields') || '').split(',').filter((k) => allowed.has(k));
  if (!fields.length) return fail(400, 'no_fields', 'กรุณาเลือกอย่างน้อย 1 ฟิลด์');
  const { sql, b } = listWhere(user, form, q);
  const { results } = await env.DB.prepare(`SELECT r.*, m.province, m.region${form !== 'return' ? ', ' + LP + ' AS lp' : ''}${FROM(form)}${sql} ORDER BY r.created_at`).bind(...b).all();
  if (q.get('count') === '1') return json({ ok: true, n: results.length });
  const rows = results.map((r) => fields.map((k) => (XF[k][2] ? XF[k][2](r) : r[k] ?? '')));
  const LBL = { coupon: 'รับคูปอง', orange: 'รับส้ม', return: 'คืนคูปอง' };
  const range = q.get('from') || q.get('to') ? `${q.get('from') || 'เริ่มต้น'} ถึง ${q.get('to') || 'ล่าสุด'}` : 'ทุกวัน';
  const imgs = fields.filter((k) => IMG_FIELDS.has(k));
  if (imgs.length && q.get('fmt') !== 'json') return fail(400, 'need_json', 'ฟิลด์รูปต้องส่งออกจากหน้าหลังบ้าน');
  await log(env, user, 'export_xlsx', `${LBL[form]} · ${range} · ${q.get('region') || 'ทุกภาค'}${q.get('market') ? ' · ' + q.get('market') : ''} (${rows.length} แถว) ฟิลด์: ${fields.map((k) => XF[k][0]).join(', ')}`, form);
  if (q.get('fmt') === 'json')
    return json({ ok: true, sheet: LBL[form], headers: fields.map((k) => XF[k][0]), fields, rows, ids: results.map((r) => r.id) });
  const body = xlsx(LBL[form], fields.map((k) => XF[k][0]), rows);
  const fname = `${form}-${(q.get('from') || 'all')}${q.get('to') ? '_' + q.get('to') : ''}.xlsx`;
  return new Response(body, {
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="${fname}"`,
      'cache-control': 'no-store',
    },
  });
}

// ---------- ตั้งค่า LINE (แอดมินเท่านั้น) ----------
const LINE_MODES = { 1: 'ใช้ชุด 1 อย่างเดียว', both: 'ใช้ทั้ง 2 ชุด', 2: 'ใช้ชุด 2 อย่างเดียว' };
async function lineSettings(env, url) {
  const ps = (await env.DB.prepare('SELECT * FROM line_profiles ORDER BY id').all()).results;
  const m = await env.DB.prepare("SELECT value, updated_at, updated_by FROM settings WHERE key = 'line_mode'").first();
  const base = url.origin;
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const counts = {};
  for (const form of ['coupon', 'orange']) {
    const rs = (await env.DB.prepare(`SELECT ${LP} AS lp, COUNT(*) AS n, SUM(CASE WHEN ${DAY} = ?1 THEN 1 ELSE 0 END) AS d FROM ${FORMS[form].t} r WHERE r.hidden = 0 GROUP BY lp`).bind(today).all()).results;
    counts[form] = Object.fromEntries(rs.map((x) => [x.lp, { all: x.n, today: x.d || 0 }]));
  }
  return json({ ok: true, mode: m?.value || '1', mode_at: m?.updated_at, mode_by: m?.updated_by, counts, today,
    profiles: ps.map((p) => ({ ...p, endpoints: { coupon: `${base}/coupon/${p.id === 1 ? '' : '?line=' + p.id}`, orange: `${base}/orange/${p.id === 1 ? '' : '?line=' + p.id}` } })) });
}
async function lineProfileSave(req, env, user) {
  const b = await req.json().catch(() => ({}));
  if (Number(b.id) !== 2) return fail(400, 'readonly', 'ชุด 1 เป็นค่าสำรองเดิม แก้ไม่ได้');
  const t = (v) => String(v ?? '').trim();
  const name = t(b.name).slice(0, 60) || 'ชุดใหม่', ch = t(b.channel_id), lc = t(b.liff_coupon), lo = t(b.liff_orange), oa = t(b.oa_id).slice(0, 40);
  if (ch && !/^\d{10}$/.test(ch)) return fail(400, 'invalid', 'Channel ID ต้องเป็นตัวเลข 10 หลัก', 'channel_id');
  for (const [k, v] of [['liff_coupon', lc], ['liff_orange', lo]]) {
    if (v && !/^\d{10}-[A-Za-z0-9]{8}$/.test(v)) return fail(400, 'invalid', 'LIFF ID ต้องเป็นแบบ 1234567890-AbCdEfGh', k);
    if (v && ch && !v.startsWith(ch + '-')) return fail(400, 'invalid', 'LIFF ID ต้องขึ้นต้นด้วย Channel ID ของชุดนี้', k);
  }
  const mode = (await env.DB.prepare("SELECT value FROM settings WHERE key = 'line_mode'").first())?.value || '1';
  if (mode !== '1' && (!ch || !lc || !lo)) return fail(400, 'in_use', 'ชุด 2 กำลังใช้งานอยู่ ต้องกรอกให้ครบ หรือสลับกลับไปชุด 1 ก่อน');
  const old = await env.DB.prepare('SELECT * FROM line_profiles WHERE id = 2').first();
  await env.DB.prepare('UPDATE line_profiles SET name = ?1, channel_id = ?2, liff_coupon = ?3, liff_orange = ?4, oa_id = ?5, updated_at = ?6, updated_by = ?7 WHERE id = 2')
    .bind(name, ch || null, lc || null, lo || null, oa || null, new Date().toISOString(), user.name).run();
  const diff = [['ชื่อ', 'name', name], ['Channel ID', 'channel_id', ch], ['LIFF คูปอง', 'liff_coupon', lc], ['LIFF ส้ม', 'liff_orange', lo], ['OA', 'oa_id', oa]]
    .filter(([, k, v]) => (old?.[k] || '') !== (v || '')).map(([l, k, v]) => `${l}: ${old?.[k] || '–'} → ${v || '–'}`);
  await log(env, user, 'line_edit', `ชุด 2 · ${diff.join(' · ') || 'ไม่มีการเปลี่ยนแปลง'}`);
  return json({ ok: true });
}
async function lineModeSave(req, env, user) {
  const b = await req.json().catch(() => ({}));
  const mode = String(b.mode || '');
  if (!LINE_MODES[mode]) return fail(400, 'invalid', 'รูปแบบไม่ถูกต้อง');
  if (mode !== '1') {
    const p = await env.DB.prepare('SELECT * FROM line_profiles WHERE id = 2').first();
    if (!p?.channel_id || !p?.liff_coupon || !p?.liff_orange) return fail(400, 'incomplete', 'กรอก Channel ID และ LIFF ID ของชุด 2 ให้ครบก่อน');
  }
  const old = (await env.DB.prepare("SELECT value FROM settings WHERE key = 'line_mode'").first())?.value || '1';
  await env.DB.prepare("INSERT INTO settings (key, value, updated_at, updated_by) VALUES ('line_mode', ?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = ?1, updated_at = ?2, updated_by = ?3")
    .bind(mode, new Date().toISOString(), user.name).run();
  await log(env, user, 'line_switch', `${LINE_MODES[old]} → ${LINE_MODES[mode]}`);
  return json({ ok: true });
}


// ---------- พื้นที่ฐานข้อมูล ----------
// ขนาดจริงอ่านจาก meta.size_after ของ D1 · เพดานตั้งได้ด้วย env DB_LIMIT_MB (Workers Paid = 10 GB, ฟรี = 500 MB)
async function dbSize(env) {
  try {
    const r = await env.DB.prepare('SELECT 1').run();
    const n = Number(r?.meta?.size_after);
    if (n > 0) return n;
  } catch {}
  try {
    const a = await env.DB.prepare('PRAGMA page_count').first(), b = await env.DB.prepare('PRAGMA page_size').first();
    const n = Number(Object.values(a || {})[0]) * Number(Object.values(b || {})[0]);
    if (n > 0) return n;
  } catch {}
  return null;
}
async function storage(env) {
  const limit = (Number(env.DB_LIMIT_MB) || 10240) * 1024 * 1024;
  const used = await dbSize(env);
  // ไฟล์ที่เพิ่มเข้ามา 7 วันล่าสุด (ตามเวลาไทย) ใช้ประเมินว่าเหลืออีกกี่วัน
  let days = [];
  try {
    days = (await env.DB.prepare(`SELECT date(created_at, '+7 hours') AS d, SUM(size) AS s, COUNT(*) AS n FROM files
      WHERE created_at >= datetime('now', '-7 days') GROUP BY d ORDER BY d`).all()).results || [];
  } catch {}
  const per = days.length ? days.reduce((a, x) => a + (x.s || 0), 0) / 7 : 0;
  const peak = days.reduce((m, x) => Math.max(m, x.s || 0), 0);
  const pct = used ? (used * 100) / limit : null;
  return {
    ok: true, used, limit, pct,
    level: pct == null ? 'unknown' : pct >= 90 ? 'red' : pct >= 70 ? 'yellow' : 'ok',
    per_day: Math.round(per), peak_day: peak,
    days_left: used && per > 0 ? Math.max(0, Math.floor((limit - used) / per)) : null,
    days_left_peak: used && peak > 0 ? Math.max(0, Math.floor((limit - used) / peak)) : null,
    daily: days,
  };
}

// ---------- เส้นทาง ----------
// คืน Response หรือ null ถ้าไม่ใช่เส้นทางของหลังบ้านใหม่
export async function adminRoutes(req, env, url, user) {
  const p = url.pathname, q = url.searchParams, M = req.method;
  const admin = user.role === 'admin';
  const deny = () => fail(403, 'forbidden', 'สิทธิ์ของคุณทำรายการนี้ไม่ได้');
  if (p === '/api/admin/me') return json({ ok: true, user: { id: user.id, name: user.name, role: user.role, region: user.region } });
  if (p === '/api/admin/logout' && M === 'POST') {
    if (user.sid) await env.DB.prepare('DELETE FROM admin_sessions WHERE id = ?1').bind(user.sid).run();
    await log(env, user, 'logout', null);
    return json({ ok: true });
  }
  if (p === '/api/admin/stats') return await stats(env, user, q);
  if (p === '/api/admin/list') return await list(env, user, q);
  if (p === '/api/admin/entry') return await entry(env, user, q);
  if (p === '/api/admin/entry-file') return await file(env, user, q);
  if (p === '/api/admin/market-list') return await markets(env, user, q);
  // ทุกคนเปลี่ยนรหัสของตัวเองได้ (ยกเว้นแอดมินหลักจาก env ที่เปลี่ยนในระบบไม่ได้)
  if (p === '/api/admin/my-rekey' && M === 'POST') {
    if (!user.id) return fail(400, 'invalid', 'รหัสแอดมินหลักเปลี่ยนในหน้านี้ไม่ได้ ใช้ "ผู้ใช้" สร้างรหัสส่วนตัวแทน');
    const key = newKey(user.role, user.region);
    await env.DB.prepare('UPDATE admin_users SET key_hash = ?1 WHERE id = ?2').bind(await sha256(key), user.id).run();
    await log(env, user, 'user_rekey', user.name + ' (เปลี่ยนเอง)');
    await revokeAll(env, user, user.id, 'rekey', user.name);
    return json({ ok: true, key });
  }
  if (!admin) return deny();
  if (p === '/api/admin/storage') return json(await storage(env));
  if (p === '/api/admin/export') return await exportCsv(env, user, q);
  if (p === '/api/admin/export-xlsx') return await exportXlsx(env, user, q);
  if (p === '/api/admin/line-settings' && M === 'GET') return await lineSettings(env, url);
  if (p === '/api/admin/line-profile' && M === 'POST') return await lineProfileSave(req, env, user);
  if (p === '/api/admin/line-mode' && M === 'POST') return await lineModeSave(req, env, user);
  if (p === '/api/admin/export-fields') return json({ ok: true, fields: Object.fromEntries(Object.keys(FORMS).map((f) => [f, XLSX_FIELDS(f)])) });
  if (p === '/api/admin/hide' && M === 'POST') return await hide(req, env, user);
  if (p === '/api/admin/market-save' && M === 'POST') return await upsertMarkets(req, env, user);
  if (p === '/api/admin/market-active' && M === 'POST') return await marketActive(req, env, user);
  if (p === '/api/admin/users' && M === 'GET') return await users(env);
  if (p === '/api/admin/users' && M === 'POST') return await createUser(req, env, user);
  if (p === '/api/admin/user-update' && M === 'POST') return await updateUser(req, env, user);
  if (p === '/api/admin/user-rekey' && M === 'POST') return await rekeyUser(req, env, user);
  if (p === '/api/admin/log') return await auditLog(env, q);
  return null;
}
export { login };
