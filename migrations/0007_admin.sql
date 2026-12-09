-- หลังบ้าน: ภาคของตลาด, ผู้ใช้หลังบ้าน (แอดมิน/ทีมงานตามภาค), ซ่อนรายการ
ALTER TABLE markets ADD COLUMN region TEXT;
CREATE TABLE IF NOT EXISTS admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','staff')),
  region TEXT,
  key_hash TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login TEXT
);
ALTER TABLE reg_coupon ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reg_orange ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reg_return ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS ix_audit_at ON audit_log(at);
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'M001';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY01';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY02';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY03';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY04';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY05';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY06';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY07';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY08';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY09';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY10';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY11';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY12';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY13';
UPDATE markets SET region = 'ภาคเหนือ' WHERE id = 'NY14';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY18';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY19';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY20';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY21';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY22';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY23';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY24';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY25';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY26';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY27';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY28';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY29';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY30';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY31';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY32';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY33';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY34';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY35';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY36';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY37';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY38';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY39';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY40';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY41';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY42';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY43';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY44';
UPDATE markets SET region = 'ภาคกลางและตะวันออก' WHERE id = 'NY45';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY46';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY47';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY48';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY49';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY50';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY51';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY52';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY53';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY54';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY55';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY56';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY57';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY58';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY59';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY60';
UPDATE markets SET region = 'ภาคตะวันออกเฉียงเหนือ' WHERE id = 'NY61';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY62';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY63';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY64';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY65';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY66';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY67';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY68';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY69';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY70';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY71';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY72';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY73';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY74';
UPDATE markets SET region = 'ภาคใต้' WHERE id = 'NY75';
