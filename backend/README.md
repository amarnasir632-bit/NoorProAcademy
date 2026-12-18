# Noor Pro Academy — Backend

Cloudflare Worker (`noor-api`) + D1 (`noor-db`) + R2 (`noor-videos`, خاص).

## ما يعمله
- حسابات حقيقية: تسجيل/دخول/خروج، كلمة المرور PBKDF2، الجلسة رمز مُجزّأ في D1.
- **موافقة الإدارة على الطلاب**: الطالب الجديد `pending`؛ لا جلسة ولا دخول
  ولا تسجيل مسار ولا مشاهدة قبل أن توافق الإدارة من `admin.html`
  (قائمة «طلبات الطلاب المعلّقة»: موافقة/رفض). الرفض بعد الموافقة يوقف
  الدخول والمشاهدة فوراً. الحسابات القديمة تبقى معتمدة تلقائياً.
- تسجيل الطالب في المسارات (english / arabic / computer).
- رفع فيديوهات الدروس إلى R2 على أجزاء (multipart، حتى 2GB) — للإدارة فقط.
  حساب الإدارة = بريد في `ADMIN_EMAILS` **+ رمز الإدارة السري**
  `ADMIN_SIGNUP_CODE` (سرّ في Cloudflare، 16 حرفاً فأكثر، لا يُكتب في
  المستودع أبداً). البريد وحده لا يمنح الإدارة، وبدون ضبط السرّ يُرفض
  تسجيل بريد الإدارة أصلاً (fail-closed) حتى لا يُحجز البريد من غريب.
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
4. اضبط سرّ رمز الإدارة في Cloudflare: Workers & Pages → `noor-api` →
   Settings → Variables and Secrets → Add → نوع **Secret**، الاسم
   `ADMIN_SIGNUP_CODE`، والقيمة رمز طويل تختاره الإدارة بنفسها (لا يُرسل
   في المحادثة ولا يُحفظ في المستودع). أو: `wrangler secret put ADMIN_SIGNUP_CODE`.
5. سجّل حساب الإدارة من `signup.html` ببريد `ADMIN_EMAILS` مع إدخال
   نفس الرمز في خانة «رمز الإدارة»، ثم ارفع أول درس من `admin.html`.

## حدود صريحة
- استعادة كلمة المرور بالبريد غير مفعّلة (لا خدمة بريد مربوطة)؛
  الـAPI يرد برسالة واضحة بدل وعد كاذب.
- الدخول عبر Google للإدارة فقط، مهيّأ في الكود ومعطّل حتى إعداد Firebase:
  1. أنشئ مشروع Firebase وفعّل Authentication ← Google، وأضف نطاق الموقع
     (`amarnasir632-bit.github.io`) إلى Authorized domains.
  2. ضع إعدادات تطبيق الويب في `window.NOOR_FIREBASE_CONFIG` داخل `js/config.js`.
  3. اضبط `FIREBASE_PROJECT_ID` في Worker (انظر `wrangler.toml`).
  4. بريد حساب Google للإدارة يجب أن يكون موثّقاً ومطابقاً لبريد في
     `ADMIN_EMAILS` (حالياً `info@alwarithtech.com`)؛ إن كان بريد جوجل مختلفاً
     أضفه إلى `ADMIN_EMAILS` أولاً. بدونه يرد الخادم 501 والدخول العادي يعمل.
- لا دفع/اشتراكات: التسجيل في المسار مفتوح لأي طالب معتمد حالياً.
- اختبار محلي: `cd backend && npm test` (يحاكي D1 وR2).
