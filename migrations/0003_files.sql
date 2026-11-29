-- เก็บรูปลายเซ็น/รูปถ่ายใน D1 (แทน R2 ที่ต้องผูกบัตร)
CREATE TABLE IF NOT EXISTS files (
  key          TEXT PRIMARY KEY,         -- coupon/sig/2026/11/<id>.png
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  data         BLOB NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
