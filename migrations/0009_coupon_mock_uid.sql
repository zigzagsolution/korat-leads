-- ฟอร์มคูปอง: LINE เดิมลงให้คนอื่นได้ ครั้งที่ 2 ขึ้นไปใช้ uid จำลอง (กองเดียวกับฟอร์มส้ม) + remark 'A'
ALTER TABLE reg_coupon ADD COLUMN remark TEXT;
ALTER TABLE reg_coupon ADD COLUMN real_line_uid TEXT;
CREATE INDEX IF NOT EXISTS ix_coupon_real_uid ON reg_coupon(real_line_uid);
