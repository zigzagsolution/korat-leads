-- ฟอร์มส้ม: LINE เดิมลงให้คนอื่นได้ ครั้งที่ 2 ขึ้นไปใช้ uid จำลอง + remark 'A'
CREATE TABLE IF NOT EXISTS mock_line_uid (
  id INTEGER PRIMARY KEY,
  line_uid TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE mock_line_uid ADD COLUMN used_ref TEXT;
ALTER TABLE mock_line_uid ADD COLUMN used_at TEXT;
CREATE INDEX IF NOT EXISTS ix_mock_unused ON mock_line_uid(id) WHERE used_ref IS NULL;
ALTER TABLE reg_orange ADD COLUMN remark TEXT;
ALTER TABLE reg_orange ADD COLUMN real_line_uid TEXT;
CREATE INDEX IF NOT EXISTS ix_orange_real_uid ON reg_orange(real_line_uid);
