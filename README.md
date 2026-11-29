# loy-register · ฟอร์มลงทะเบียน งานลอยกระทง 100 ตลาด

รูปลายเซ็นและรูปถ่ายเก็บใน R2 bucket `loy-register-files` (ถ้าเอา r2_buckets ออก ระบบจะเก็บในตาราง `files` ของ D1 แทน) รูปถ่ายย่อเหลือด้านยาว 1280px ก่อนส่ง จำกัดไฟล์ละ 1.5MB

- `/coupon/` ฟอร์ม 1 ลงทะเบียนรับคูปอง (ไม่มีรูป) → ตาราง `reg_coupon`
- `/orange/` ฟอร์ม 2 ลงทะเบียนรับส้มแม่สิน (มีรูปถ่ายตอนรับส้ม) → ตาราง `reg_orange`
- ห้ามซ้ำ: ชื่อ-สกุล (ตัดช่องว่าง/อักขระล่องหนก่อนเทียบ) และ LINE uid ภายในตารางเดียวกัน · เบอร์ซ้ำได้
- ช่องแรกของฟอร์ม = เลือกตลาด แสดงเฉพาะตลาดที่ `วันนี้ (เวลาไทย)` อยู่ระหว่าง event_date ถึง end_date · พิมพ์ค้นหาชื่อตลาด/จังหวัดได้
- ลิงก์ `?m=<รหัสตลาด>` (เช่น ทำ QR ติดที่ตลาด) จะเลือกตลาดให้อัตโนมัติ ถ้าวันนี้มีตลาดเดียวก็เลือกให้เอง
- ตอนลงทะเบียน เก็บทั้ง market_id และ market_name (ชื่อ ณ ตอนนั้น) แก้ชื่อตลาดทีหลังข้อมูลเดิมไม่เปลี่ยน
- Worker ตรวจซ้ำว่าตลาดที่ส่งมาเปิดวันนี้จริง

## ติดตั้งครั้งแรก (Cloudflare)
```
npm install
npx wrangler login
npx wrangler d1 create loy-register          # เอา database_id ไปใส่ wrangler.jsonc
npx wrangler r2 bucket create loy-register-files
npm run db:remote
npx wrangler secret put ADMIN_KEY            # รหัสสำหรับดาวน์โหลด CSV/ดูรูป
npm run deploy
```

## แอดมิน
- CSV: `https://<โดเมน>/api/admin/coupon.csv?key=ADMIN_KEY` และ `/api/admin/orange.csv?key=...`
- ลิงก์ดูลายเซ็น/รูปอยู่ในคอลัมน์ signature_url / photo_url (ต้องมี key) · ทุกการดาวน์โหลด/ดูรูปจดใน audit_log

## เปิด LIFF (เมื่อได้ค่าจาก LINE)
ใส่ใน `vars` ของ wrangler.jsonc: `LINE_LOGIN_CHANNEL_ID`, `LIFF_ID_COUPON`, `LIFF_ID_ORANGE` แล้ว `npm run deploy`
Endpoint URL ของ LIFF: `https://<โดเมน>/coupon/` และ `https://<โดเมน>/orange/`
ถ้าต้องการบังคับให้ลงผ่าน LINE เท่านั้น ตั้ง `REQUIRE_LINE` = "1"

## ใส่/แก้รายชื่อตลาด
ส่ง JSON array (เพิ่มใหม่หรือแก้ตาม id ได้ในคำสั่งเดียว):
```
curl -X POST https://<โดเมน>/api/admin/markets -H "x-admin-key: ADMIN_KEY" -H "content-type: application/json" -d '[
 {"id":"M001","name":"ตลาดหลวงปู่ทวด","province":"นครราชสีมา","event_date":"2026-12-05"},
 {"id":"M002","name":"ตลาดน้ำอัมพวา","province":"สมุทรสงคราม","event_date":"2026-12-06","end_date":"2026-12-07"}
]'
```
ปิดตลาด: ส่ง `"active":0` · ดูทั้งหมด: `GET /api/admin/markets?key=ADMIN_KEY`

## แก้หน้าฟอร์ม
แก้ `src/form.html` (ไฟล์เดียวใช้ทั้ง 2 ฟอร์ม) แล้ว `npm run build` (คัดลอกไป public/coupon และ public/orange)
