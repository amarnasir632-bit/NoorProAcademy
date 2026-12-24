// Noor Pro Academy API — Cloudflare Worker + D1 + R2
// Auth (PBKDF2 + hashed session tokens), enrollments, admin video upload to R2
// (chunked multipart for large lessons), enrolled-only streaming with Range.

const TRACKS = [
  { id: "english", title: "اللغة الإنجليزية", badge: "EN" },
  { id: "arabic", title: "اللغة العربية", badge: "AR" },
  { id: "computer", title: "الحاسوب", badge: "IT" },
];
const SESSION_DAYS = 30;
// حماية محتوى خفيفة (قبل التشفير الكامل لاحقًا): رابط بث قصير العمر
// مربوط بحساب الطالب وجلسته وبصمة جهازه/شبكته، يُجدَّد أثناء المشاهدة.
const STREAM_TOKEN_MINUTES = 10;
const MAX_DEVICE_SESSIONS = 3; // ثلاثة أجهزة لكل حساب طالب أو إدارة، والرابع يُرفض
const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024; // 2GB ceiling; R2 multipart handles it in parts
const VIDEO_TYPES = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
const EXT_VIDEO_TYPES = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" };

const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const now = () => Math.floor(Date.now() / 1000);
const uid = () => crypto.randomUUID();

async function sha256(text) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}
async function hashPassword(password, saltB64) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256);
  return { hash: b64(bits), salt: b64(salt.buffer) };
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function corsHeaders(env, req) {
  const origin = req.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS ||
    "https://amarnasir632-bit.github.io,http://localhost:8000,http://127.0.0.1:8000")
    .split(",").map((s) => s.trim());
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0],
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization,Content-Type,Range",
    "Access-Control-Expose-Headers": "Content-Range,Accept-Ranges,Content-Length",
    "Vary": "Origin",
  };
}
const json = (env, req, data, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff", ...corsHeaders(env, req), ...extraHeaders },
  });
const fail = (env, req, status, message) => json(env, req, { error: message }, status);

async function body(req) {
  // أجسام JSON هنا صغيرة دائمًا (رفع الملفات مسارات منفصلة): حدّ يمنع
  // استنزاف الذاكرة بجسم ضخم قبل التحليل.
  if (Number(req.headers.get("Content-Length") || 0) > 65536) return {};
  try { return await req.json(); } catch { return {}; }
}
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || "");
// الاسم يُعرض في قائمة الإدارة والعلامة المائية: لا وسوم ولا طول مفرط،
// والدفاع طبقتان (رفض خادمي + تهريب عند العرض في الواجهة).
const validName = (n) => n.length >= 1 && n.length <= 40 && !/[<>\u0000-\u001f\u007f]/.test(n);
const COMMON_PASSWORDS = new Set(["12345678","123456789","1234567890","87654321",
  "password","password1","password123","qwerty123","qwertyuiop","11111111","00000000",
  "abcd1234","letmein123","admin123","iloveyou","football","sunshine","princess",
  "welcome1","shadow123","superman","trustno1","noor1234","academy1"]);
const PASSWORD_MSG = "كلمة المرور ضعيفة أو شائعة. اختر 8 أحرف على الأقل تجمع نوعين: حروف وأرقام أو رموز، وتجنب الكلمات الشائعة.";
function validPassword(pw) {
  if (!pw || pw.length < 8 || pw.length > 128) return false;
  if (COMMON_PASSWORDS.has(pw.toLowerCase())) return false;
  if (/^(.)\1+$/.test(pw)) return false;
  const kinds = [/\p{L}/u, /\d/, /[^\p{L}\d\s]/u].filter((r) => r.test(pw)).length;
  return kinds >= 2 || pw.length >= 14;
}

// رقم الطالب: NOR + سنة التسجيل (رقمان) + شهره + 4 أرقام عشوائية فريدة،
// مثال NOR26128473. السنة/الشهر بتوقيت السودان (UTC+2).
function makeStudentNumber(createdAt) {
  const d = new Date((createdAt + 2 * 3600) * 1000);
  const yy = String(d.getUTCFullYear() % 100).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const rand = String(crypto.getRandomValues(new Uint16Array(1))[0] % 9000 + 1000);
  return `NOR${yy}${mm}${rand}`;
}
async function assignStudentNumber(env, userId, createdAt) {
  for (let i = 0; i < 30; i++) {
    const num = makeStudentNumber(createdAt);
    try {
      const res = await env.DB.prepare(
        "UPDATE users SET student_number=? WHERE id=? AND student_number IS NULL")
        .bind(num, userId).run();
      const row = await env.DB.prepare(
        "SELECT student_number FROM users WHERE id=?").bind(userId).first();
      if (row && row.student_number) return row.student_number;
      if (res) return num;
    } catch (e) {
      if (!/unique|constraint/i.test(String(e && e.message || e))) throw e;
    }
  }
  return null;
}

// Existing D1 databases predate approval/Google linking. Add columns lazily
// (schema.sql covers fresh databases); existing users default to approved so
// nobody already using the academy is locked out by this change.
const schemaReadyByDb = new WeakMap();
function ensureSchema(env) {
  let schemaReady = schemaReadyByDb.get(env.DB);
  if (!schemaReady) {
    schemaReady = (async () => {
      for (const ddl of [
        "ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'",
        "ALTER TABLE users ADD COLUMN status_updated_at INTEGER",
        "ALTER TABLE users ADD COLUMN status_updated_by TEXT",
        "ALTER TABLE users ADD COLUMN google_sub TEXT",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL",
        "CREATE INDEX IF NOT EXISTS idx_users_status_created ON users(status, created_at)",
        "ALTER TABLE users ADD COLUMN chosen_track_id TEXT",
        `CREATE TABLE IF NOT EXISTS chosen_tracks (
           user_id TEXT NOT NULL REFERENCES users(id), track_id TEXT NOT NULL,
           created_at INTEGER NOT NULL, PRIMARY KEY (user_id, track_id))`,
        `INSERT OR IGNORE INTO chosen_tracks(user_id,track_id,created_at)
           SELECT id,chosen_track_id,created_at FROM users WHERE chosen_track_id IS NOT NULL`,
        `CREATE TABLE IF NOT EXISTS access_grants (
           user_id TEXT NOT NULL REFERENCES users(id), track_id TEXT NOT NULL,
           granted_by TEXT, granted_at INTEGER NOT NULL,
           revoked_by TEXT, revoked_at INTEGER,
           PRIMARY KEY (user_id, track_id))`,
        `CREATE TABLE IF NOT EXISTS access_audit (
           id TEXT PRIMARY KEY, user_id TEXT NOT NULL, track_id TEXT NOT NULL,
           action TEXT NOT NULL, actor_id TEXT, created_at INTEGER NOT NULL)`,
        "CREATE INDEX IF NOT EXISTS idx_access_audit_user ON access_audit(user_id, created_at)",
        "ALTER TABLE sessions ADD COLUMN device_key TEXT",
        "ALTER TABLE sessions ADD COLUMN last_seen_at INTEGER",
        "ALTER TABLE stream_tokens ADD COLUMN session_hash TEXT",
        "ALTER TABLE stream_tokens ADD COLUMN client_hash TEXT",
        "ALTER TABLE videos ADD COLUMN youtube_id TEXT",
        "ALTER TABLE videos ADD COLUMN description TEXT",
        "ALTER TABLE videos ADD COLUMN is_free INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE videos ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE videos ADD COLUMN cover_key TEXT",
        `CREATE TABLE IF NOT EXISTS staff_invites (
           token_hash TEXT PRIMARY KEY, role TEXT NOT NULL, created_by TEXT,
           email TEXT, expires_at INTEGER NOT NULL, used_at INTEGER, created_at INTEGER NOT NULL)`,
        // دعوات قديمة بلا بريد مربوط تبقى email=NULL وتُرفض عند القبول
        // (fail-closed)؛ الإدارة تصدر رابطًا جديدًا مربوطًا بالبريد المقصود.
        "ALTER TABLE staff_invites ADD COLUMN email TEXT",
        // عدّادات محاولات الدخول/رمز الإدارة/الدعوة: مفاتيح مُجزّأة فقط،
        // لا بريد ولا عنوان شبكة خام في القاعدة.
        `CREATE TABLE IF NOT EXISTS auth_attempts (
           key_hash TEXT PRIMARY KEY, failures INTEGER NOT NULL,
           window_started_at INTEGER NOT NULL, locked_until INTEGER NOT NULL DEFAULT 0,
           updated_at INTEGER NOT NULL)`,
        // علامات ترحيل دائمة: منح ما قبل الإسناد يحدث مرة واحدة فقط،
        // لا مع كل isolate جديد (كان يعيد منح مسارات لم تُمنح أصلًا
        // لطالب مُنح جزئيًا وصارت حالته approved).
        `CREATE TABLE IF NOT EXISTS schema_meta (
           key TEXT PRIMARY KEY, value TEXT, created_at INTEGER NOT NULL)`,
        "ALTER TABLE users ADD COLUMN student_number TEXT",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_student_number ON users(student_number) WHERE student_number IS NOT NULL",
        `CREATE TABLE IF NOT EXISTS audit_log (
           id TEXT PRIMARY KEY, actor_id TEXT, action TEXT NOT NULL,
           target_type TEXT, target_id TEXT, detail TEXT,
           created_at INTEGER NOT NULL)`,
        "CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at)",
        `CREATE TABLE IF NOT EXISTS teacher_tracks (
           user_id TEXT NOT NULL REFERENCES users(id), track_id TEXT NOT NULL,
           granted_by TEXT, created_at INTEGER NOT NULL,
           PRIMARY KEY (user_id, track_id))`,
      ]) {
        try { await env.DB.prepare(ddl).run(); }
        catch (e) { if (!/duplicate column|already exists/i.test(String(e && e.message || e))) throw e; }
      }
      // مبدأ الإسناد: المعتمدون قبل هذا التغيير يبقون ممنوحين لكل المسارات،
      // والمعلّقون بلا أهلية. INSERT OR IGNORE يجعلها آمنة عند التكرار ولا
      // يعيد منح من سُحبت أهليته (الصف موجود وrevoked_at مضبوط).
      const backfillMark = await env.DB.prepare(
        "SELECT key FROM schema_meta WHERE key='access_grants_backfill_v1'").first();
      if (!backfillMark) {
        // قاعدة حية فيها منح قائم أصلًا: الترحيل حدث في الماضي، فلا
        // نعيد المنح الآن (قد يمنح مسارات لم تقصدها الإدارة) ونكتفي
        // بوضع العلامة. قاعدة قديمة بلا أي منح: منح مرة واحدة ثم علامة.
        const existing = await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM access_grants").first();
        if (!existing || !existing.n)
          for (const t of TRACKS)
            await env.DB.prepare(
              `INSERT OR IGNORE INTO access_grants(user_id,track_id,granted_by,granted_at)
               SELECT id,?,NULL,? FROM users WHERE role='student' AND COALESCE(status,'approved')='approved'`)
              .bind(t.id, now()).run();
        await env.DB.prepare(
          "INSERT OR IGNORE INTO schema_meta(key,value,created_at) VALUES('access_grants_backfill_v1',?,?)")
          .bind(existing && existing.n ? "skipped-existing-grants" : "applied", now()).run();
      }
      // ترقيم الطلاب القدامى بلا رقم (الجدد يُرقَّمون عند التسجيل)
      const unnumbered = (await env.DB.prepare(
        "SELECT id,created_at FROM users WHERE role='student' AND student_number IS NULL ORDER BY created_at ASC")
        .all()).results;
      for (const u of unnumbered) await assignStudentNumber(env, u.id, u.created_at);
      // لا ترقية تلقائية بالبريد أبدًا (إصلاح P0 2026-12-23): دور أي حساب
      // كما هو في القاعدة بقرار إدارة سابقة؛ حسابا info@/admin@ إن كانا
      // admin أصلًا يبقيان كما هما، وحساب طالب بأحدهما لا يُرقّى هنا ولا
      // عند الدخول. الترقية بقرار مدير قائم (إنشاء/تغيير دور) أو بريد
      // Google موثّق فقط.
      await env.DB.prepare("DELETE FROM auth_attempts WHERE updated_at<?")
        .bind(now() - 86400).run();
    })().catch((e) => { schemaReadyByDb.delete(env.DB); throw e; });
    schemaReadyByDb.set(env.DB, schemaReady);
  }
  return schemaReady;
}

async function currentUser(env, req) {
  const auth = req.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id,u.first_name,u.last_name,u.email,u.role,u.status,u.chosen_track_id,u.student_number,
            s.token_hash AS session_hash, s.last_seen_at AS session_last_seen
     FROM sessions s
     JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`)
    .bind(await sha256(token), now()).first();
  if (!row) return null;
  // حدّث آخر نشاط على فترات متباعدة حتى لا تحجز جلسة خاملة مكان جهاز فعلي،
  // دون كتابة في قاعدة البيانات مع كل طلب.
  if (!row.session_last_seen || row.session_last_seen < now() - 600)
    await env.DB.prepare("UPDATE sessions SET last_seen_at=? WHERE token_hash=?")
      .bind(now(), row.session_hash).run();
  return row;
}
const publicUser = (u) => ({
  id: u.id, name: `${u.first_name} ${u.last_name}`.trim(),
  firstName: u.first_name, lastName: u.last_name, email: u.email, role: u.role,
  status: u.status || "approved",
  studentNumber: u.student_number || u.studentNumber || null,
  chosenTrackId: u.chosen_track_id || null,
  chosenTrackIds: u.chosenTrackIds || (u.chosen_track_id ? [u.chosen_track_id] : []),
  grantedTracks: u.grantedTracks || [],
});
async function grantedTracks(env, user) {
  if (user.role === "admin") return TRACKS.map((t) => t.id);
  const rows = (await env.DB.prepare(
    "SELECT track_id FROM access_grants WHERE user_id=? AND revoked_at IS NULL")
    .bind(user.id).all()).results;
  return rows.map((r) => r.track_id);
}
const withAccess = async (env, user) => ({ ...user, grantedTracks: await grantedTracks(env, user),
  chosenTrackIds: await chosenTracks(env, user) });
async function chosenTracks(env, user) {
  const rows = (await env.DB.prepare(
    "SELECT track_id FROM chosen_tracks WHERE user_id=? ORDER BY created_at, track_id")
    .bind(user.id).all()).results;
  const ids = TRACKS.map((t) => t.id).filter((id) => rows.some((r) => r.track_id === id));
  return ids.length ? ids : (user.chosen_track_id ? [user.chosen_track_id] : []);
}
// بصمة العميل: عنوان الشبكة + متصفح الجهاز. رابط البث مربوط بها، فإذا
// شُورك الرابط لجهاز/شبكة أخرى لا يعمل. shortcut: طالبان خلف نفس الشبكة
// وبنفس المتصفح قد يتطابقان؛ التشفير الكامل لاحقًا يغلق هذه الثغرة.
const clientIp = (req) => req.headers.get("CF-Connecting-IP") ||
  (req.headers.get("X-Forwarded-For") || "").split(",")[0].trim();
async function clientHash(req) {
  return sha256(clientIp(req) + "|" + (req.headers.get("User-Agent") || ""));
}
// مفتاح الجهاز لحد الجلسات: معرّف جهاز ثابت من المتصفح إن وُجد، وإلا البصمة.
// إعادة الدخول من نفس الجهاز تستبدل جلسته القديمة ولا تُحسب جهازًا جديدًا.
async function deviceKey(req, deviceId) {
  const id = String(deviceId || "").trim().slice(0, 80);
  return id ? sha256("dev:" + id) : sha256("fp:" + await clientHash(req));
}
// يرجع رمز الجلسة، أو null إذا تجاوز حساب الطالب أو الإدارة حد الأجهزة.
async function newSession(env, userId, req, deviceId, role) {
  const key = req ? await deviceKey(req, deviceId) : null;
  await env.DB.prepare("DELETE FROM sessions WHERE user_id=? AND expires_at<=?")
    .bind(userId, now()).run();
  if (key) await env.DB.prepare("DELETE FROM sessions WHERE user_id=? AND device_key=?")
    .bind(userId, key).run();
  if (role === "student" || role === "admin") {
    // الحد على الأجهزة الفعلية لا على صفوف الجلسات: جلسات قديمة بلا معرّف
    // جهاز، ومكررات لنفس الجهاز، وجلسات خاملة أسبوعًا كانت تحجز أماكن
    // وترفض جهازًا ثانيًا حقيقيًا. نظّفها قبل العدّ.
    await env.DB.prepare(
      "DELETE FROM sessions WHERE user_id=? AND (device_key IS NULL OR device_key='')")
      .bind(userId).run();
    await env.DB.prepare(
      `DELETE FROM sessions WHERE user_id=? AND token_hash NOT IN (
         SELECT token_hash FROM (
           SELECT token_hash, ROW_NUMBER() OVER (
             PARTITION BY device_key
             ORDER BY COALESCE(last_seen_at, created_at) DESC, created_at DESC
           ) AS rn FROM sessions WHERE user_id=?
         ) WHERE rn=1)`)
      .bind(userId, userId).run();
    await env.DB.prepare(
      "DELETE FROM sessions WHERE user_id=? AND COALESCE(last_seen_at, created_at)<?")
      .bind(userId, now() - 7 * 86400).run();
    const row = await env.DB.prepare(
      "SELECT COUNT(DISTINCT device_key) AS n FROM sessions WHERE user_id=?")
      .bind(userId).first();
    if (row && row.n >= MAX_DEVICE_SESSIONS) {
      if (role !== "admin") return null;
      // الإدارة لا تُقفل خارج حسابها بجلسات متراكمة: دخول جديد يطرد أقدم
      // جلسة خاملة ويبقى الحد ثلاثة أجهزة نشطة. الطالب يبقى الرابع مرفوضًا.
      await env.DB.prepare(
        `DELETE FROM sessions WHERE user_id=? AND token_hash IN (
           SELECT token_hash FROM sessions WHERE user_id=?
           ORDER BY COALESCE(last_seen_at, created_at) ASC, created_at ASC
           LIMIT ?)`)
        .bind(userId, userId, row.n - MAX_DEVICE_SESSIONS + 1).run();
    }
  }
  const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  await env.DB.prepare(
    "INSERT INTO sessions(token_hash,user_id,expires_at,created_at,device_key,last_seen_at) VALUES(?,?,?,?,?,?)")
    .bind(await sha256(token), userId, now() + SESSION_DAYS * 86400, now(), key, now()).run();
  return token;
}
const SESSION_LIMIT_MSG =
  "حسابك مسجّل الدخول على ثلاثة أجهزة بالفعل. سجّل الخروج من أحد الأجهزة ثم حاول مرة أخرى، أو تواصل مع إدارة الأكاديمية.";
// بريدا إدارة المالك مثبّتان في الكود نفسه حتى لو غاب ADMIN_EMAILS من
// إعدادات الـWorker الحي. البريد وحده لا يمنح أي دور: القائمة تُستعمل فقط
// لحماية تسجيل أول مدير عام (برمز سري، ولا مدير معتمد في القاعدة بعد)،
// ولدخول Google ببريد موثّق، ولمنع قبول دعوة فريق ببريد المالك. من صار
// admin في القاعدة بقرار إدارة يبقى admin، وغيره لا يُرقّى تلقائيًا أبدًا.
const OWNER_ADMIN_EMAILS = ["info@alwarithtech.com", "admin@alwarithtech.com"];
const adminEmails = (env) => [...new Set([...OWNER_ADMIN_EMAILS,
  ...(env.ADMIN_EMAILS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)])];
const isAdminEmail = (env, email) => adminEmails(env).includes(email);

// Admin role is NEVER granted by email alone. The secret code only
// bootstraps the FIRST approved admin (no approved admin in DB yet);
// afterwards admin accounts are created by an existing admin. Fail closed
// when the secret is missing or too short.
async function validAdminCode(env, code) {
  const secret = String(env.ADMIN_SIGNUP_CODE || "");
  if (secret.length < 16 || !code) return false;
  return timingSafeEqual(await sha256(String(code)), await sha256(secret));
}

// ---- حد محاولات المصادقة (دخول/رمز إدارة/دعوة) ----
// نافذة 15 دقيقة وقفل 15 دقيقة، بعدّادات ذرّية في D1 بمفاتيح مُجزّأة.
// shortcut: عدّاد في D1 لا في KV/Rate Limiting binding؛ كافٍ لحجم الأكاديمية،
// والترقية لـbinding مخصصة إن كبرت المحاولات أو صار القفل يزعج شبكة مشتركة.
const AUTH_WINDOW_SECONDS = 900;
const AUTH_LOCK_SECONDS = 900;
const attemptKey = (scope, id) => sha256(scope + ":" + id);
async function lockedFor(env, keys) {
  if (!keys.length) return 0;
  const row = await env.DB.prepare(
    `SELECT MAX(locked_until) AS locked_until FROM auth_attempts
     WHERE key_hash IN (${keys.map(() => "?").join(",")})`).bind(...keys).first();
  return row && row.locked_until > now() ? row.locked_until - now() : 0;
}
async function recordAuthFailure(env, entries) {
  const t = now(), cutoff = t - AUTH_WINDOW_SECONDS;
  for (const { key, max } of entries)
    await env.DB.prepare(
      `INSERT INTO auth_attempts(key_hash,failures,window_started_at,locked_until,updated_at)
       VALUES(?,1,?,0,?)
       ON CONFLICT(key_hash) DO UPDATE SET
         failures=CASE WHEN auth_attempts.window_started_at<=? THEN 1
                       ELSE auth_attempts.failures+1 END,
         window_started_at=CASE WHEN auth_attempts.window_started_at<=? THEN ?
                                ELSE auth_attempts.window_started_at END,
         locked_until=CASE WHEN (CASE WHEN auth_attempts.window_started_at<=? THEN 1
                                      ELSE auth_attempts.failures+1 END)>=? THEN ?
                           ELSE auth_attempts.locked_until END,
         updated_at=?`)
      .bind(key, t, t, cutoff, cutoff, t, cutoff, max, t + AUTH_LOCK_SECONDS, t).run();
}
async function clearAuthAttempts(env, keys) {
  if (!keys.length) return;
  await env.DB.prepare(
    `DELETE FROM auth_attempts WHERE key_hash IN (${keys.map(() => "?").join(",")})`)
    .bind(...keys).run();
}
const tooManyAttempts = (env, req, retryAfter) => json(env, req, {
  error: `محاولات كثيرة غير ناجحة. حاول مرة أخرى بعد ${Math.ceil(retryAfter / 60)} دقيقة.`,
  retryAfterSeconds: retryAfter,
}, 429, { "Retry-After": String(retryAfter) });
// حد معدل عام للمسارات العامة (تسجيل/استعادة/Google/دعوة): يعدّ كل
// محاولة لا الفاشلة فقط، بنفس عدّادات D1 المُجزّأة. يرجع ثواني الانتظار
// أو 0. حدود سخية للشبكة المشتركة (NAT) وأضيق للبريد الواحد.
async function rateLimit(env, entries) {
  const retry = await lockedFor(env, entries.map((e) => e.key));
  if (retry) return retry;
  await recordAuthFailure(env, entries);
  return 0;
}
const ipOf = (req) => clientIp(req) || "unknown";

async function signup(env, req) {
  const b = await body(req);
  const firstName = String(b.firstName || "").trim();
  const lastName = String(b.lastName || "").trim();
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  const signupRetry = await rateLimit(env, [
    { key: await attemptKey("signup-ip", ipOf(req)), max: 30 },
    { key: await attemptKey("signup-email", email), max: 10 },
  ]);
  if (signupRetry) return tooManyAttempts(env, req, signupRetry);
  if (!validName(firstName) || !validName(lastName))
    return fail(env, req, 400, "يرجى إدخال اسم صحيح (40 حرفًا كحد أقصى لكل جزء، دون رموز < أو >).");
  if (!validEmail(email)) return fail(env, req, 400, "يرجى إدخال بريد إلكتروني صحيح.");
  if (!validPassword(password)) return fail(env, req, 400, PASSWORD_MSG);
  if (b.terms !== true) return fail(env, req, 400, "يرجى الموافقة على الشروط والأحكام للمتابعة.");
  const trackIds = [...new Set((Array.isArray(b.trackIds) ? b.trackIds : [b.trackId])
    .map((v) => String(v || "")))];
  const trackId = trackIds[0] || "";
  const adminEmailPre = isAdminEmail(env, email);
  if (!adminEmailPre && (!trackIds.length || trackIds.some((id) => !TRACKS.some((t) => t.id === id))))
    return fail(env, req, 400, "اختر منهجًا واحدًا على الأقل لإنشاء الحساب.");
  const exists = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
  if (exists) return fail(env, req, 409, "تعذر إنشاء الحساب بهذا البريد. إن كان لديك حساب سجّل دخولك، أو جرّب بريدًا آخر.");
  const adminEmail = isAdminEmail(env, email);
  if (adminEmail) {
    // أول مدير عام فقط: ما دام في القاعدة مدير معتمد (حسابا المالك
    // الحاليان مثلًا) فلا تسجيل إدارة ذاتيًا ولو بالرمز السري؛ حساب إدارة
    // جديد ينشئه مدير قائم بقراره من لوحة الحسابات.
    const admins = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE role='admin' AND COALESCE(status,'approved')='approved'")
      .first();
    if (admins && admins.n > 0)
      return fail(env, req, 403, "حساب الإدارة لا يُسجَّل ذاتيًا. ينشئه مدير عام قائم من لوحة الحسابات.");
    const codeKey = await attemptKey("signup-admin", email + "|" + (clientIp(req) || "unknown"));
    const retry = await lockedFor(env, [codeKey]);
    if (retry) return tooManyAttempts(env, req, retry);
    if (!(await validAdminCode(env, b.adminCode))) {
      await recordAuthFailure(env, [{ key: codeKey, max: 5 }]);
      return fail(env, req, 403, "تسجيل حساب الإدارة يتطلب رمز الإدارة السري الصحيح.");
    }
    await clearAuthAttempts(env, [codeKey]);
  }
  const { hash, salt } = await hashPassword(password);
  const id = uid();
  const role = adminEmail ? "admin" : "student";
  const status = role === "admin" ? "approved" : "pending";
  await env.DB.prepare(
    "INSERT INTO users(id,first_name,last_name,email,password_hash,password_salt,role,status,chosen_track_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .bind(id, firstName, lastName, email, hash, salt, role, status,
      role === "student" ? trackId : null, now()).run();
  if (role === "student")
    for (const tid of trackIds)
      await env.DB.prepare(
        "INSERT OR IGNORE INTO chosen_tracks(user_id,track_id,created_at) VALUES(?,?,?)")
        .bind(id, tid, now()).run();
  const studentNumber = role === "student" ? await assignStudentNumber(env, id, now()) : null;
  const user = { id, first_name: firstName, last_name: lastName, email, role, status, studentNumber,
    chosen_track_id: role === "student" ? trackId : null,
    chosenTrackIds: role === "student" ? trackIds : [], grantedTracks: [] };
  // مبدأ الإسناد: الحساب يعمل ويدخل فورًا، والدروس مقفولة حتى تمنح الإدارة الأهلية
  return json(env, req, {
    token: await newSession(env, id, req, b.deviceId, role), user: publicUser(user),
    ...(status === "pending" ? { awaitingAccess: true,
      message: "تم إنشاء حسابك. الدروس بانتظار منح الوصول من الإدارة." } : {}),
  }, 201);
}

async function login(env, req) {
  const b = await body(req);
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  // حد المحاولات: 5 فاشلة/15دقيقة لنفس البريد+الشبكة، 20 للبريد من أي
  // شبكة (تخمين موزع)، 50 للشبكة الواحدة (حشو حسابات)؛ القفل 15 دقيقة
  // ولا يمتد بمحاولات أثناءه. الدخول الصحيح يصفّر عدّادي البريد.
  const ip = clientIp(req) || "unknown";
  const emailIpKey = await attemptKey("login-email-ip", email + "|" + ip);
  const emailKey = await attemptKey("login-email", email);
  const ipKey = await attemptKey("login-ip", ip);
  const retry = await lockedFor(env, [emailIpKey, emailKey, ipKey]);
  if (retry) return tooManyAttempts(env, req, retry);
  const failures = [
    { key: emailIpKey, max: 5 }, { key: emailKey, max: 20 }, { key: ipKey, max: 50 }];
  const u = await env.DB.prepare("SELECT * FROM users WHERE email=?").bind(email).first();
  if (!u) { await hashPassword(password, b64(new Uint8Array(16).buffer));
    await recordAuthFailure(env, failures);
    return fail(env, req, 401, "البريد الإلكتروني أو كلمة المرور غير صحيحة."); }
  const { hash } = await hashPassword(password, u.password_salt);
  if (!timingSafeEqual(hash, u.password_hash)) {
    await recordAuthFailure(env, failures);
    return fail(env, req, 401, "البريد الإلكتروني أو كلمة المرور غير صحيحة.");
  }
  await clearAuthAttempts(env, [emailIpKey, emailKey]);
  // الدخول لا يرقّي أي حساب أبدًا: الدور والحالة كما في القاعدة. حساب
  // المالك إن كان admin أصلًا يدخل إدارة كالمعتاد دون أي تغيير.
  if ((u.status || "approved") === "rejected")
    return json(env, req, {
      error: "لم تتم الموافقة على حسابك. تواصل مع إدارة الأكاديمية.",
      accountStatus: "rejected",
    }, 403);
  // حساب فريق قُبل بدعوة وبانتظار اعتماد المدير العام: لا دخول قبل الاعتماد
  if (u.role !== "student" && (u.status || "approved") !== "approved")
    return json(env, req, {
      error: "حسابك بانتظار اعتماد المدير العام. سيصلك خبر الاعتماد من الإدارة.",
      accountStatus: u.status || "pending",
    }, 403);
  const token = await newSession(env, u.id, req, b.deviceId, u.role);
  if (!token) return fail(env, req, 403, SESSION_LIMIT_MSG);
  return json(env, req, { token, user: publicUser(await withAccess(env, u)) });
}

async function dashboard(env, req, user) {
  const enr = await env.DB.prepare("SELECT track_id FROM enrollments WHERE user_id=?")
    .bind(user.id).all();
  const enrolled = enr.results.map((r) => r.track_id);
  const granted = await grantedTracks(env, user);
  const chosen = await chosenTracks(env, user);
  const visible = enrolled.filter((t) => granted.includes(t));
  // الدروس المجانية التي حددتها الإدارة تظهر للطالب أيضًا ولو بلا منح
  const marks = visible.map(() => "?").join(",");
  const q = user.role === "admin"
    ? "SELECT id,track_id,title,size_bytes,created_at,youtube_id,description,is_free,cover_key FROM videos WHERE status='ready' ORDER BY created_at ASC"
    : `SELECT id,track_id,title,size_bytes,created_at,youtube_id,description,is_free,cover_key FROM videos
       WHERE status='ready' AND COALESCE(hidden,0)=0 AND (is_free=1${visible.length ? ` OR track_id IN (${marks})` : ""})
       ORDER BY created_at ASC`;
  const stmt = env.DB.prepare(q);
  const videos = (await (visible.length && user.role !== "admin" ? stmt.bind(...visible) : stmt).all()).results;
  return json(env, req, {
    user: publicUser({ ...user, grantedTracks: granted, chosenTrackIds: chosen }),
    tracks: TRACKS.map((t) => ({ ...t, granted: granted.includes(t.id),
      chosen: chosen.includes(t.id) })),
    enrolled, grantedTracks: granted, videos,
  });
}

// ---- Video upload to R2 (admin, chunked multipart) ----
async function requireAdmin(env, req) {
  const user = await currentUser(env, req);
  if (!user) return { error: fail(env, req, 401, "سجّل دخولك أولاً.") };
  if (user.role !== "admin" || (user.status || "approved") !== "approved")
    return { error: fail(env, req, 403, "هذا الإجراء للإدارة فقط.") };
  return { user };
}

async function uploadInit(env, req) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const b = await body(req);
  const title = String(b.title || "").trim();
  const description = String(b.description || "").trim().slice(0, 500);
  const isFree = b.isFree === true ? 1 : 0;
  const trackId = String(b.trackId || "");
  const size = Number(b.sizeBytes || 0);
  const ext = VIDEO_TYPES[String(b.contentType || "")];
  if (!title) return fail(env, req, 400, "اكتب عنوان الدرس.");
  if (!TRACKS.some((t) => t.id === trackId)) return fail(env, req, 400, "اختر مساراً صحيحاً.");
  if (!ext) return fail(env, req, 400, "صيغة الفيديو يجب أن تكون MP4 أو WebM أو MOV.");
  if (!size || size > MAX_VIDEO_BYTES) return fail(env, req, 400, "حجم الفيديو غير صالح (الحد 2GB).");
  if (isFree && user.role !== "admin")
    return fail(env, req, 403, "تحديد الدرس المجاني للمدير العام فقط.");
  if (!(await teacherTrackIds(env, user)).includes(trackId)) return trackDenied(env, req);
  const id = uid();
  const key = `videos/${trackId}/${id}.${ext}`;
  const mp = await env.VIDEOS.createMultipartUpload(key, {
    httpMetadata: { contentType: b.contentType },
  });
  await env.DB.prepare(
    `INSERT INTO videos(id,track_id,title,r2_key,content_type,size_bytes,status,uploaded_by,created_at,description,is_free)
     VALUES(?,?,?,?,?,?, 'uploading',?,?,?,?)`)
    .bind(id, trackId, title, key, b.contentType, size, user.id, now(), description || null, isFree).run();
  return json(env, req, { videoId: id, key, uploadId: mp.uploadId, partSize: 8 * 1024 * 1024 }, 201);
}

async function uploadPart(env, req, url) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const key = url.searchParams.get("key") || "";
  const uploadId = url.searchParams.get("uploadId") || "";
  const partNumber = Number(url.searchParams.get("partNumber") || 0);
  if (!key.startsWith("videos/") || !uploadId || partNumber < 1)
    return fail(env, req, 400, "بيانات جزء الرفع ناقصة.");
  if (!(await teacherTrackIds(env, user)).includes(key.split("/")[1]))
    return trackDenied(env, req);
  const mp = env.VIDEOS.resumeMultipartUpload(key, uploadId);
  const part = await mp.uploadPart(partNumber, req.body);
  return json(env, req, { partNumber: part.partNumber, etag: part.etag });
}

// لا نثق بنوع/حجم يرسله العميل: الحجم الحقيقي من R2، والنوع من امتداد
// المفتاح الذي أنشأه الخادم + بصمة أول بايتات الملف (ftyp لـMP4/MOV،
// EBML لـWebM). ملف HTML متنكر كفيديو يُرفض ولا يُبث أبدًا.
async function verifyStoredVideo(env, key) {
  const ext = (key.split(".").pop() || "").toLowerCase();
  const type = EXT_VIDEO_TYPES[ext];
  if (!type || !env.VIDEOS.head) return null;
  const head = await env.VIDEOS.head(key).catch(() => null);
  const size = head && Number(head.size || 0);
  if (!size || size > MAX_VIDEO_BYTES) return null;
  const obj = await env.VIDEOS.get(key, { range: { offset: 0, length: 16 } }).catch(() => null);
  if (!obj) return null;
  const bytes = new Uint8Array(await new Response(obj.body).arrayBuffer());
  const ascii = (a, b) => String.fromCharCode(...bytes.slice(a, b));
  const ok = ext === "webm"
    ? bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3
    : bytes.length >= 8 && ascii(4, 8) === "ftyp";
  return ok ? { size, type } : null;
}
const canonicalVideoType = (video) =>
  EXT_VIDEO_TYPES[(String(video.r2_key || "").split(".").pop() || "").toLowerCase()] ||
  (VIDEO_TYPES[video.content_type] ? video.content_type : "application/octet-stream");
const streamHeaders = (env, req, video, cache) => ({
  "Content-Type": canonicalVideoType(video),
  "X-Content-Type-Options": "nosniff",
  "Content-Disposition": "inline",
  "Accept-Ranges": "bytes",
  "Cache-Control": cache,
  ...corsHeaders(env, req),
});

async function uploadComplete(env, req) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const b = await body(req);
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(String(b.videoId || "")).first();
  if (!video || video.status !== "uploading") return fail(env, req, 404, "عملية الرفع غير موجودة.");
  if (!(await teacherTrackIds(env, user)).includes(video.track_id)) return trackDenied(env, req);
  const parts = Array.isArray(b.parts) ? b.parts
    .map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) }))
    .sort((a, c) => a.partNumber - c.partNumber) : [];
  if (!parts.length) return fail(env, req, 400, "لا توجد أجزاء مرفوعة.");
  const mp = env.VIDEOS.resumeMultipartUpload(video.r2_key, String(b.uploadId || ""));
  await mp.complete(parts);
  const verified = await verifyStoredVideo(env, video.r2_key);
  if (!verified) {
    try { await env.VIDEOS.delete(video.r2_key); } catch {}
    return fail(env, req, 400, "الملف المرفوع ليس فيديو MP4/WebM/MOV صالحًا. ارفع ملف فيديو حقيقيًا.");
  }
  await env.DB.prepare(
    "UPDATE videos SET status='ready',size_bytes=?,content_type=? WHERE id=?")
    .bind(verified.size, verified.type, video.id).run();
  await audit(env, user.id, "video.upload", "video", video.id, video.track_id);
  return json(env, req, { ok: true, videoId: video.id });
}

async function uploadAbort(env, req) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const b = await body(req);
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(String(b.videoId || "")).first();
  if (video && !(await teacherTrackIds(env, user)).includes(video.track_id))
    return trackDenied(env, req);
  if (video) {
    try { await env.VIDEOS.resumeMultipartUpload(video.r2_key, String(b.uploadId || "")).abort(); } catch {}
    await env.DB.prepare("DELETE FROM videos WHERE id=?").bind(video.id).run();
  }
  return json(env, req, { ok: true });
}

async function addYoutubeLesson(env, req) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const b = await body(req);
  const title = String(b.title || "").trim();
  const trackId = String(b.trackId || "");
  const isFree = b.isFree === true ? 1 : 0;
  const description = String(b.description || "").trim().slice(0, 500);
  const m = String(b.youtube || "").match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|^)([\w-]{11})(?:[?&/]|$)/);
  if (!title) return fail(env, req, 400, "اكتب عنوان الدرس.");
  if (!TRACKS.some((t) => t.id === trackId)) return fail(env, req, 400, "اختر مساراً صحيحاً.");
  if (!m) return fail(env, req, 400, "رابط يوتيوب غير صحيح.");
  if (isFree && user.role !== "admin")
    return fail(env, req, 403, "تحديد الدرس المجاني للمدير العام فقط.");
  if (!(await teacherTrackIds(env, user)).includes(trackId)) return trackDenied(env, req);
  const dup = await env.DB.prepare("SELECT id FROM videos WHERE youtube_id=? AND track_id=? AND status='ready'")
    .bind(m[1], trackId).first();
  if (dup) return json(env, req, { ok: true, videoId: dup.id, duplicate: true });
  const id = uid();
  await env.DB.prepare(
    `INSERT INTO videos(id,track_id,title,r2_key,content_type,size_bytes,status,uploaded_by,created_at,youtube_id,description,is_free)
     VALUES(?,?,?,?,?,0,'ready',?,?,?,?,?)`)
    .bind(id, trackId, title, "youtube:" + m[1], "video/youtube", user.id, now(), m[1], description || null, isFree).run();
  await audit(env, user.id, "video.youtube_add", "video", id, trackId);
  return json(env, req, { ok: true, videoId: id }, 201);
}

async function listAdminVideos(env, req) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const allowed = await teacherTrackIds(env, user);
  const { results: all } = await env.DB.prepare(
    "SELECT id,title,track_id,status,created_at,youtube_id,description,is_free,hidden,cover_key FROM videos ORDER BY created_at DESC").all();
  const results = all.filter((v) => allowed.includes(v.track_id));
  return json(env, req, {
    videos: results.map((v) => ({
      id: v.id, title: v.title, trackId: v.track_id,
      trackTitle: (TRACKS.find((t) => t.id === v.track_id) || {}).title || v.track_id,
      status: v.status, createdAt: v.created_at, youtubeId: v.youtube_id || null,
      description: v.description || "", isFree: !!v.is_free, hidden: !!v.hidden, hasCover: !!v.cover_key,
    })),
  });
}

async function deleteVideo(env, req, id) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود، ربما حُذف من قبل.");
  if (!(await teacherTrackIds(env, user)).includes(video.track_id)) return trackDenied(env, req);
  // احذف السجل أولًا حتى يختفي الدرس عن الطلاب فورًا؛ فشل حذف الملف
  // من التخزين لا يُبقي درسًا محذوفًا ظاهرًا، ويُبلَّغ عنه في الرد.
  await env.DB.prepare("DELETE FROM videos WHERE id=?").bind(id).run();
  await audit(env, user.id, "video.delete", "video", id, video.title);
  let fileDeleted = true;
  try { if (!video.youtube_id) await env.VIDEOS.delete(video.r2_key); } catch { fileDeleted = false; }
  return json(env, req, {
    ok: true, fileDeleted,
    message: fileDeleted ? "حُذف الدرس." : "حُذف الدرس من الموقع، لكن تعذر حذف ملفه من التخزين.",
  });
}


// ---- الحسابات والأدوار والدعوات (المدير العام فقط) ----
const STAFF_ROLES = ["admin", "registrar", "teacher"];
async function requireRole(env, req, roles) {
  const user = await currentUser(env, req);
  if (!user) return { error: fail(env, req, 401, "سجّل دخولك أولاً.") };
  if (!roles.includes(user.role) || (user.status || "approved") !== "approved")
    return { error: fail(env, req, 403, "هذا الإجراء غير متاح لدور حسابك.") };
  return { user };
}
// سجل تدقيق للإجراءات الحساسة (أدوار/دعوات/كلمات مرور/دروس/منح):
// من فعل ماذا ومتى، بلا أسرار ولا محتوى. فشل التسجيل لا يُسقط الإجراء.
async function audit(env, actorId, action, targetType, targetId, detail) {
  try {
    await env.DB.prepare(
      "INSERT INTO audit_log(id,actor_id,action,target_type,target_id,detail,created_at) VALUES(?,?,?,?,?,?,?)")
      .bind(uid(), actorId || null, action, targetType || null, targetId || null,
        detail ? String(detail).slice(0, 200) : null, now()).run();
  } catch (e) { console.error("audit failed", e); }
}
async function listAudit(env, req) {
  const { error } = await requireAdmin(env, req);
  if (error) return error;
  const { results } = await env.DB.prepare(
    `SELECT a.action,a.target_type,a.target_id,a.detail,a.created_at,
            TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')) AS actor_name
     FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id
     ORDER BY a.created_at DESC, a.rowid DESC LIMIT 100`).all();
  return json(env, req, { audit: results.map((a) => ({
    action: a.action, targetType: a.target_type, targetId: a.target_id,
    detail: a.detail || "", actorName: a.actor_name || "النظام", createdAt: a.created_at })) });
}
// نطاق مسارات الأستاذ: يعيّنه المدير العام؛ بلا تعيين لا يرى ولا يعدّل
// أي درس (fail-closed). المدير العام كل المسارات.
async function teacherTrackIds(env, user) {
  if (user.role === "admin") return TRACKS.map((t) => t.id);
  if (user.role !== "teacher") return [];
  const rows = (await env.DB.prepare(
    "SELECT track_id FROM teacher_tracks WHERE user_id=?").bind(user.id).all()).results;
  return rows.map((r) => r.track_id);
}
const trackDenied = (env, req) =>
  fail(env, req, 403, "هذا المسار ليس ضمن مساراتك المعيّنة. راجع المدير العام لتعيين مساراتك.");
async function listStaff(env, req) {
  const { error } = await requireAdmin(env, req);
  if (error) return error;
  const { results } = await env.DB.prepare(
    `SELECT id,first_name,last_name,email,role,status FROM users
     WHERE role IN ('admin','registrar','teacher') ORDER BY created_at ASC`).all();
  const tt = (await env.DB.prepare("SELECT user_id,track_id FROM teacher_tracks").all()).results;
  return json(env, req, { staff: results.map((u) => ({
    id: u.id, name: `${u.first_name} ${u.last_name}`.trim(), email: u.email, role: u.role,
    status: u.status || "approved",
    teacherTracks: tt.filter((r) => r.user_id === u.id).map((r) => r.track_id) })) });
}
async function createStaff(env, req) {
  const { user: admin, error } = await requireAdmin(env, req);
  if (error) return error;
  const b = await body(req);
  const firstName = String(b.firstName || "").trim();
  const lastName = String(b.lastName || "").trim();
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  const role = String(b.role || "");
  if (!validName(firstName) || !validName(lastName))
    return fail(env, req, 400, "يرجى إدخال اسم صحيح (40 حرفًا كحد أقصى لكل جزء، دون رموز < أو >).");
  if (!validEmail(email)) return fail(env, req, 400, "يرجى إدخال بريد إلكتروني صحيح.");
  if (!validPassword(password)) return fail(env, req, 400, PASSWORD_MSG);
  if (!STAFF_ROLES.includes(role)) return fail(env, req, 400, "اختر دورًا صحيحًا.");
  const exists = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
  if (exists) return fail(env, req, 409, "يوجد حساب بهذا البريد بالفعل.");
  const { hash, salt } = await hashPassword(password);
  await env.DB.prepare(
    "INSERT INTO users(id,first_name,last_name,email,password_hash,password_salt,role,status,created_at) VALUES(?,?,?,?,?,?,?,'approved',?)")
    .bind(uid(), firstName, lastName, email, hash, salt, role, now()).run();
  await audit(env, admin.id, "staff.create", "user", email, role);
  return json(env, req, { ok: true, message: "أُنشئ الحساب. سلّم صاحبه البريد وكلمة المرور بنفسك." }, 201);
}
async function setStaffRole(env, req, id) {
  const { user: admin, error } = await requireAdmin(env, req);
  if (error) return error;
  const b = await body(req);
  const role = String(b.role || "");
  if (!STAFF_ROLES.includes(role)) return fail(env, req, 400, "اختر دورًا صحيحًا.");
  const target = await env.DB.prepare(
    "SELECT id,role FROM users WHERE id=? AND role IN ('admin','registrar','teacher')").bind(id).first();
  if (!target) return fail(env, req, 404, "الحساب غير موجود.");
  if (target.id === admin.id && role !== "admin")
    return fail(env, req, 400, "لا يمكنك تخفيض دور حسابك بنفسك حتى لا تفقد الإدارة.");
  if (target.role === "admin" && role !== "admin") {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE role='admin' AND COALESCE(status,'approved')='approved'").first();
    if (row && row.n <= 1) return fail(env, req, 400, "هذا آخر مدير عام؛ عيّن مديرًا آخر أولاً.");
  }
  await env.DB.prepare("UPDATE users SET role=?,status='approved' WHERE id=?").bind(role, id).run();
  await env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(id).run();
  await audit(env, admin.id, "staff.role_or_approve", "user", id, role);
  return json(env, req, { ok: true, message: "تم تغيير الدور واعتماد الحساب، وأُلغيت جلساته الحالية." });
}
async function setTeacherTracks(env, req, id) {
  const { user: admin, error } = await requireAdmin(env, req);
  if (error) return error;
  const b = await body(req);
  const trackIds = [...new Set((Array.isArray(b.trackIds) ? b.trackIds : [])
    .map((v) => String(v || "")))];
  if (trackIds.some((t) => !TRACKS.some((x) => x.id === t)))
    return fail(env, req, 400, "اختر مسارات صحيحة للأستاذ.");
  const target = await env.DB.prepare(
    "SELECT id FROM users WHERE id=? AND role='teacher'").bind(id).first();
  if (!target) return fail(env, req, 404, "حساب الأستاذ غير موجود.");
  await env.DB.prepare("DELETE FROM teacher_tracks WHERE user_id=?").bind(id).run();
  for (const t of trackIds)
    await env.DB.prepare(
      "INSERT INTO teacher_tracks(user_id,track_id,granted_by,created_at) VALUES(?,?,?,?)")
      .bind(id, t, admin.id, now()).run();
  await audit(env, admin.id, "teacher.tracks_set", "user", id, trackIds.join(",") || "none");
  return json(env, req, { ok: true, teacherTracks: trackIds,
    message: trackIds.length ? "حُفظت مسارات الأستاذ." : "أُلغيت كل مسارات الأستاذ؛ لن يرى أي درس." });
}
async function createStaffInvite(env, req) {
  const { user: admin, error } = await requireAdmin(env, req);
  if (error) return error;
  const b = await body(req);
  const role = String(b.role || "");
  const email = String(b.email || "").trim().toLowerCase();
  if (!STAFF_ROLES.includes(role)) return fail(env, req, 400, "اختر دورًا صحيحًا.");
  // الدعوة مربوطة ببريد الشخص المقصود بقرار المدير: حامل الرابط لا يقدر
  // يقبلها ببريد آخر (وبالأخص بريد المالك فيصير مديرًا عامًا).
  if (!validEmail(email))
    return fail(env, req, 400, "اكتب بريد الشخص المدعو؛ الدعوة مربوطة به ولا تُقبل بغيره.");
  if (isAdminEmail(env, email))
    return fail(env, req, 403, "بريد الإدارة لا يُدعى برابط. أنشئ حسابه يدويًا من لوحة الحسابات إن قررت ذلك.");
  const exists = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
  if (exists) return fail(env, req, 409, "يوجد حساب بهذا البريد بالفعل.");
  // رابط جديد لنفس البريد يلغي أي دعوة سابقة غير مستعملة له
  await env.DB.prepare(
    "UPDATE staff_invites SET used_at=? WHERE email=? AND used_at IS NULL")
    .bind(now(), email).run();
  const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  await env.DB.prepare(
    "INSERT INTO staff_invites(token_hash,role,created_by,email,expires_at,created_at) VALUES(?,?,?,?,?,?)")
    .bind(await sha256(token), role, admin.id, email, now() + 48 * 3600, now()).run();
  await audit(env, admin.id, "staff.invite_create", "user", email, role);
  return json(env, req, { ok: true, token, email, role, expiresInHours: 48 }, 201);
}
async function acceptStaffInvite(env, req) {
  const b = await body(req);
  const token = String(b.token || "");
  const name = String(b.name || "").trim();
  const email = String(b.username || b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  const parts = name.split(/\s+/).filter(Boolean);
  if (!parts.length || !validName(parts[0]) || !validName(parts.slice(1).join(" ") || parts[0]))
    return fail(env, req, 400, "يرجى إدخال اسم صحيح.");
  if (!validEmail(email)) return fail(env, req, 400, "يرجى إدخال بريد إلكتروني صحيح.");
  if (!validPassword(password)) return fail(env, req, 400, PASSWORD_MSG);
  // بريد المالك لا يُقبل بدعوة أبدًا ولو صحّ الرابط: حسابه بقرار مدير
  // قائم يدويًا أو ببريد Google موثّق، لا بحامل رابط.
  if (isAdminEmail(env, email))
    return fail(env, req, 403, "بريد الإدارة لا يُقبل برابط دعوة. راجع المدير العام.");
  const tokenHash = token ? await sha256(token) : "";
  const inviteKey = await attemptKey("invite-accept", tokenHash || ipOf(req));
  const inviteIpKey = await attemptKey("invite-accept-ip", ipOf(req));
  const retry = await lockedFor(env, [inviteKey, inviteIpKey]);
  if (retry) return tooManyAttempts(env, req, retry);
  const invite = token && await env.DB.prepare(
    "SELECT * FROM staff_invites WHERE token_hash=? AND used_at IS NULL AND expires_at>?")
    .bind(tokenHash, now()).first();
  if (!invite) {
    await recordAuthFailure(env, [{ key: inviteKey, max: 10 }, { key: inviteIpKey, max: 20 }]);
    return fail(env, req, 400, "رابط الدعوة غير صالح أو منتهٍ أو مستعمل. اطلب رابطًا جديدًا من المدير العام.");
  }
  if (!invite.email || invite.email !== email) {
    // دعوة قديمة غير مربوطة، أو بريد غير البريد الذي قررته الإدارة:
    // تُرفض ولا تُستهلك (غلطة كتابة لا تحرق الرابط)، والمحاولات محدودة.
    await recordAuthFailure(env, [{ key: inviteKey, max: 10 }, { key: inviteIpKey, max: 20 }]);
    return fail(env, req, 403, invite.email
      ? "هذه الدعوة مربوطة ببريد آخر حددته الإدارة. أدخل البريد نفسه الذي دُعيت به."
      : "رابط الدعوة هذا قديم وغير مربوط ببريد. اطلب رابطًا جديدًا من المدير العام.");
  }
  const exists = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
  if (exists) return fail(env, req, 409, "يوجد حساب بهذا البريد بالفعل. سجّل دخولك به.");
  const { hash, salt } = await hashPassword(password);
  const newId = uid();
  // الرابط وحده لا يثبت ملكية البريد (لا خدمة بريد بعد): الحساب يُنشأ
  // معلّقًا ولا يدخل حتى يعتمده المدير العام من لوحة الحسابات، فتسرب
  // الرابط لا يصنع حساب فريق فعّالًا وحده.
  await env.DB.prepare(
    "INSERT INTO users(id,first_name,last_name,email,password_hash,password_salt,role,status,created_at) VALUES(?,?,?,?,?,?,?,'pending',?)")
    .bind(newId, parts[0], parts.slice(1).join(" ") || parts[0], email, hash, salt, invite.role, now()).run();
  await env.DB.prepare("UPDATE staff_invites SET used_at=? WHERE token_hash=?")
    .bind(now(), invite.token_hash).run();
  await clearAuthAttempts(env, [inviteKey]);
  await audit(env, invite.created_by, "staff.invite_accept_pending", "user", newId, invite.role);
  return json(env, req, { ok: true, pendingApproval: true,
    message: "أُنشئ حسابك وهو بانتظار اعتماد المدير العام. بعد الاعتماد سجّل دخولك." }, 201);
}

// ---- تعديل الدرس وإخفاؤه وغلافه واستبدال فيديوه (مدير عام/أستاذ) ----
const YT_RE = /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|^)([\w-]{11})(?:[?&/]|$)/;
async function editVideo(env, req, id) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود.");
  if (!(await teacherTrackIds(env, user)).includes(video.track_id)) return trackDenied(env, req);
  const b = await body(req);
  const title = String(b.title || "").trim();
  const description = String(b.description || "").trim().slice(0, 500);
  const trackId = String(b.trackId || "");
  if (!title) return fail(env, req, 400, "اكتب عنوان الدرس.");
  if (!TRACKS.some((t) => t.id === trackId)) return fail(env, req, 400, "اختر مساراً صحيحاً.");
  if (user.role === "teacher" && trackId !== video.track_id)
    return fail(env, req, 403, "نقل الدرس لمسار آخر للمدير العام فقط.");
  let youtubeId = video.youtube_id, r2Key = video.r2_key, contentType = video.content_type;
  if (b.youtube !== undefined && String(b.youtube).trim()) {
    const m = String(b.youtube).trim().match(YT_RE);
    if (!m) return fail(env, req, 400, "رابط يوتيوب غير صحيح.");
    youtubeId = m[1]; r2Key = "youtube:" + m[1]; contentType = "video/youtube";
  }
  await env.DB.prepare(
    "UPDATE videos SET title=?,description=?,track_id=?,youtube_id=?,r2_key=?,content_type=? WHERE id=?")
    .bind(title, description || null, trackId, youtubeId, r2Key, contentType, id).run();
  await audit(env, user.id, "video.edit", "video", id, trackId);
  return json(env, req, { ok: true, message: "حُفظ التعديل." });
}
async function setVideoVisibility(env, req, id) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const b = await body(req);
  if (typeof b.hidden !== "boolean") return fail(env, req, 400, "حدد إخفاء الدرس أو إظهاره.");
  const video = await env.DB.prepare("SELECT id,track_id FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود.");
  if (!(await teacherTrackIds(env, user)).includes(video.track_id)) return trackDenied(env, req);
  await env.DB.prepare("UPDATE videos SET hidden=? WHERE id=?").bind(b.hidden ? 1 : 0, id).run();
  await audit(env, user.id, b.hidden ? "video.hide" : "video.show", "video", id, video.track_id);
  return json(env, req, { ok: true, hidden: b.hidden,
    message: b.hidden ? "أُخفي الدرس عن الطلاب والزوار." : "صار الدرس ظاهرًا للطلاب." });
}
const COVER_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
async function putVideoCover(env, req, id) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  if (!COVER_TYPES[String(req.headers.get("Content-Type") || "").split(";")[0].trim()])
    return fail(env, req, 400, "صورة الغلاف يجب أن تكون JPG أو PNG أو WebP.");
  const video = await env.DB.prepare("SELECT id,cover_key,track_id FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود.");
  if (!(await teacherTrackIds(env, user)).includes(video.track_id)) return trackDenied(env, req);
  const buf = await req.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > 5 * 1024 * 1024)
    return fail(env, req, 400, "حجم صورة الغلاف غير صالح (الحد 5MB).");
  // النوع من بصمة الملف لا من ترويسة العميل
  const b8 = new Uint8Array(buf.slice(0, 12));
  const ascii = (a, b) => String.fromCharCode(...b8.slice(a, b));
  const sniffed = b8[0] === 0xff && b8[1] === 0xd8 && b8[2] === 0xff ? ["jpg", "image/jpeg"]
    : b8[0] === 0x89 && ascii(1, 4) === "PNG" ? ["png", "image/png"]
    : ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP" ? ["webp", "image/webp"] : null;
  if (!sniffed) return fail(env, req, 400, "الملف ليس صورة JPG/PNG/WebP صالحة.");
  const key = `covers/${id}.${sniffed[0]}`;
  await env.VIDEOS.put(key, buf, { httpMetadata: { contentType: sniffed[1] } });
  if (video.cover_key && video.cover_key !== key) { try { await env.VIDEOS.delete(video.cover_key); } catch {} }
  await env.DB.prepare("UPDATE videos SET cover_key=? WHERE id=?").bind(key, id).run();
  await audit(env, user.id, "video.cover", "video", id, sniffed[1]);
  return json(env, req, { ok: true, message: "حُفظ غلاف الدرس." });
}
async function getVideoCover(env, req, id) {
  const video = await env.DB.prepare(
    "SELECT cover_key,hidden,is_free FROM videos WHERE id=? AND status='ready'").bind(id).first();
  if (!video || !video.cover_key) return fail(env, req, 404, "لا غلاف لهذا الدرس.");
  if (video.hidden && !video.is_free) {
    const u = await currentUser(env, req);
    if (!u || u.role !== "admin") return fail(env, req, 404, "لا غلاف لهذا الدرس.");
  }
  const obj = await env.VIDEOS.get(video.cover_key);
  if (!obj) return fail(env, req, 404, "ملف الغلاف غير موجود في التخزين.");
  const coverExt = (video.cover_key.split(".").pop() || "").toLowerCase();
  const coverType = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" }[coverExt] ||
    "application/octet-stream";
  return new Response(obj.body, { headers: {
    "Content-Type": coverType, "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "inline",
    "Cache-Control": "public, max-age=300", ...corsHeaders(env, req) } });
}
async function replaceVideoInit(env, req, id) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const video = await env.DB.prepare("SELECT id,track_id FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود.");
  if (!(await teacherTrackIds(env, user)).includes(video.track_id)) return trackDenied(env, req);
  const b = await body(req);
  const size = Number(b.sizeBytes || 0);
  const ext = VIDEO_TYPES[String(b.contentType || "")];
  if (!ext) return fail(env, req, 400, "صيغة الفيديو يجب أن تكون MP4 أو WebM أو MOV.");
  if (!size || size > MAX_VIDEO_BYTES) return fail(env, req, 400, "حجم الفيديو غير صالح (الحد 2GB).");
  const key = `videos/${video.track_id}/${id}-${uid()}.${ext}`;
  const mp = await env.VIDEOS.createMultipartUpload(key, { httpMetadata: { contentType: b.contentType } });
  return json(env, req, { key, uploadId: mp.uploadId, partSize: 8 * 1024 * 1024 }, 201);
}
async function replaceVideoComplete(env, req, id) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود.");
  if (!(await teacherTrackIds(env, user)).includes(video.track_id)) return trackDenied(env, req);
  const b = await body(req);
  const key = String(b.key || "");
  if (!key.startsWith(`videos/${video.track_id}/${id}-`))
    return fail(env, req, 400, "بيانات استبدال الفيديو غير صحيحة.");
  const parts = Array.isArray(b.parts) ? b.parts
    .map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) }))
    .sort((a, c) => a.partNumber - c.partNumber) : [];
  if (!parts.length) return fail(env, req, 400, "لا توجد أجزاء مرفوعة.");
  await env.VIDEOS.resumeMultipartUpload(key, String(b.uploadId || "")).complete(parts);
  // نتجاهل contentType/sizeBytes من العميل تمامًا: التحقق من R2 والبصمة
  const verified = await verifyStoredVideo(env, key);
  if (!verified) {
    try { await env.VIDEOS.delete(key); } catch {}
    return fail(env, req, 400, "الملف المرفوع ليس فيديو MP4/WebM/MOV صالحًا؛ بقي فيديو الدرس الحالي كما هو.");
  }
  const oldKey = video.youtube_id ? null : video.r2_key;
  await env.DB.prepare(
    "UPDATE videos SET r2_key=?,content_type=?,size_bytes=?,status='ready',youtube_id=NULL WHERE id=?")
    .bind(key, verified.type, verified.size, id).run();
  if (oldKey && oldKey !== key) { try { await env.VIDEOS.delete(oldKey); } catch {} }
  await audit(env, user.id, "video.replace", "video", id, verified.type);
  return json(env, req, { ok: true, message: "استُبدل فيديو الدرس." });
}
async function replaceVideoAbort(env, req, id) {
  const { user, error } = await requireRole(env, req, ["admin", "teacher"]);
  if (error) return error;
  const video = await env.DB.prepare("SELECT track_id FROM videos WHERE id=?").bind(id).first();
  if (video && !(await teacherTrackIds(env, user)).includes(video.track_id))
    return trackDenied(env, req);
  const b = await body(req);
  try { await env.VIDEOS.resumeMultipartUpload(String(b.key || ""), String(b.uploadId || "")).abort(); } catch {}
  return json(env, req, { ok: true });
}

// ---- كتالوج الزائر: يعاين الدورات والدروس بدون حساب (زي أقواس) ----
// عناوين ووصف وحالة مجاني/مقفل فقط؛ لا روابط ولا معرّفات يوتيوب لغير
// المجاني، فلا يتسرب محتوى مدفوع من الكتالوج العام.
async function publicCatalog(env, req) {
  const { results } = await env.DB.prepare(
    `SELECT id,track_id,title,description,is_free,youtube_id FROM videos
     WHERE status='ready' AND COALESCE(hidden,0)=0 ORDER BY created_at ASC`).all();
  return json(env, req, {
    tracks: TRACKS.map((t) => ({ ...t,
      lessons: results.filter((v) => v.track_id === t.id).map((v) => ({
        id: v.id, title: v.title, description: v.description || "",
        free: !!v.is_free,
        youtubeId: v.is_free ? (v.youtube_id || null) : null,
      })),
    })),
  });
}

// بث الدرس المجاني للزائر: يُفحص is_free في كل طلب، فإلغاء الإدارة
// للمجانية يوقف البث فورًا. غير المجاني لا يمر من هنا أبدًا.
async function freeStream(env, req, id) {
  const video = await env.DB.prepare(
    "SELECT * FROM videos WHERE id=? AND status='ready' AND is_free=1 AND COALESCE(hidden,0)=0").bind(id).first();
  if (!video || video.youtube_id)
    return fail(env, req, 403, "هذا الدرس ليس مجانيًا. سجّل دخولك لمشاهدته.");
  const range = parseRange(req.headers.get("Range"), video.size_bytes);
  if (range === "invalid")
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${video.size_bytes}`, ...corsHeaders(env, req) } });
  const obj = await env.VIDEOS.get(video.r2_key, range ? { range: { offset: range.offset, length: range.length } } : undefined);
  if (!obj) return fail(env, req, 404, "ملف الفيديو غير موجود في التخزين.");
  const headers = streamHeaders(env, req, video, "public, max-age=300");
  if (range) {
    headers["Content-Range"] = `bytes ${range.start}-${range.end}/${video.size_bytes}`;
    headers["Content-Length"] = String(range.length);
    return new Response(obj.body, { status: 206, headers });
  }
  headers["Content-Length"] = String(video.size_bytes);
  return new Response(obj.body, { status: 200, headers });
}

// الإدارة وحدها تحدد الدرس المجاني أو تلغيه
async function setVideoFree(env, req, id) {
  const { user, error } = await requireAdmin(env, req);
  if (error) return error;
  const b = await body(req);
  if (typeof b.free !== "boolean") return fail(env, req, 400, "حدد هل الدرس مجاني أم لا.");
  const video = await env.DB.prepare("SELECT id,title FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود.");
  await env.DB.prepare("UPDATE videos SET is_free=? WHERE id=?").bind(b.free ? 1 : 0, id).run();
  await audit(env, user.id, b.free ? "video.free_on" : "video.free_off", "video", id, video.title);
  return json(env, req, { ok: true, isFree: b.free,
    message: b.free ? "صار الدرس مجانيًا للزوار بدون تسجيل دخول."
                    : "أُلغيت مجانية الدرس؛ صار يتطلب تسجيل دخول ومنح وصول." });
}

// ---- Streaming (enrolled students / admin) ----
async function canWatch(env, user, video) {
  if (video.is_free) return true; // مجاني حددته الإدارة: للزائر والطالب
  if ((user.status || "approved") === "rejected") return false;
  if (user.role === "admin") return true;
  const row = await env.DB.prepare(
    `SELECT 1 AS ok FROM access_grants g JOIN enrollments e
       ON e.user_id=g.user_id AND e.track_id=g.track_id
     WHERE g.user_id=? AND g.track_id=? AND g.revoked_at IS NULL`)
    .bind(user.id, video.track_id).first();
  return !!row;
}

async function streamToken(env, req, id) {
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=? AND status='ready'").bind(id).first();
  if (!video) return fail(env, req, 404, "الفيديو غير موجود.");
  if (video.hidden) {
    const u0 = await currentUser(env, req);
    if (!u0 || u0.role !== "admin") return fail(env, req, 404, "الفيديو غير موجود.");
  }
  // زائر بلا حساب: المجاني فقط، وأي إجراء آخر يطلب تسجيل دخول
  if (video.is_free) {
    if (video.youtube_id) return json(env, req, { youtubeId: video.youtube_id, title: video.title, free: true });
    return json(env, req, { url: `/api/videos/${id}/free-stream`, title: video.title, free: true });
  }
  const user = await currentUser(env, req);
  if (!user) return fail(env, req, 401, "سجّل دخولك أولاً لمشاهدة هذا الدرس.");
  if (!(await canWatch(env, user, video)))
    return fail(env, req, 403, "الدروس بانتظار منح الوصول من الإدارة. إن مُنحت الوصول سجّل في المسار أولاً.");
  if (video.youtube_id) return json(env, req, { youtubeId: video.youtube_id, title: video.title });
  const token = hex(crypto.getRandomValues(new Uint8Array(24)).buffer);
  await env.DB.prepare(
    "INSERT INTO stream_tokens(token_hash,video_id,user_id,expires_at,session_hash,client_hash) VALUES(?,?,?,?,?,?)")
    .bind(await sha256(token), id, user.id, now() + STREAM_TOKEN_MINUTES * 60,
      user.session_hash, await clientHash(req)).run();
  return json(env, req, {
    url: `/api/videos/${id}/stream?t=${token}`, title: video.title,
    expiresInSeconds: STREAM_TOKEN_MINUTES * 60,
  });
}

// تجديد رابط البث أثناء المشاهدة: الطالب الشرعي المسجّل فقط، ولرابطه هو،
// فيمتد عمره دون تبديل مصدر الفيديو أو انقطاع الدرس، وتُحدَّث بصمة الشبكة
// إن تغيّر عنوانه أثناء المشاهدة. رابط منتهٍ منذ زمن لا يُبعث من جديد.
async function renewStreamToken(env, req, id) {
  const user = await currentUser(env, req);
  if (!user) return fail(env, req, 401, "سجّل دخولك أولاً.");
  const b = await body(req);
  const t = String(b.t || "");
  if (!t) return fail(env, req, 400, "رابط المشاهدة ناقص. حدّث الصفحة.");
  const row = await env.DB.prepare(
    "SELECT video_id,user_id,session_hash,expires_at FROM stream_tokens WHERE token_hash=?")
    .bind(await sha256(t)).first();
  if (!row || row.video_id !== id || row.user_id !== user.id || row.session_hash !== user.session_hash)
    return fail(env, req, 403, "رابط المشاهدة هذا ليس لحسابك أو جلستك. حدّث الصفحة.");
  if (row.expires_at <= now() - STREAM_TOKEN_MINUTES * 60)
    return fail(env, req, 401, "رابط المشاهدة منتهي. حدّث الصفحة.");
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=? AND status='ready'").bind(id).first();
  if (!video) return fail(env, req, 404, "الفيديو غير موجود.");
  if (!(await canWatch(env, user, video)))
    return fail(env, req, 403, "الدروس بانتظار منح الوصول من الإدارة.");
  await env.DB.prepare("UPDATE stream_tokens SET expires_at=?,client_hash=? WHERE token_hash=?")
    .bind(now() + STREAM_TOKEN_MINUTES * 60, await clientHash(req), await sha256(t)).run();
  return json(env, req, { ok: true, expiresInSeconds: STREAM_TOKEN_MINUTES * 60 });
}

export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || "");
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start, end;
  if (m[1] === "") { start = Math.max(0, size - Number(m[2])); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start > end || start >= size) return "invalid";
  return { offset: start, length: end - start + 1, start, end };
}

async function stream(env, req, url, id) {
  const t = url.searchParams.get("t") || "";
  const row = t && await env.DB.prepare(
    `SELECT st.video_id,st.client_hash FROM stream_tokens st JOIN users u ON u.id=st.user_id
     JOIN videos v ON v.id=st.video_id
     JOIN sessions s ON s.token_hash=st.session_hash AND s.user_id=st.user_id AND s.expires_at>?
     WHERE st.token_hash=? AND st.expires_at>? AND COALESCE(u.status,'approved')<>'rejected'
       AND (u.role='admin' OR EXISTS (SELECT 1 FROM access_grants g
         WHERE g.user_id=u.id AND g.track_id=v.track_id AND g.revoked_at IS NULL))`)
    .bind(now(), await sha256(t), now()).first();
  // الرابط مربوط بجلسة صاحبه وبصمة جهازه/شبكته: مشاركته خارجها لا تعمل،
  // وتسجيل الخروج أو استبدال الجلسة يقتله فورًا. الروابط القديمة بلا بصمة
  // (قبل هذه الحماية) تنتهي وحدها خلال عمرها القصير ولا تُجدَّد.
  if (!row || row.video_id !== id ||
      (row.client_hash && row.client_hash !== await clientHash(req)))
    return fail(env, req, 401, "رابط المشاهدة منتهي أو لم تعد لديك أهلية وصول. حدّث الصفحة.");
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=? AND status='ready'").bind(id).first();
  if (!video) return fail(env, req, 404, "الفيديو غير موجود.");
  const range = parseRange(req.headers.get("Range"), video.size_bytes);
  if (range === "invalid")
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${video.size_bytes}`, ...corsHeaders(env, req) } });
  const obj = await env.VIDEOS.get(video.r2_key, range ? { range: { offset: range.offset, length: range.length } } : undefined);
  if (!obj) return fail(env, req, 404, "ملف الفيديو غير موجود في التخزين.");
  const headers = streamHeaders(env, req, video, "private, no-store");
  if (range) {
    headers["Content-Range"] = `bytes ${range.start}-${range.end}/${video.size_bytes}`;
    headers["Content-Length"] = String(range.length);
    return new Response(obj.body, { status: 206, headers });
  }
  headers["Content-Length"] = String(video.size_bytes);
  return new Response(obj.body, { status: 200, headers });
}


// ---- Student access eligibility (admin, مبدأ الإسناد) ----
async function listStudents(env, req, url) {
  const { error } = await requireRole(env, req, ["admin", "registrar"]);
  if (error) return error;
  const status = ["pending", "approved", "rejected"].includes(url.searchParams.get("status"))
    ? url.searchParams.get("status") : null;
  const rows = (await env.DB.prepare(
    `SELECT id,first_name,last_name,email,role,status,chosen_track_id,student_number,created_at FROM users
     WHERE role='student' ${status ? "AND COALESCE(status,'approved')=?" : ""}
     ORDER BY created_at ASC`)
    .bind(...(status ? [status] : [])).all()).results;
  const grants = (await env.DB.prepare(
    "SELECT user_id,track_id FROM access_grants WHERE revoked_at IS NULL").all()).results;
  const chosenRows = (await env.DB.prepare(
    "SELECT user_id,track_id FROM chosen_tracks ORDER BY created_at, track_id").all()).results;
  const audit = (await env.DB.prepare(
    `SELECT a.user_id,a.track_id,a.action,a.created_at,
            TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')) AS actor_name
     FROM access_audit a LEFT JOIN users u ON u.id=a.actor_id
     ORDER BY a.created_at DESC, a.rowid DESC LIMIT 50`).all()).results;
  return json(env, req, {
    tracks: TRACKS,
    students: rows.map((u) => ({
      ...publicUser(u), createdAt: u.created_at,
      grantedTracks: grants.filter((g) => g.user_id === u.id).map((g) => g.track_id),
      chosenTrackIds: TRACKS.map((t) => t.id)
        .filter((id) => chosenRows.some((c) => c.user_id === u.id && c.track_id === id)),
    })),
    audit: audit.map((a) => ({ userId: a.user_id, trackId: a.track_id, action: a.action,
      actorName: a.actor_name || "الإدارة", createdAt: a.created_at })),
  });
}

async function setAccess(env, req, id, action) {
  const { user: admin, error } = await requireRole(env, req, ["admin", "registrar"]);
  if (error) return error;
  const b = await body(req);
  const trackIds = b.trackId === "all" ? TRACKS.map((t) => t.id)
    : TRACKS.some((t) => t.id === b.trackId) ? [b.trackId] : null;
  if (!trackIds) return fail(env, req, 400, "اختر مساراً صحيحاً لمنح الوصول أو سحبه.");
  const target = await env.DB.prepare("SELECT * FROM users WHERE id=? AND role='student'").bind(id).first();
  if (!target) return fail(env, req, 404, "الطالب غير موجود.");
  for (const trackId of trackIds) {
    if (action === "grant") {
      await env.DB.prepare(
        `INSERT INTO access_grants(user_id,track_id,granted_by,granted_at,revoked_by,revoked_at)
         VALUES(?,?,?,?,NULL,NULL)
         ON CONFLICT(user_id,track_id) DO UPDATE SET
           granted_by=excluded.granted_by, granted_at=excluded.granted_at,
           revoked_by=NULL, revoked_at=NULL`)
        .bind(id, trackId, admin.id, now()).run();
    } else {
      await env.DB.prepare(
        `INSERT INTO access_grants(user_id,track_id,granted_by,granted_at,revoked_by,revoked_at)
         VALUES(?,?,NULL,?,?,?) ON CONFLICT(user_id,track_id) DO UPDATE SET
           revoked_by=excluded.revoked_by, revoked_at=excluded.revoked_at`)
        .bind(id, trackId, now(), admin.id, now()).run();
    }
    await env.DB.prepare(
      "INSERT INTO access_audit(id,user_id,track_id,action,actor_id,created_at) VALUES(?,?,?,?,?,?)")
      .bind(uid(), id, trackId, action, admin.id, now()).run();
    await audit(env, admin.id, "access." + action, "user", id, trackId);
  }
  const granted = await grantedTracks(env, target);
  const status = target.status === "rejected" && action === "grant" ? "approved"
    : granted.length ? "approved" : "pending";
  await env.DB.prepare(
    "UPDATE users SET status=?,status_updated_at=?,status_updated_by=? WHERE id=?")
    .bind(status, now(), admin.id, id).run();
  return json(env, req, {
    ok: true, grantedTracks: granted,
    user: publicUser({ ...target, status, grantedTracks: granted }),
    message: action === "grant" ? "تم منح الطالب أهلية الوصول." : "تم سحب أهلية الوصول من الطالب.",
  });
}

// إعادة تعيين كلمة مرور طالب من الإدارة (لا خدمة بريد بعد): كلمة جديدة
// يسلّمها الأدمن للطالب بنفسه، وتُلغى جلسات الطالب الحالية فورًا.
async function resetStudentPassword(env, req, id) {
  const { user: actor, error } = await requireRole(env, req, ["admin", "registrar"]);
  if (error) return error;
  const b = await body(req);
  const password = String(b.password || "");
  if (!validPassword(password)) return fail(env, req, 400, PASSWORD_MSG);
  const target = await env.DB.prepare("SELECT id FROM users WHERE id=? AND role='student'").bind(id).first();
  if (!target) return fail(env, req, 404, "الطالب غير موجود.");
  const { hash, salt } = await hashPassword(password);
  await env.DB.prepare("UPDATE users SET password_hash=?,password_salt=? WHERE id=?")
    .bind(hash, salt, id).run();
  await env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(id).run();
  await audit(env, actor.id, "student.password_reset", "user", id, null);
  return json(env, req, { ok: true,
    message: "أُعيد تعيين كلمة مرور الطالب وأُلغيت جلساته الحالية. سلّمه الكلمة الجديدة بنفسك." });
}

// إنهاء جلسات طالب من الإدارة: يحرر أماكن الأجهزة فورًا إذا تراكمت جلسات
// تجريبية ورفضت دخول جهاز حقيقي، دون تغيير كلمة المرور.
async function resetStudentSessions(env, req, id) {
  const { user: actor, error } = await requireRole(env, req, ["admin", "registrar"]);
  if (error) return error;
  const target = await env.DB.prepare("SELECT id FROM users WHERE id=? AND role='student'").bind(id).first();
  if (!target) return fail(env, req, 404, "الطالب غير موجود.");
  await env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(id).run();
  await audit(env, actor.id, "student.sessions_reset", "user", id, null);
  return json(env, req, { ok: true,
    message: "أُنهيت جلسات الطالب على كل الأجهزة. يقدر يسجّل دخوله من جديد الآن." });
}

async function setStudentStatus(env, req, id, status) {
  // توافق خلفي: الموافقة = منح كل المسارات، والرفض = سحب الكل + حالة مرفوض
  const res = await setAccess(env, new Request(req.url, {
    method: "POST", headers: req.headers, body: JSON.stringify({ trackId: "all" }),
  }), id, status === "approved" ? "grant" : "revoke");
  if (status === "rejected" && res.status === 200)
    await env.DB.prepare("UPDATE users SET status='rejected' WHERE id=?").bind(id).run();
  return res;
}

// ---- Admin sign-in with Google via Firebase Auth ----
// Prepared and fail-closed: needs FIREBASE_PROJECT_ID (Worker var) plus the
// Firebase web config in js/config.js. Until both exist this returns 501 and
// the existing email/password admin login keeps working untouched. Only a
// verified Google email listed in ADMIN_EMAILS can become/link the admin.
const FIREBASE_JWKS = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const b64urlJson = (part) => JSON.parse(new TextDecoder().decode(
  Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=")),
    (c) => c.charCodeAt(0))));

export async function verifyFirebaseIdToken(env, idToken) {
  const projectId = String(env.FIREBASE_PROJECT_ID || "").trim();
  if (!projectId) return { error: "not_configured" };
  const parts = String(idToken || "").split(".");
  if (parts.length !== 3) return { error: "invalid" };
  let header, claims;
  try { header = b64urlJson(parts[0]); claims = b64urlJson(parts[1]); }
  catch { return { error: "invalid" }; }
  if (header.alg !== "RS256" || !header.kid) return { error: "invalid" };
  const jwks = await (await fetch(FIREBASE_JWKS)).json().catch(() => null);
  const jwk = jwks && Array.isArray(jwks.keys) && jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) return { error: "invalid" };
  const key = await crypto.subtle.importKey("jwk", jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const signature = Uint8Array.from(
    atob(parts[2].replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(parts[2].length / 4) * 4, "=")),
    (c) => c.charCodeAt(0));
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature,
    enc.encode(parts[0] + "." + parts[1]));
  const t = now();
  if (!ok || claims.iss !== `https://securetoken.google.com/${projectId}` ||
      claims.aud !== projectId || !claims.sub || claims.exp <= t || claims.iat > t + 300)
    return { error: "invalid" };
  return { claims };
}

async function googleAdminLogin(env, req) {
  const retry = await rateLimit(env, [
    { key: await attemptKey("google-admin-ip", ipOf(req)), max: 20 }]);
  if (retry) return tooManyAttempts(env, req, retry);
  const b = await body(req);
  const { claims, error } = await verifyFirebaseIdToken(env, b.idToken);
  if (error === "not_configured")
    return fail(env, req, 501, "دخول الإدارة عبر Google غير متاح حاليًا. سجّل بالبريد وكلمة المرور.");
  if (error || !claims) return fail(env, req, 401, "تعذر التحقق من حساب Google.");
  const email = String(claims.email || "").trim().toLowerCase();
  if (!email || claims.email_verified !== true)
    return fail(env, req, 403, "حساب Google يجب أن يكون بريده موثقاً.");
  if (!isAdminEmail(env, email))
    return fail(env, req, 403, "دخول Google هنا للإدارة فقط، وهذا البريد ليس بريد الإدارة.");
  let user = await env.DB.prepare("SELECT * FROM users WHERE google_sub=?").bind(claims.sub).first();
  if (!user) user = await env.DB.prepare("SELECT * FROM users WHERE email=?").bind(email).first();
  if (user && user.role !== "admin")
    return fail(env, req, 409, "يوجد حساب طالب بهذا البريد. لا يُربط بـGoogle كإدارة تلقائياً؛ راجع الإدارة.");
  if (user && user.google_sub && user.google_sub !== claims.sub)
    return fail(env, req, 409, "حساب الإدارة مربوط بحساب Google آخر.");
  if (!user) {
    const name = String(claims.name || "إدارة نور").trim().split(/\s+/);
    const { hash, salt } = await hashPassword(hex(crypto.getRandomValues(new Uint8Array(32)).buffer));
    const id = uid();
    await env.DB.prepare(
      `INSERT INTO users(id,first_name,last_name,email,password_hash,password_salt,role,status,google_sub,created_at)
       VALUES(?,?,?,?,?,?, 'admin','approved',?,?)`)
      .bind(id, name[0] || "إدارة", name.slice(1).join(" ") || "نور", email, hash, salt, claims.sub, now()).run();
    user = await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(id).first();
  } else if (!user.google_sub) {
    await env.DB.prepare("UPDATE users SET google_sub=?,status='approved' WHERE id=?")
      .bind(claims.sub, user.id).run();
    user = { ...user, google_sub: claims.sub, status: "approved" };
  }
  const token = await newSession(env, user.id, req, b.deviceId, user.role);
  if (!token) return fail(env, req, 403, SESSION_LIMIT_MSG);
  return json(env, req, { token, user: publicUser(user) });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/$/, "") || "/";
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(env, req) });
    try {
      await ensureSchema(env);
      if (path === "/api/health") return json(env, req, { ok: true, service: "noor-api", features: { studentApproval: true, adminStudents: true, studentAccess: true, contentProtection: true, adminPasswordReset: true, securityHardening: true } });
      if (path === "/api/tracks" && req.method === "GET") return json(env, req, { tracks: TRACKS });
      if (path === "/api/public/catalog" && req.method === "GET") return publicCatalog(env, req);
      if (path === "/api/auth/signup" && req.method === "POST") return signup(env, req);
      if (path === "/api/auth/login" && req.method === "POST") return login(env, req);
      if (path === "/api/auth/google-admin" && req.method === "POST") return googleAdminLogin(env, req);
      if (path === "/api/auth/invite/accept" && req.method === "POST") return acceptStaffInvite(env, req);
      if (path === "/api/auth/forgot" && req.method === "POST") {
        const retry = await rateLimit(env, [
          { key: await attemptKey("forgot-ip", ipOf(req)), max: 10 }]);
        if (retry) return tooManyAttempts(env, req, retry);
        return fail(env, req, 501, "استعادة كلمة المرور بالبريد غير مفعّلة بعد. راسل إدارة الأكاديمية عبر واتساب +211913409769 لطلب إعادة تعيينها.");
      }

      const freeStreamRoute = path.match(/^\/api\/videos\/([\w-]+)\/free-stream$/);
      if (freeStreamRoute && req.method === "GET") return freeStream(env, req, freeStreamRoute[1]);
      const videoStream = path.match(/^\/api\/videos\/([\w-]+)\/stream$/);
      if (videoStream && req.method === "GET") return stream(env, req, url, videoStream[1]);
      const videoToken = path.match(/^\/api\/videos\/([\w-]+)\/stream-token$/);
      if (videoToken && req.method === "POST") return streamToken(env, req, videoToken[1]);
      const videoRenew = path.match(/^\/api\/videos\/([\w-]+)\/stream-token\/renew$/);
      if (videoRenew && req.method === "POST") return renewStreamToken(env, req, videoRenew[1]);

      if (path === "/api/admin/students" && req.method === "GET") return listStudents(env, req, url);
      const accessAction = path.match(/^\/api\/admin\/students\/([\w-]+)\/access$/);
      if (accessAction && req.method === "POST") {
        const b = await body(req);
        if (!["grant", "revoke"].includes(b.action))
          return fail(env, req, 400, "إجراء الوصول يجب أن يكون منحًا أو سحبًا.");
        return setAccess(env, new Request(req.url, {
          method: "POST", headers: req.headers, body: JSON.stringify(b),
        }), accessAction[1], b.action);
      }
      const resetAction = path.match(/^\/api\/admin\/students\/([\w-]+)\/reset-password$/);
      if (resetAction && req.method === "POST") return resetStudentPassword(env, req, resetAction[1]);
      const resetSessionsAction = path.match(/^\/api\/admin\/students\/([\w-]+)\/reset-sessions$/);
      if (resetSessionsAction && req.method === "POST")
        return resetStudentSessions(env, req, resetSessionsAction[1]);
      const studentAction = path.match(/^\/api\/admin\/students\/([\w-]+)\/(approve|reject)$/);
      if (studentAction && req.method === "POST")
        return setStudentStatus(env, req, studentAction[1], studentAction[2] === "approve" ? "approved" : "rejected");
      if (path === "/api/admin/videos" && req.method === "GET") return listAdminVideos(env, req);
      if (path === "/api/admin/videos/youtube" && req.method === "POST") return addYoutubeLesson(env, req);
      if (path === "/api/admin/videos/init" && req.method === "POST") return uploadInit(env, req);
      if (path === "/api/admin/videos/part" && req.method === "PUT") return uploadPart(env, req, url);
      if (path === "/api/admin/videos/complete" && req.method === "POST") return uploadComplete(env, req);
      if (path === "/api/admin/videos/abort" && req.method === "POST") return uploadAbort(env, req);
      if (path === "/api/admin/staff" && req.method === "GET") return listStaff(env, req);
      if (path === "/api/admin/staff" && req.method === "POST") return createStaff(env, req);
      if (path === "/api/admin/staff/invite" && req.method === "POST") return createStaffInvite(env, req);
      const staffRole = path.match(/^\/api\/admin\/staff\/([\w-]+)\/role$/);
      if (staffRole && req.method === "POST") return setStaffRole(env, req, staffRole[1]);
      const teacherTracksRoute = path.match(/^\/api\/admin\/staff\/([\w-]+)\/tracks$/);
      if (teacherTracksRoute && req.method === "POST")
        return setTeacherTracks(env, req, teacherTracksRoute[1]);
      if (path === "/api/admin/audit" && req.method === "GET") return listAudit(env, req);
      const coverGet = path.match(/^\/api\/videos\/([\w-]+)\/cover$/);
      if (coverGet && req.method === "GET") return getVideoCover(env, req, coverGet[1]);
      const videoEdit = path.match(/^\/api\/admin\/videos\/([\w-]+)$/);
      if (videoEdit && req.method === "PATCH") return editVideo(env, req, videoEdit[1]);
      const videoVis = path.match(/^\/api\/admin\/videos\/([\w-]+)\/visibility$/);
      if (videoVis && req.method === "POST") return setVideoVisibility(env, req, videoVis[1]);
      const videoCover = path.match(/^\/api\/admin\/videos\/([\w-]+)\/cover$/);
      if (videoCover && req.method === "PUT") return putVideoCover(env, req, videoCover[1]);
      const repInit = path.match(/^\/api\/admin\/videos\/([\w-]+)\/replace-init$/);
      if (repInit && req.method === "POST") return replaceVideoInit(env, req, repInit[1]);
      const repDone = path.match(/^\/api\/admin\/videos\/([\w-]+)\/replace-complete$/);
      if (repDone && req.method === "POST") return replaceVideoComplete(env, req, repDone[1]);
      const repAbort = path.match(/^\/api\/admin\/videos\/([\w-]+)\/replace-abort$/);
      if (repAbort && req.method === "POST") return replaceVideoAbort(env, req, repAbort[1]);
      const videoFree = path.match(/^\/api\/admin\/videos\/([\w-]+)\/free$/);
      if (videoFree && req.method === "POST") return setVideoFree(env, req, videoFree[1]);
      const videoDelete = path.match(/^\/api\/admin\/videos\/([\w-]+)$/);
      if (videoDelete && req.method === "DELETE") return deleteVideo(env, req, videoDelete[1]);

      const user = await currentUser(env, req);
      if (!user) return fail(env, req, 401, "سجّل دخولك أولاً.");
      if (path === "/api/auth/me" && req.method === "GET") return json(env, req, { user: publicUser(await withAccess(env, user)) });
      if (path === "/api/auth/logout" && req.method === "POST") {
        const token = (req.headers.get("Authorization") || "").slice(7);
        await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
        return json(env, req, { ok: true });
      }
      if (path === "/api/auth/change-password" && req.method === "POST") {
        const b = await body(req);
        const row = await env.DB.prepare(
          "SELECT password_hash,password_salt FROM users WHERE id=?").bind(user.id).first();
        const { hash } = await hashPassword(String(b.currentPassword || ""), row.password_salt);
        if (!timingSafeEqual(hash, row.password_hash))
          return fail(env, req, 401, "كلمة المرور الحالية غير صحيحة.");
        const password = String(b.password || "");
        if (!validPassword(password)) return fail(env, req, 400, PASSWORD_MSG);
        const fresh = await hashPassword(password);
        await env.DB.prepare("UPDATE users SET password_hash=?,password_salt=? WHERE id=?")
          .bind(fresh.hash, fresh.salt, user.id).run();
        // تغيير كلمة المرور يلغي كل الجلسات بما فيها الحالية وروابط البث:
        // جلسة مسروقة لا تبقى حية بعد أن يغيّر صاحبها كلمته. يدخل من جديد.
        await env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(user.id).run();
        await env.DB.prepare("DELETE FROM stream_tokens WHERE user_id=?").bind(user.id).run();
        await clearAuthAttempts(env, [
          await attemptKey("login-email", user.email),
          await attemptKey("login-email-ip", user.email + "|" + (clientIp(req) || "unknown")),
        ]);
        return json(env, req, { ok: true, sessionsRevoked: true,
          message: "تم تغيير كلمة المرور وأُلغيت كل الجلسات. سجّل دخولك من جديد." });
      }
      if ((user.status || "approved") === "rejected")
        return json(env, req, {
          error: "لم تتم الموافقة على حسابك. تواصل مع إدارة الأكاديمية.",
          accountStatus: "rejected",
        }, 403);
      if (path === "/api/me/dashboard" && req.method === "GET") return dashboard(env, req, user);
      if (path === "/api/enrollments" && req.method === "POST") {
        const b = await body(req);
        if (!TRACKS.some((t) => t.id === b.trackId)) return fail(env, req, 400, "اختر مساراً صحيحاً.");
        if (user.role !== "admin" && !(await grantedTracks(env, user)).includes(b.trackId))
          return fail(env, req, 403, "الدروس بانتظار منح الوصول من الإدارة.");
        await env.DB.prepare("INSERT OR IGNORE INTO enrollments(user_id,track_id,created_at) VALUES(?,?,?)")
          .bind(user.id, b.trackId, now()).run();
        return json(env, req, { ok: true, trackId: b.trackId }, 201);
      }
      return fail(env, req, 404, "المسار غير موجود.");
    } catch (e) {
      console.error(e);
      return fail(env, req, 500, "حدث خطأ في الخادم. حاول مرة أخرى.");
    }
  },
};
