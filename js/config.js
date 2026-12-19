/* عنوان خادم Noor Pro Academy (Cloudflare Worker).
   غيّره هنا فقط إذا تغيّر رابط النشر. */
window.NOOR_API_BASE = "https://noor-api.amarnasir632.workers.dev";

/* دخول الإدارة عبر Google (Firebase Auth): املأ هذا الكائن بإعدادات تطبيق
   الويب من Firebase Console ثم اضبط FIREBASE_PROJECT_ID في Worker.
   بدونه يبقى زر Google مخفيًا تمامًا والدخول العادي يعمل.
   خطوات التفعيل كاملة في backend/GOOGLE-ADMIN-SETUP.md
   window.NOOR_FIREBASE_CONFIG = { apiKey:"...", authDomain:"<project>.firebaseapp.com",
     projectId:"<project>", appId:"..." }; */
window.NOOR_FIREBASE_CONFIG = null;
