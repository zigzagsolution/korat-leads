-- ตั้งค่า LINE หลายชุด (ชุด 1 = เดิม, ชุด 2 = ใหม่) สลับใช้ได้จากหลังบ้าน
CREATE TABLE IF NOT EXISTS line_profiles (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  channel_id  TEXT,
  liff_coupon TEXT,
  liff_orange TEXT,
  oa_id       TEXT,
  updated_at  TEXT,
  updated_by  TEXT
);
INSERT OR IGNORE INTO line_profiles (id, name, channel_id, liff_coupon, liff_orange, oa_id, updated_at, updated_by)
  VALUES (1, 'ชุดเดิม DIT GO', '2012859405', '2012859405-jED0bMUP', '2012859405-ANWLuHf3', '@ditgo', datetime('now'), 'ระบบ');
INSERT OR IGNORE INTO line_profiles (id, name, updated_at) VALUES (2, 'ชุดใหม่', datetime('now'));
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT, updated_by TEXT);
-- line_mode: '1' = ใช้ชุด 1 อย่างเดียว · 'both' = ใช้ทั้ง 2 ชุด · '2' = ใช้ชุด 2 อย่างเดียว
INSERT OR IGNORE INTO settings (key, value, updated_at, updated_by) VALUES ('line_mode', '1', datetime('now'), 'ระบบ');
ALTER TABLE reg_coupon ADD COLUMN line_profile INTEGER;
ALTER TABLE reg_orange ADD COLUMN line_profile INTEGER;
