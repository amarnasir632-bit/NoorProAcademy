# Noor Pro Academy — Backend

Cloudflare Worker (`noor-api`) + D1 (`noor-db`) + R2 (`noor-videos`،
خاص). ملف واحد `src/index.js` بلا إطار عمل، ومخطط `schema.sql`.
آخر مراجعة مقابل الكود: 2026-12-21. نظرة المشروع العامة في
[`../README.md`](../README.md).

## ما يعمله

- **حسابات**: تسجيل/دخول/خروج. كلمة المرور PBKDF2، والجلسة رمز
  مُجزّأ في D1 صالح 30 يومًا، وبحد ثلاثة أجهزة لكل حساب طالب أو
  إدارة (الرابع يُرفض).
- **رقم طالب**: `NOR` + سنة التسجيل + شهره + 4 أرقام عشوائية
  فريدة، يُولّد عند التسجيل وتُرقّم الحسابات القديمة تلقائيًا.
- **أهلية الوصول (مبدأ الإسناد)**: الطالب الجديد `pending` لكنه
  يدخل لوحته فورًا؛ الدروس مقفولة حتى تمنحه الإدارة أهلية
  مساره من `admin.html`. المنح/السحب لكل مسار أو الكل، ويُسجَّل
  في `access_audit`. الرفض (`rejected`) يوقف الدخول والمشاهدة.
  نقاط `approve`/`reject` القديمة باقية توافقًا خلفيًا:
  الموافقة = منح الكل، والرفض = سحب الكل + حالة مرفوض.
- **أدوار بفرض خادمي** (لا واجهة فقط): مدير عام `admin` (كل
  شيء)، مسجّل `registrar` (الطلاب فقط)، أستاذ `teacher`
  (الدروس فقط). المدير العام ينشئ حسابات الأدوار يدويًا أو
  برابط دعوة لمرة واحدة صالح 48 ساعة (`invite.html` في
  الواجهة)، ويغيّر أدوارهم (تُلغى جلساتهم عند التغيير).
- **حساب المدير العام الأول**: بريد في `ADMIN_EMAILS` **+ رمز
  الإدارة السري** `ADMIN_SIGNUP_CODE` (سرّ في Cloudflare،
  16 حرفًا فأكثر، لا يُكتب في المستودع أبدًا). البريد وحده لا
  يمنح الإدارة، وبدون ضبط السرّ يُرفض تسجيل بريد الإدارة أصلًا
  (fail-closed)، والدخول لا يرقّي أي حساب أبدًا.
- **دروس**: رفع فيديو إلى R2 على أجزاء (multipart، حتى 2GB)،
  أو درس يوتيوب، مع وصف وغلاف (`cover_key` في R2) وتعديل
  وإخفاء/إظهار واستبدال فيديو وحذف (يحذف ملف R2 لغير يوتيوب).
  للمدير العام والأستاذ فقط.
- **مشاهدة**: للممنوحة لهم أهلية المسار والمسجّلين فيه فقط.
  رابط بث قصير (10 دقائق) مربوط بالجلسة وبصمة الجهاز/الشبكة
  ويُجدَّد أثناء المشاهدة، وبث Range. دروس يوتيوب تُضمَّن في
  الواجهة ولا تمر بهذا الرابط.
- **إعادة تعيين كلمة مرور طالب** من الإدارة/المسجّل: تُلغى
  جلسات الطالب فورًا، والإدارة تسلّمه الكلمة الجديدة بنفسها.

## أهم المسارات

| المسار | من | دوره |
|---|---|---|
| `GET /api/health`، `GET /api/tracks` | عام | صحة الخدمة وقائمة المسارات |
| `POST /api/auth/signup` / `login` / `logout`، `GET /api/auth/me` | عام/مسجّل | الحساب والجلسة |
| `POST /api/auth/google-admin` | إدارة | دخول Google (معطّل حتى الإعداد، يرد 501) |
| `POST /api/auth/forgot` | عام | يرد 501: لا استعادة بالبريد بعد |
| `POST /api/auth/invite/accept` | حامل الدعوة | قبول دعوة دور |
| `GET /api/me/dashboard`، `POST /api/enrollments` | طالب | اللوحة والتسجيل في مسار ممنوح |
| `POST /api/videos/:id/stream-token` (+`/renew`)، `GET /api/videos/:id/stream`، `GET /api/videos/:id/cover` | طالب ممنوح | رابط البث والبث والغلاف |
| `GET /api/admin/students`، `POST /api/admin/students/:id/access`، `.../reset-password`، `.../approve`، `.../reject` | مدير عام/مسجّل | الطلاب والأهلية وكلمات المرور |
| `GET/POST /api/admin/staff`، `POST /api/admin/staff/invite`، `POST /api/admin/staff/:id/role` | مدير عام | حسابات الأدوار والدعوات |
| `GET /api/admin/videos`، `POST /api/admin/videos/youtube`، `.../init`، `PUT .../part`، `.../complete`، `.../abort`، `PATCH/DELETE /api/admin/videos/:id`، `PUT .../cover`، `POST .../visibility`، `POST .../replace-init`/`replace-complete`/`replace-abort` | مدير عام/أستاذ | الدروس رفعًا وتعديلًا وحذفًا |

## التشغيل والاختبار محليًا

```bash
cd backend
npm install   # wrangler فقط (devDependency)
npm test      # node --test test/api.test.js — يحاكي D1 وR2
npm run dev   # wrangler dev
```

سرّ الإدارة محليًا في `backend/.dev.vars`
(`ADMIN_SIGNUP_CODE=...`) ولا يُدفع أبدًا. الاختبارات 9
(ناجحة 9/9 على كود `main` بتاريخ 2026-12-21) وتغطي التدفق
الكامل والأمان وحماية المحتوى؛ لا تغطي بعد الأدوار والدعوات
وتعديل/إخفاء/غلاف/استبدال الدرس ودرس يوتيوب ورقم الطالب.

## النشر

يدوي بـ`wrangler` من `backend/`:

```bash
npm run db:init   # تطبيق schema.sql على D1 البعيدة
npm run deploy    # wrangler deploy
```

- تنبيه صريح (تحقق 2026-12-21): **لا workflow منشور في
  المستودع لنشر الخادم**؛ دفع تعديل في `backend/` لا ينشر
  الـWorker وحده. إن أُضيف workflow لاحقًا فأسرار Actions
  بأسمائها فقط: `CLOUDFLARE_ACCOUNT_ID` و
  `CLOUDFLARE_API_TOKEN` (Workers Scripts Edit وD1 Edit و
  R2 Edit).
- `wrangler.toml` يحمل ربطي `DB` و`VIDEOS` ومتغيري
  `ADMIN_EMAILS` و`ALLOWED_ORIGINS`. قيمة `database_id`
  الحقيقية في ملف المستودع البعيد؛ لا تنسخها في التوثيق.
- اضبط سرّ رمز الإدارة مرة واحدة في Cloudflare: Workers &
  Pages → `noor-api` → Settings → Variables and Secrets →
  Secret باسم `ADMIN_SIGNUP_CODE`، أو
  `wrangler secret put ADMIN_SIGNUP_CODE`. القيمة تختارها
  الإدارة بنفسها ولا تُرسل في المحادثة ولا تُحفظ في المستودع.
- تأكد أن عنوان الـWorker المنشور يطابق `window.NOOR_API_BASE`
  في `../js/config.js`، وأن نطاق الواجهة في `ALLOWED_ORIGINS`.
- مخطط أحدث من `schema.sql` (`cover_key`، `staff_invites`
  وأعمدة أخرى) يضيفه `ensureSchema` وقت التشغيل؛ عند إضافة
  عمود جديد حدّث الاثنين معًا.

## حدود صريحة

- استعادة كلمة المرور بالبريد غير مفعّلة (لا خدمة بريد مربوطة)؛
  الـAPI يرد 501 برسالة واضحة، والبديل واتساب الإدارة +
  إعادة تعيين من اللوحة.
- دخول Google للإدارة فقط، مهيّأ في الكود ومعطّل حتى إعداد
  Firebase (`FIREBASE_PROJECT_ID` غير مضبوط و
  `NOOR_FIREBASE_CONFIG = null`): الخطوات في
  [`GOOGLE-ADMIN-SETUP.md`](GOOGLE-ADMIN-SETUP.md). بدونه يرد
  الخادم 501 والدخول العادي يعمل.
- لا دفع/اشتراكات: الوصول للدروس بمنح الإدارة فقط.
- حماية المحتوى خفيفة (رابط قصير مربوط بالجلسة/الجهاز وحد ثلاثة
  أجهزة لحساب الطالب والإدارة)، ليست تشفيرًا كاملًا، ولا تشمل دروس
  يوتيوب.
