// ฟอร์มลงทะเบียน งานลอยกระทง 100 ตลาด
// 2 ฟอร์ม: coupon (ไม่มีรูป) / orange (มีรูปถ่ายตอนรับส้ม) เก็บคนละตาราง
// ห้ามซ้ำ: ชื่อ-สกุล และ LINE uid (ภายในตารางของฟอร์มนั้น) · เบอร์ซ้ำได้
// ฟอร์มคูปองและส้ม: LINE เดิมลงให้คนอื่นได้ ครั้งที่ 2 ขึ้นไปบันทึก uid จำลองจาก mock_line_uid + remark A (ชื่อ-สกุลยังห้ามซ้ำ)

import { authUser, adminRoutes, kickMessage, login as adminLogin } from './admin.js';

const FORMS = {
  coupon: { table: 'reg_coupon', prefix: 'LK', photo: false, mock: true },
  orange: { table: 'reg_orange', prefix: 'OR', photo: true, mock: true },
};
const MAX_SIG = 400 * 1024;
const MAX_PHOTO = 1536 * 1024; // เผื่อกรณีเก็บใน D1 (จำกัดแถวละ 2MB)
const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

// วันนี้ตามเวลาไทย YYYY-MM-DD
const todayTH = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const MARKET_TODAY_SQL = `SELECT id, name, province, event_date, end_date FROM markets
  WHERE active = 1 AND ?1 BETWEEN event_date AND COALESCE(end_date, event_date)`;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
const fail = (status, error, message, field) => json({ ok: false, error, message, field }, status);

// ทำชื่อให้เป็นรูปแบบเดียวกันก่อนเทียบซ้ำ
export function nameKey(first, last) {
  const n = (s) =>
    String(s || '')
      .normalize('NFC')
      .replace(/[​-‍⁠﻿]/g, '')
      .replace(/\s+/g, '')
      .toLowerCase();
  return n(first) + '|' + n(last);
}
export function cleanName(s) {
  return String(s || '')
    .normalize('NFC')
    .replace(/[​-‍⁠﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
export function cleanPhone(s) {
  return String(s || '').replace(/\D/g, '');
}
const validPhone = (p) => /^0[689]\d{8}$/.test(p);
const maskPhone = (p) => p.slice(0, 3) + '-XXX-' + p.slice(6);

function refCode(prefix) {
  const b = crypto.getRandomValues(new Uint8Array(5));
  return prefix + '-' + [...b].map((x) => CODE_CHARS[x % CODE_CHARS.length]).join('');
}
async function sniff(file) {
  const h = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4e && h[3] === 0x47) return 'png';
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return 'jpg';
  if (h[8] === 0x57 && h[9] === 0x45 && h[10] === 0x42 && h[11] === 0x50) return 'webp';
  return null;
}

// ตรวจ LINE ID token กับ LINE (ไม่เชื่อ uid ที่หน้าเว็บส่งมาเอง)
// ---------- ตั้งค่า LINE (หลายชุด) ----------
// ชุด 1 = ลิงก์ LIFF เดิม (endpoint ไม่มี ?line=) · ชุด 2 = endpoint ...?line=2
// line_mode: '1' | 'both' | '2' ตั้งจากหลังบ้าน แท็บ "ตั้งค่า LINE"
export async function lineState(env) {
  try {
    const ps = (await env.DB.prepare('SELECT * FROM line_profiles ORDER BY id').all()).results;
    const mode = (await env.DB.prepare("SELECT value FROM settings WHERE key = 'line_mode'").first())?.value || '1';
    return { mode, profiles: ps };
  } catch {
    // ยังไม่ได้รัน migration 0010: ใช้ค่าจาก env แบบเดิม
    return { mode: '1', profiles: [{ id: 1, name: 'ชุดเดิม', channel_id: env.LINE_LOGIN_CHANNEL_ID, liff_coupon: env.LIFF_ID_COUPON, liff_orange: env.LIFF_ID_ORANGE }] };
  }
}
const lineEnabled = (mode, id) => mode === 'both' || mode === String(id);
// ชุดที่หน้าเว็บเปิดมา (ต้องเปิดใช้อยู่และตั้งค่าครบ) หรือ null
async function lineProfile(env, raw) {
  const id = String(raw || '1') === '2' ? 2 : 1;
  const st = await lineState(env);
  const p = st.profiles.find((x) => x.id === id);
  if (!p || !p.channel_id || !lineEnabled(st.mode, id)) return null;
  return p;
}

async function verifyLine(env, idToken, channelId) {
  if (!idToken || !channelId) return null;
  const r = await fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: channelId }),
  });
  if (!r.ok) return { invalid: true };
  const d = await r.json();
  return d.sub ? { uid: d.sub, name: d.name || null } : { invalid: true };
}

async function register(req, env, form) {
  const F = FORMS[form];
  let fd;
  try {
    fd = await req.formData();
  } catch {
    return fail(400, 'bad_request', 'ส่งข้อมูลไม่สำเร็จ กรุณาลองใหม่');
  }
  const first = cleanName(fd.get('first_name'));
  const last = cleanName(fd.get('last_name'));
  const phone = cleanPhone(fd.get('phone'));
  if (!first || first.length > 60) return fail(400, 'invalid', 'กรุณากรอกชื่อ', 'first_name');
  if (!last || last.length > 60) return fail(400, 'invalid', 'กรุณากรอกนามสกุล', 'last_name');
  if (!validPhone(phone)) return fail(400, 'invalid', 'กรุณากรอกเบอร์มือถือ 10 หลัก ขึ้นต้นด้วย 0', 'phone');
  if (fd.get('consent') !== '1') return fail(400, 'invalid', 'กรุณาติ๊กยินยอมก่อนลงทะเบียน', 'consent');

  const marketId = String(fd.get('market_id') || '').trim();
  if (!marketId) return fail(400, 'invalid', 'กรุณาเลือกตลาด', 'market');
  const market = await env.DB.prepare(MARKET_TODAY_SQL + ' AND id = ?2').bind(todayTH(), marketId).first();
  if (!market) return fail(400, 'invalid', 'ตลาดนี้ไม่ได้เปิดลงทะเบียนวันนี้ กรุณาเลือกใหม่', 'market');

  const sig = fd.get('signature');
  if (!(sig instanceof File) || sig.size < 200) return fail(400, 'invalid', 'กรุณาเซ็นชื่อ', 'signature');
  if (sig.size > MAX_SIG || (await sniff(sig)) !== 'png') return fail(400, 'invalid', 'ลายเซ็นไม่ถูกต้อง กรุณาเซ็นใหม่', 'signature');

  let photo = null, photoExt = null;
  if (F.photo) {
    photo = fd.get('photo');
    if (!(photo instanceof File) || photo.size === 0) return fail(400, 'invalid', 'กรุณาแนบรูป 1 รูป', 'photo');
    photoExt = await sniff(photo);
    if (!photoExt) return fail(400, 'invalid', 'กรุณาแนบไฟล์รูปภาพเท่านั้น', 'photo');
    if (photo.size > MAX_PHOTO) return fail(400, 'invalid', 'รูปใหญ่เกินไป กรุณาเลือกรูปใหม่', 'photo');
  }

  // LINE
  let line = null;
  const tok = fd.get('id_token');
  const prof = await lineProfile(env, fd.get('line'));
  // ชุด LINE ของหน้านี้ถูกปิดแล้ว (เช่น เปิดฟอร์มชุดเก่าค้างไว้ตอนสลับ) -> ไม่รับ
  if (!prof) return fail(410, 'line_closed', 'ลิงก์นี้ปิดแล้ว กรุณาปิดหน้านี้ แล้วลงทะเบียนใหม่ผ่านเมนูใน LINE ที่เปิดใช้อยู่');
  if (tok) {
    line = await verifyLine(env, String(tok), prof.channel_id);
    if (line && line.invalid) return fail(401, 'line_token', 'การยืนยัน LINE หมดอายุ กรุณาปิดแล้วเปิดหน้านี้ใหม่');
  }
  if (env.REQUIRE_LINE === '1' && !(line && line.uid))
    return fail(401, 'line_required', 'กรุณาเปิดหน้านี้ผ่าน LINE');

  const key = nameKey(first, last);
  const dupMsg = form === 'orange' ? 'ชื่อ-นามสกุลนี้ลงทะเบียนรับส้มแล้ว' : 'ชื่อ-นามสกุลนี้ลงทะเบียนรับคูปองแล้ว';
  const lineMsg = 'บัญชี LINE นี้ลงทะเบียนแล้ว';

  // เช็กซ้ำก่อน (ให้ตอบเร็ว) แล้วให้ UNIQUE index เป็นตัวตัดสินจริงตอน insert
  const ex = await env.DB.prepare(
    `SELECT r.name_key, r.line_uid, r.market_name, r.created_at, m.province FROM ${F.table} r LEFT JOIN markets m ON m.id = r.market_id
     WHERE r.name_key = ?1 OR (?2 IS NOT NULL AND r.line_uid = ?2) LIMIT 2`
  ).bind(key, line?.uid ?? null).all();
  // แจ้งว่าเคยลงไว้เมื่อไร ที่ตลาดไหน (ไม่ส่งเบอร์ / รหัสอ้างอิง / ข้อมูลส่วนตัวอื่น)
  const dup = (error, msg, r, field) =>
    json({ ok: false, error, message: msg, field, prev: { at: r.created_at, market: r.market_name, province: r.province || null } }, 409);
  // ฟอร์มคูปอง/ส้ม: LINE เดิมลงให้คนอื่นได้ -> ใช้ uid จำลองแทน + remark 'A' (uid จริงเก็บใน real_line_uid)
  let useMock = false;
  for (const r of ex.results || []) {
    if (line?.uid && r.line_uid === line.uid) {
      if (F.mock) { useMock = true; continue; }
      return dup('dup_line', lineMsg, r);
    }
    if (r.name_key === key) return dup('dup_name', dupMsg, r, 'name');
  }

  const id = crypto.randomUUID();
  const ym = new Date().toISOString().slice(0, 7).replace('-', '/');
  const sigKey = `${form}/sig/${ym}/${id}.png`;
  const photoKey = F.photo ? `${form}/photo/${ym}/${id}.${photoExt}` : null;
  const now = new Date().toISOString();

  // เก็บไฟล์ใน R2 (binding FILES) ถ้าไม่มี R2 จะเก็บในตาราง files ของ D1 แทน
  const putFile = async (k, file, type) => {
    if (env.FILES) return env.FILES.put(k, file.stream(), { httpMetadata: { contentType: type } });
    const buf = await file.arrayBuffer();
    await env.DB.prepare('INSERT INTO files (key, content_type, size, data) VALUES (?1, ?2, ?3, ?4)')
      .bind(k, type, buf.byteLength, buf).run();
  };
  const delFiles = (keys) =>
    env.FILES ? env.FILES.delete(keys)
      : env.DB.prepare(`DELETE FROM files WHERE key IN (${keys.map((_, i) => '?' + (i + 1)).join(',')})`).bind(...keys).run();
  await putFile(sigKey, sig, 'image/png');
  if (photoKey) await putFile(photoKey, photo, photoExt === 'png' ? 'image/png' : photoExt === 'webp' ? 'image/webp' : 'image/jpeg');

  const cols = ['id', 'ref_code', 'first_name', 'last_name', 'name_key', 'phone', 'line_uid', 'line_name',
    'signature_key', 'consent_ver', 'consent_at', 'source', 'created_at', 'updated_at'];
  if (F.photo) cols.push('photo_key');
  cols.push('market_id', 'market_name');
  if (F.mock) cols.push('remark', 'real_line_uid');
  cols.push('line_profile');

  let code, mockUid = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    code = refCode(F.prefix);
    if (useMock && !mockUid) mockUid = await claimMockUid(env, id);
    const vals = [id, code, first, last, key, phone, mockUid ?? line?.uid ?? null, line?.name ?? null,
      sigKey, env.CONSENT_VER || 'v1', now, line?.uid ? 'liff' : 'web', now, now];
    if (F.photo) vals.push(photoKey);
    vals.push(market.id, market.name);
    if (F.mock) vals.push(mockUid ? 'A' : null, line?.uid ?? null);
    vals.push(line?.uid ? prof.id : null);
    try {
      await env.DB.prepare(
        `INSERT INTO ${F.table} (${cols.join(',')}) VALUES (${cols.map((_, i) => '?' + (i + 1)).join(',')})`
      ).bind(...vals).run();
      break;
    } catch (e) {
      const m = String(e && e.message);
      if (/UNIQUE/i.test(m) && /ref_code/.test(m) && attempt < 4) continue;
      // LINE เดียวกันส่งพร้อมกัน 2 ครั้ง: ครั้งหลังเปลี่ยนไปใช้ uid จำลอง
      if (F.mock && !useMock && line?.uid && /UNIQUE/i.test(m) && /line_uid/.test(m) && attempt < 4) { useMock = true; continue; }
      if (mockUid) await env.DB.prepare('UPDATE mock_line_uid SET used_ref = NULL, used_at = NULL WHERE used_ref = ?1').bind(id).run();
      await delFiles([sigKey, photoKey].filter(Boolean));
      if (/UNIQUE/i.test(m) && /line_uid/.test(m)) return fail(409, 'dup_line', lineMsg);
      if (/UNIQUE/i.test(m) && /name_key/.test(m)) return fail(409, 'dup_name', dupMsg, 'name');
      console.error('insert failed', m);
      return fail(500, 'server', 'ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง');
    }
  }
  return json({ ok: true, ref_code: code, market_name: market.name, first_name: first, last_name: last, phone: maskPhone(phone), created_at: now });
}

// หยิบ uid จำลองตัวถัดไปที่ยังไม่ถูกใช้ (atomic) ถ้าหมดจะสร้างเพิ่มให้เอง · เหลือน้อยกว่า 1,000 จะเติมอีก 1,000
async function claimMockUid(env, ref) {
  const now = new Date().toISOString();
  const claim = () => env.DB.prepare(`UPDATE mock_line_uid SET used_ref = ?1, used_at = ?2
    WHERE id = (SELECT id FROM mock_line_uid WHERE used_ref IS NULL ORDER BY id LIMIT 1) AND used_ref IS NULL RETURNING line_uid`)
    .bind(ref, now).first();
  let r = await claim();
  if (!r) { await topUpMock(env, 1000); r = await claim(); }
  if (!r) throw new Error('mock uid unavailable');
  const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM mock_line_uid WHERE used_ref IS NULL').first();
  if ((left?.n ?? 0) < 1000) await topUpMock(env, 1000);
  return r.line_uid;
}
async function topUpMock(env, n) {
  const stmts = [];
  for (let i = 0; i < n; i += 100) {
    const k = Math.min(100, n - i);
    const vals = Array.from({ length: k }, () => {
      const b = crypto.getRandomValues(new Uint8Array(16));
      return "('U" + [...b].map((x) => x.toString(16).padStart(2, '0')).join('') + "')";
    });
    stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO mock_line_uid (line_uid) VALUES ${vals.join(',')}`));
  }
  await env.DB.batch(stmts);
}

async function me(req, env, form) {
  const F = FORMS[form];
  const body = await req.json().catch(() => ({}));
  const prof = await lineProfile(env, body.line);
  const line = prof ? await verifyLine(env, body.id_token, prof.channel_id) : null;
  if (!line || line.invalid) return json({ ok: true, registered: false });
  const r = await env.DB.prepare(`SELECT ref_code, first_name, last_name, market_name, created_at FROM ${F.table} WHERE line_uid = ?1`)
    .bind(line.uid).first();
  // ฟอร์มคูปอง/ส้ม: LINE เดิมลงให้คนอื่นได้ จึงเปิดฟอร์มเปล่าให้กรอกเสมอ
  if (F.mock) return json({ ok: true, registered: false });
  return json({ ok: true, registered: !!r, ...(r || {}) });
}

// เก็บไฟล์ใน R2 (binding FILES) ถ้าไม่มี R2 จะเก็บในตาราง files ของ D1 แทน
async function putFileTo(env, k, file, type) {
  if (env.FILES) return env.FILES.put(k, file.stream(), { httpMetadata: { contentType: type } });
  const buf = await file.arrayBuffer();
  await env.DB.prepare('INSERT INTO files (key, content_type, size, data) VALUES (?1, ?2, ?3, ?4)').bind(k, type, buf.byteLength, buf).run();
}
async function delFilesFrom(env, keys) {
  if (env.FILES) return env.FILES.delete(keys);
  return env.DB.prepare(`DELETE FROM files WHERE key IN (${keys.map((_, i) => '?' + (i + 1)).join(',')})`).bind(...keys).run();
}

// ---------- ร้านค้าคืนคูปอง (ไม่ต้องล็อกอิน) ----------
async function registerReturn(req, env) {
  let fd;
  try { fd = await req.formData(); } catch { return fail(400, 'bad_request', 'ส่งข้อมูลไม่สำเร็จ กรุณาลองใหม่'); }
  const name = cleanName(fd.get('name'));
  const phone = cleanPhone(fd.get('phone'));
  const count = Number(String(fd.get('coupon_count') || '').replace(/\D/g, ''));
  if (!name || name.length > 100) return fail(400, 'invalid', 'กรุณากรอกชื่อ-นามสกุล หรือชื่อร้าน', 'name');
  if (!/^0\d{8,9}$/.test(phone)) return fail(400, 'invalid', 'กรุณากรอกเบอร์โทร 9-10 หลัก ขึ้นต้นด้วย 0', 'phone');
  if (!Number.isInteger(count) || count < 1 || count > 100000) return fail(400, 'invalid', 'กรุณากรอกจำนวนคูปอง (อย่างน้อย 1 ใบ)', 'coupon_count');
  if (fd.get('consent') !== '1') return fail(400, 'invalid', 'กรุณาติ๊กยินยอมก่อนส่งข้อมูล', 'consent');
  const marketId = String(fd.get('market_id') || '').trim();
  if (!marketId) return fail(400, 'invalid', 'กรุณาเลือกตลาด', 'market');
  const market = await env.DB.prepare('SELECT id, name FROM markets WHERE active = 1 AND id = ?1').bind(marketId).first();
  if (!market) return fail(400, 'invalid', 'ไม่พบตลาดนี้ กรุณาเลือกใหม่', 'market');
  const sig = fd.get('signature');
  if (!(sig instanceof File) || sig.size < 200) return fail(400, 'invalid', 'กรุณาเซ็นชื่อ', 'signature');
  if (sig.size > MAX_SIG || (await sniff(sig)) !== 'png') return fail(400, 'invalid', 'ลายเซ็นไม่ถูกต้อง กรุณาเซ็นใหม่', 'signature');

  const value = Number(env.COUPON_VALUE || 50);
  const amount = count * value; // คิดที่ server เท่านั้น ไม่รับยอดเงินจากหน้าเว็บ
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const sigKey = `return/sig/${now.slice(0, 7).replace('-', '/')}/${id}.png`;
  await putFileTo(env, sigKey, sig, 'image/png');
  let code;
  for (let attempt = 0; attempt < 4; attempt++) {
    code = refCode('RT');
    try {
      await env.DB.prepare(`INSERT INTO reg_return (id, ref_code, name, phone, market_id, market_name, coupon_count, coupon_value, amount, consent_ver, consent_at, created_at, signature_key)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)`)
        .bind(id, code, name, phone, market.id, market.name, count, value, amount, env.CONSENT_VER || 'v1', now, now, sigKey).run();
      break;
    } catch (e) {
      const m = String(e && e.message);
      if (/UNIQUE/i.test(m) && /ref_code/.test(m) && attempt < 3) continue;
      await delFilesFrom(env, [sigKey]);
      console.error('insert return failed', m);
      return fail(500, 'server', 'ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง');
    }
  }
  return json({ ok: true, ref_code: code, name, phone: maskPhone(phone.padEnd(10, ' ')).trim(), market_name: market.name, coupon_count: count, amount, created_at: now });
}
async function exportReturnCsv(env, url) {
  const { results } = await env.DB.prepare('SELECT * FROM reg_return ORDER BY created_at').all();
  const cols = ['ref_code', 'market_id', 'market_name', 'name', 'phone', 'coupon_count', 'coupon_value', 'amount', 'status', 'created_at', 'signature_key'];
  const base = url.origin + '/api/admin/file?k=';
  const lines = [cols.concat(['signature_url']).join(',')].concat(results.map((r) =>
    cols.map((c) => csvCell(r[c])).concat([csvCell(r.signature_key ? base + encodeURIComponent(r.signature_key) : '')]).join(',')));
  await env.DB.prepare('INSERT INTO audit_log (form, action, actor) VALUES (?1, ?2, ?3)').bind('return', 'export_csv', 'admin').run();
  return new Response('\ufeff' + lines.join('\n'), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="reg_return-${new Date().toISOString().slice(0, 10)}.csv"`, 'cache-control': 'no-store' },
  });
}

// ---------- ตลาด ----------
// ?all=1 : ตลาดทุกวัน (เฉพาะ id ชื่อ จังหวัด วันที่) สำหรับฟอร์มคืนคูปอง
async function marketsAll(env) {
  const { results } = await env.DB.prepare('SELECT id, name, province, event_date, end_date FROM markets WHERE active = 1 ORDER BY event_date, province, name').all();
  return json({ ok: true, date: todayTH(), markets: results });
}
async function marketsToday(env) {
  const date = todayTH();
  const { results } = await env.DB.prepare(MARKET_TODAY_SQL + ' ORDER BY province, name').bind(date).all();
  return json({ ok: true, date, markets: results.map((m) => ({ id: m.id, name: m.name, province: m.province })) });
}
// รับ JSON array [{id,name,province,event_date,end_date?,active?}] เพิ่ม/แก้ทีละหลายตลาด
async function upsertMarkets(req, env) {
  const list = await req.json().catch(() => null);
  if (!Array.isArray(list) || !list.length) return fail(400, 'bad_request', 'ส่งเป็น JSON array ของตลาด');
  const D = /^\d{4}-\d{2}-\d{2}$/;
  const stmts = [];
  for (const [i, m] of list.entries()) {
    const id = String(m.id || '').trim(), name = cleanName(m.name), prov = cleanName(m.province);
    const ed = String(m.event_date || ''), en = m.end_date ? String(m.end_date) : null;
    if (!id || !name || !prov || !D.test(ed) || (en && !D.test(en)))
      return fail(400, 'invalid', `แถวที่ ${i + 1}: ต้องมี id, name, province, event_date (YYYY-MM-DD)`);
    stmts.push(env.DB.prepare(`INSERT INTO markets (id, name, province, event_date, end_date, active) VALUES (?1,?2,?3,?4,?5,?6)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, province=excluded.province, event_date=excluded.event_date,
      end_date=excluded.end_date, active=excluded.active, updated_at=datetime('now')`)
      .bind(id, name, prov, ed, en, m.active === 0 || m.active === false ? 0 : 1));
  }
  stmts.push(env.DB.prepare('INSERT INTO audit_log (form, action, actor, detail) VALUES (?1,?2,?3,?4)').bind('markets', 'upsert', 'admin', String(list.length)));
  await env.DB.batch(stmts);
  return json({ ok: true, saved: list.length });
}

// ---------- แอดมิน (ต้องมี ADMIN_KEY) ----------
function isAdmin(req, env, url) {
  const k = req.headers.get('x-admin-key') || url.searchParams.get('key');
  return !!env.ADMIN_KEY && k === env.ADMIN_KEY;
}
const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // กันสูตรใน Excel
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
async function exportCsv(env, form, url) {
  const F = FORMS[form];
  const { results } = await env.DB.prepare(`SELECT * FROM ${F.table} ORDER BY created_at`).all();
  const cols = ['ref_code', 'market_id', 'market_name', 'first_name', 'last_name', 'phone', 'line_uid', 'line_name', 'source', 'status', 'created_at', 'signature_key'];
  if (F.photo) cols.push('photo_key');
  if (F.mock) cols.push('remark', 'real_line_uid');
  const base = url.origin + '/api/admin/file?k=';
  const lines = [cols.concat(['signature_url'], F.photo ? ['photo_url'] : []).join(',')];
  for (const r of results) {
    const row = cols.map((c) => csvCell(r[c]));
    row.push(csvCell(base + encodeURIComponent(r.signature_key)));
    if (F.photo) row.push(csvCell(base + encodeURIComponent(r.photo_key)));
    lines.push(row.join(','));
  }
  await env.DB.prepare('INSERT INTO audit_log (form, action, actor) VALUES (?1, ?2, ?3)').bind(form, 'export_csv', 'admin').run();
  return new Response('﻿' + lines.join('\n'), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${F.table}-${new Date().toISOString().slice(0, 10)}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
async function adminFile(env, url) {
  const k = url.searchParams.get('k') || '';
  if (!/^(coupon|orange|return)\/(sig|photo)\//.test(k)) return fail(400, 'bad_key', 'bad key');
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
  await env.DB.prepare('INSERT INTO audit_log (form, action, actor, detail) VALUES (?1, ?2, ?3, ?4)')
    .bind(k.split('/')[0], 'view_file', 'admin', k).run();
  return new Response(body, {
    headers: { 'content-type': type || 'application/octet-stream', 'cache-control': 'private, no-store' },
  });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    let m;
    try {
      if ((m = p.match(/^\/api\/config\/(coupon|orange)$/)) && req.method === 'GET') {
        // ?line=2 = เปิดจาก LIFF ชุด 2 · ถ้าชุดนั้นปิดอยู่: closed = true หน้าเว็บจะปิดตัวเองทันที (ไม่มีข้อความ)
        // ส่ง liffId ของชุดที่ปิดไปด้วย เพื่อให้หน้าเว็บสั่งปิดหน้าต่าง LINE ได้
        const want = String(url.searchParams.get('line') || '1') === '2' ? 2 : 1;
        const prof = await lineProfile(env, want);
        const off = prof ? null : (await lineState(env)).profiles.find((x) => x.id === want);
        return json({
          ok: true,
          line: prof ? prof.id : null,
          closed: !prof,
          closeLiffId: off ? (m[1] === 'coupon' ? off.liff_coupon : off.liff_orange) || '' : '',
          liffId: prof ? (m[1] === 'coupon' ? prof.liff_coupon : prof.liff_orange) || '' : '',
          requireLine: env.REQUIRE_LINE === '1',
          consentVer: env.CONSENT_VER || 'v1',
        });
      }
      if (p === '/api/markets' && req.method === 'GET') return url.searchParams.get('all') === '1' ? await marketsAll(env) : await marketsToday(env);
      if (p === '/api/register/return' && req.method === 'POST') return await registerReturn(req, env);
      if ((m = p.match(/^\/api\/register\/(coupon|orange)$/)) && req.method === 'POST') return await register(req, env, m[1]);
      if ((m = p.match(/^\/api\/register\/(coupon|orange)\/me$/)) && req.method === 'POST') return await me(req, env, m[1]);
      if (p === '/api/admin/login' && req.method === 'POST') return await adminLogin(req, env);
      if (p.startsWith('/api/admin/')) {
        const a = await authUser(req, env, url);
        if (!a.user) return fail(401, a.kick, kickMessage(a.kick));
        const user = a.user;
        const r = await adminRoutes(req, env, url, user);
        if (r) return r;
        // เส้นทางเดิม (CSV/ไฟล์/ตลาด) ใช้ได้เฉพาะแอดมิน
        if (user.role !== 'admin') return fail(403, 'forbidden', 'สิทธิ์ของคุณทำรายการนี้ไม่ได้');
        if ((m = p.match(/^\/api\/admin\/(coupon|orange)\.csv$/))) return await exportCsv(env, m[1], url);
        if (p === '/api/admin/return.csv') return await exportReturnCsv(env, url);
        if (p === '/api/admin/file') return await adminFile(env, url);
        if (p === '/api/admin/markets' && req.method === 'POST') return await upsertMarkets(req, env);
        if (p === '/api/admin/markets' && req.method === 'GET')
          return json({ ok: true, markets: (await env.DB.prepare('SELECT * FROM markets ORDER BY event_date, province, name').all()).results });
      }
      if (p.startsWith('/api/')) return fail(404, 'not_found', 'not found');
    } catch (e) {
      console.error(e);
      return fail(500, 'server', 'ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง');
    }
    return env.ASSETS.fetch(req);
  },
};
