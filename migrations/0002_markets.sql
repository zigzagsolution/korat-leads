-- ตารางตลาด: ชื่อ จังหวัด วันที่ลง (วันที่จัด/เปิดลงทะเบียน)
CREATE TABLE IF NOT EXISTS markets (
  id         TEXT PRIMARY KEY,               -- รหัสตลาด เช่น M001 (ไม่เปลี่ยนแม้แก้ชื่อ)
  name       TEXT NOT NULL,
  province   TEXT NOT NULL,
  event_date TEXT NOT NULL,                  -- วันที่ลง YYYY-MM-DD
  end_date   TEXT,                           -- ถ้าจัดหลายวัน ใส่วันสุดท้าย (ว่าง = วันเดียว)
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_markets_date ON markets(event_date, end_date);

-- เก็บชื่อตลาด ณ วันที่ลงทะเบียน (กันกรณีแก้ชื่อตลาดทีหลัง) คู่กับ market_id ที่มีอยู่แล้ว
ALTER TABLE reg_coupon ADD COLUMN market_name TEXT;
ALTER TABLE reg_orange ADD COLUMN market_name TEXT;
CREATE INDEX IF NOT EXISTS ix_coupon_market ON reg_coupon(market_id);
CREATE INDEX IF NOT EXISTS ix_orange_market ON reg_orange(market_id);
