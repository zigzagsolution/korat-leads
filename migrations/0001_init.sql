-- ฟอร์ม 1: ลงทะเบียน (รับคูปอง) ไม่มีรูป
CREATE TABLE IF NOT EXISTS reg_coupon (
  id            TEXT PRIMARY KEY,
  ref_code      TEXT NOT NULL UNIQUE,
  first_name    TEXT NOT NULL,
  last_name     TEXT NOT NULL,
  name_key      TEXT NOT NULL,
  phone         TEXT NOT NULL,
  line_uid      TEXT,
  line_name     TEXT,
  signature_key TEXT NOT NULL,
  consent_ver   TEXT NOT NULL,
  consent_at    TEXT NOT NULL,
  source        TEXT NOT NULL DEFAULT 'web',
  market_id     TEXT,
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_coupon_name ON reg_coupon(name_key);
CREATE UNIQUE INDEX IF NOT EXISTS ux_coupon_line ON reg_coupon(line_uid);
CREATE INDEX IF NOT EXISTS ix_coupon_phone   ON reg_coupon(phone);
CREATE INDEX IF NOT EXISTS ix_coupon_created ON reg_coupon(created_at);

-- ฟอร์ม 2: ลงทะเบียนรับส้มแม่สิน มีรูปถ่ายตอนรับส้ม
CREATE TABLE IF NOT EXISTS reg_orange (
  id            TEXT PRIMARY KEY,
  ref_code      TEXT NOT NULL UNIQUE,
  first_name    TEXT NOT NULL,
  last_name     TEXT NOT NULL,
  name_key      TEXT NOT NULL,
  phone         TEXT NOT NULL,
  line_uid      TEXT,
  line_name     TEXT,
  signature_key TEXT NOT NULL,
  photo_key     TEXT NOT NULL,
  consent_ver   TEXT NOT NULL,
  consent_at    TEXT NOT NULL,
  source        TEXT NOT NULL DEFAULT 'web',
  market_id     TEXT,
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_orange_name ON reg_orange(name_key);
CREATE UNIQUE INDEX IF NOT EXISTS ux_orange_line ON reg_orange(line_uid);
CREATE INDEX IF NOT EXISTS ix_orange_phone   ON reg_orange(phone);
CREATE INDEX IF NOT EXISTS ix_orange_created ON reg_orange(created_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  form   TEXT,
  reg_id TEXT,
  action TEXT,
  actor  TEXT,
  detail TEXT,
  at     TEXT NOT NULL DEFAULT (datetime('now'))
);
