-- ฟอร์ม "ร้านค้าคืนคูปอง" (ไม่ต้องล็อกอิน/ไม่ใช้ LINE · ส่งซ้ำได้ · จำนวนเงิน = จำนวนคูปอง × มูลค่า คำนวณที่ server)
CREATE TABLE IF NOT EXISTS reg_return (
  id           TEXT PRIMARY KEY,
  ref_code     TEXT NOT NULL UNIQUE,            -- RT-XXXXX
  name         TEXT NOT NULL,                   -- ชื่อ-นามสกุล หรือชื่อร้าน
  phone        TEXT NOT NULL,
  market_id    TEXT NOT NULL,
  market_name  TEXT NOT NULL,                   -- ชื่อตลาด ณ วันที่ส่ง
  coupon_count INTEGER NOT NULL,
  coupon_value INTEGER NOT NULL,                -- มูลค่าต่อใบ ณ วันที่ส่ง
  amount       INTEGER NOT NULL,                -- บาท
  consent_ver  TEXT NOT NULL,
  consent_at   TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT 'web',
  status       TEXT NOT NULL DEFAULT 'submitted',
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_return_market ON reg_return(market_id);
CREATE INDEX IF NOT EXISTS ix_return_phone ON reg_return(phone);
CREATE INDEX IF NOT EXISTS ix_return_created ON reg_return(created_at);
