-- หลังบ้าน: บัตรผ่าน (session) แทนการส่งรหัสจริงทุกครั้ง
-- token_hash = SHA-256 ของบัตรผ่าน, key_fp = ลายนิ้วมือของรหัส ณ ตอน login (เปลี่ยนรหัสแล้วบัตรใช้ไม่ได้)
-- revoked = เหตุผลที่ถูกยกเลิก (rekey / disabled) ไว้บอกผู้ใช้ตอนโดนเตะออก
CREATE TABLE IF NOT EXISTS admin_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  key_fp TEXT NOT NULL,
  remember INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT NOT NULL DEFAULT (datetime('now')),
  revoked TEXT,
  ua TEXT
);
CREATE INDEX IF NOT EXISTS ix_sess_user ON admin_sessions(user_id);
