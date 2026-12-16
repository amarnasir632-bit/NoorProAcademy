# Noor Pro Academy — Backend

Cloudflare Worker (`noor-api`) + D1 (`noor-db`) + R2 (`noor-videos`, خاص).

## ما يعمله
- حسابات حقيقية: تسجيل/دخول/خروج، كلمة المرور PBKDF2، الجلسة رمز مُجزّأ في D1.
- تسجيل الطالب في المسارات (english / arabic / computer).
- رفع فيديوهات الدروس إلى R2 على أجزاء (multipart، حتى 2GB) — للإدارة فقط
  (من يسجّل ببريد في `ADMIN_EMAILS` في `wrangler.toml` يصبح admin).
- مشاهدة للمسجّلين في المسار فقط، برابط مؤقت (ساعتين) وبث Range.
- صفحة الرفع: `admin.html` في جذر الموقع. لوحة الطالب: `dashboard.html`.

## النشر (مرة واحدة)
1. في GitHub repo `amarnasir632-bit/NoorProAcademy` أضف سرّين
   (Settings → Secrets and variables → Actions):
   - `CLOUDFLARE_ACCOUNT_ID`
   - `CLOUDFLARE_API_TOKEN` — توكن بصلاحيات: Workers Scripts Edit،
     D1 Edit، R2 Edit (من Cloudflare Dashboard → My Profile → API Tokens).
2. شغّل Workflow ‏«Deploy Noor API» يدوياً (Actions → Run workflow)،
   أو ادفع أي تعديل في `backend/`. السير عمل ينشئ D1 وR2 إن لم يوجد،
   يطبّق `schema.sql`، وينشر الـWorker.
3. تأكد أن رابط الـWorker المنشور يطابق `js/config.js`
   (`https://noor-api.<subdomain>.workers.dev`) وعدّله هناك إن اختلف.
4. سجّل حساب الإدارة من `signup.html` ببريد `ADMIN_EMAILS`، ثم ارفع أول درس من `admin.html`.

## حدود صريحة
- استعادة كلمة المرور بالبريد غير مفعّلة (لا خدمة بريد مربوطة)؛
  الـAPI يرد برسالة واضحة بدل وعد كاذب.
- الدخول عبر Google غير مفعّل.
- لا دفع/اشتراكات: التسجيل في المسار مفتوح لأي حساب حالياً.
- اختبار محلي: `cd backend && npm test` (يحاكي D1 وR2).
