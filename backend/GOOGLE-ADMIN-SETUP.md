# تفعيل دخول الإدارة عبر Google — قائمة الإعداد فقط

الكود جاهز ومخفي حتى تكتمل هذه الخطوات؛ لا تغيير برمجي بعدها.
الزر يظهر تلقائيًا في صفحة الدخول عند وضع إعدادات Firebase، والخادم
يقبل بريد الإدارة الموثّق فقط، والدخول بالبريد وكلمة المرور يبقى يعمل.

الحالة الحالية (تحقق 2026-12-21): **غير مفعّل** —
`window.NOOR_FIREBASE_CONFIG = null` في `js/config.js`،
و`FIREBASE_PROJECT_ID` غير مضبوط في Worker (سطر معلّق في
`wrangler.toml`)، فزر Google مخفي والخادم يرد 501 على
`POST /api/auth/google-admin`. لا تدّعِ تفعيله قبل إتمام
الخطوات أدناه واختبارها.

## يلزم من عمار / الأكاديمية
1. حساب Google حقيقي للإدارة (Gmail أو Google Workspace). بريد
   info@alwarithtech.com يعمل فقط إن كان حساب Workspace فعليًا؛
   وإلا يلزم بريد Gmail للإدارة يُضاف إلى ADMIN_EMAILS.
2. إنشاء مشروع Firebase بحساب الإدارة (مجاني، بلا بطاقة).
3. في Firebase: Authentication ← Sign-in method ← تفعيل Google.
4. في Authentication ← Settings ← Authorized domains: إضافة
   amarnasir632-bit.github.io (وأي نطاق رسمي لاحق للأكاديمية).
5. إضافة تطبيق ويب في المشروع ونسخ إعداداته: apiKey وauthDomain
   وprojectId وappId (ليست أسرارًا، تُوضع في js/config.js).
6. ضبط متغير FIREBASE_PROJECT_ID في Worker noor-api بقيمة projectId،
   والتأكد أن ADMIN_EMAILS يحمل بريد إدارة Google الحقيقي.
7. النشر خادمًا وواجهة معًا، ثم اختبار دخول الإدارة بـGoogle وبريد
   غير إدارة (يجب أن يُرفض) قبل إعلان التفعيل.
