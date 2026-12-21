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
const MAX_STUDENT_SESSIONS = 2; // جهازان لكل طالب: هاتف + حاسوب مثلًا
const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024; // 2GB ceiling; R2 multipart handles it in parts
const VIDEO_TYPES = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };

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
const json = (env, req, data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(env, req) },
  });
const fail = (env, req, status, message) => json(env, req, { error: message }, status);

async function body(req) {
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
        "ALTER TABLE users ADD COLUMN student_number TEXT",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_student_number ON users(student_number) WHERE student_number IS NOT NULL",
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
        "ALTER TABLE videos ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE videos ADD COLUMN cover_key TEXT",
      ]) {
        try { await env.DB.prepare(ddl).run(); }
        catch (e) { if (!/duplicate column|already exists/i.test(String(e && e.message || e))) throw e; }
      }
      // مبدأ الإسناد: المعتمدون قبل هذا التغيير يبقون ممنوحين لكل المسارات،
      // والمعلّقون بلا أهلية. INSERT OR IGNORE يجعلها آمنة عند التكرار ولا
      // يعيد منح من سُحبت أهليته (الصف موجود وrevoked_at مضبوط).
      // رقم طالب ذو معنى: NOR + سنة التسجيل + شهره + 4 عشوائية فريدة
      const unnumbered = (await env.DB.prepare(
        "SELECT id,created_at FROM users WHERE role='student' AND student_number IS NULL ORDER BY created_at ASC, rowid ASC").all()).results;
      for (const u of unnumbered) {
        const num = await nextStudentNumber(env, u.created_at);
        await env.DB.prepare("UPDATE users SET student_number=? WHERE id=? AND student_number IS NULL")
          .bind(num, u.id).run();
      }
      // استبدال رابط درس محدد بعنوانه بالضبط (طلب عمار 2026-12-21)، مرة واحدة فعلياً لأنه بعدها يطابق الجديد
      await env.DB.prepare(
        "UPDATE videos SET youtube_id='vXfSSkWOBdU', r2_key='youtube:vXfSSkWOBdU', content_type='video/youtube' WHERE title=? AND COALESCE(youtube_id,'')<>'vXfSSkWOBdU'")
        .bind("مشكلتك انحلت في الانجليزية مع اكاديميه نور").run();
      for (const t of TRACKS)
        await env.DB.prepare(
          `INSERT OR IGNORE INTO access_grants(user_id,track_id,granted_by,granted_at)
           SELECT id,?,NULL,? FROM users WHERE role='student' AND COALESCE(status,'approved')='approved'`)
          .bind(t.id, now()).run();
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
            s.token_hash AS session_hash FROM sessions s
     JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`)
    .bind(await sha256(token), now()).first();
  return row || null;
}
const publicUser = (u) => ({
  id: u.id, name: `${u.first_name} ${u.last_name}`.trim(),
  firstName: u.first_name, lastName: u.last_name, email: u.email, role: u.role,
  status: u.status || "approved",
  chosenTrackId: u.chosen_track_id || null,
  studentNumber: u.student_number || null,
  grantedTracks: u.grantedTracks || [],
});
async function grantedTracks(env, user) {
  if (user.role === "admin") return TRACKS.map((t) => t.id);
  const rows = (await env.DB.prepare(
    "SELECT track_id FROM access_grants WHERE user_id=? AND revoked_at IS NULL")
    .bind(user.id).all()).results;
  return rows.map((r) => r.track_id);
}
const withAccess = async (env, user) => ({ ...user, grantedTracks: await grantedTracks(env, user) });
// بصمة العميل: عنوان الشبكة + متصفح الجهاز. رابط البث مربوط بها، فإذا
// شُورك الرابط لجهاز/شبكة أخرى لا يعمل. shortcut: طالبان خلف نفس الشبكة
// وبنفس المتصفح قد يتطابقان؛ التشفير الكامل لاحقًا يغلق هذه الثغرة.
async function clientHash(req) {
  const ip = req.headers.get("CF-Connecting-IP") ||
    (req.headers.get("X-Forwarded-For") || "").split(",")[0].trim();
  return sha256(ip + "|" + (req.headers.get("User-Agent") || ""));
}
// مفتاح الجهاز لحد الجلسات: معرّف جهاز ثابت من المتصفح إن وُجد، وإلا البصمة.
// إعادة الدخول من نفس الجهاز تستبدل جلسته القديمة ولا تُحسب جهازًا جديدًا.
async function deviceKey(req, deviceId) {
  const id = String(deviceId || "").trim().slice(0, 80);
  return id ? sha256("dev:" + id) : sha256("fp:" + await clientHash(req));
}
// يرجع رمز الجلسة، أو null إذا تجاوز الطالب حد الجلسات المتزامنة.
async function newSession(env, userId, req, deviceId, role) {
  const key = req ? await deviceKey(req, deviceId) : null;
  await env.DB.prepare("DELETE FROM sessions WHERE user_id=? AND expires_at<=?")
    .bind(userId, now()).run();
  if (key) await env.DB.prepare("DELETE FROM sessions WHERE user_id=? AND device_key=?")
    .bind(userId, key).run();
  if (role === "student") {
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id=?")
      .bind(userId).first();
    if (row && row.n >= MAX_STUDENT_SESSIONS) return null;
  }
  const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  await env.DB.prepare(
    "INSERT INTO sessions(token_hash,user_id,expires_at,created_at,device_key,last_seen_at) VALUES(?,?,?,?,?,?)")
    .bind(await sha256(token), userId, now() + SESSION_DAYS * 86400, now(), key, now()).run();
  return token;
}
const SESSION_LIMIT_MSG =
  "حسابك مسجّل الدخول على جهازين بالفعل. سجّل الخروج من أحد الجهازين ثم حاول مرة أخرى، أو تواصل مع إدارة الأكاديمية.";
const isAdminEmail = (env, email) =>
  (env.ADMIN_EMAILS || "").split(",").map((s) => s.trim().toLowerCase()).includes(email);

// Admin role is NEVER granted by email alone: registering with an admin email
// also requires the ADMIN_SIGNUP_CODE Worker secret (set in Cloudflare, never
// in this repo). Fail closed when the secret is missing or too short, so the
// admin email cannot be squatted before the secret is configured.
async function validAdminCode(env, code) {
  const secret = String(env.ADMIN_SIGNUP_CODE || "");
  if (secret.length < 16 || !code) return false;
  return timingSafeEqual(await sha256(String(code)), await sha256(secret));
}

async function nextStudentNumber(env, createdAtSec) {
  const d = createdAtSec ? new Date(createdAtSec * 1000) : new Date();
  const yy = String(d.getUTCFullYear()).slice(-2);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  for (let i = 0; i < 50; i++) {
    const rand = String(Math.floor(Math.random() * 10000)).padStart(4, "0");
    const num = "NOR" + yy + mm + rand;
    const exists = await env.DB.prepare(
      "SELECT id FROM users WHERE student_number=?").bind(num).first();
    if (!exists) return num;
  }
  throw new Error("student number generation failed");
}
async function signup(env, req) {
  const b = await body(req);
  const firstName = String(b.firstName || "").trim();
  const lastName = String(b.lastName || "").trim();
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  if (!validName(firstName) || !validName(lastName))
    return fail(env, req, 400, "يرجى إدخال اسم صحيح (40 حرفًا كحد أقصى لكل جزء، دون رموز < أو >).");
  if (!validEmail(email)) return fail(env, req, 400, "يرجى إدخال بريد إلكتروني صحيح.");
  if (!validPassword(password)) return fail(env, req, 400, PASSWORD_MSG);
  if (b.terms !== true) return fail(env, req, 400, "يرجى الموافقة على الشروط والأحكام للمتابعة.");
  const trackId = String(b.trackId || "");
  const adminEmailPre = isAdminEmail(env, email);
  if (!adminEmailPre && !TRACKS.some((t) => t.id === trackId))
    return fail(env, req, 400, "اختر مسارك التعليمي لإنشاء الحساب.");
  const exists = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
  if (exists) return fail(env, req, 409, "تعذر إنشاء الحساب بهذا البريد. إن كان لديك حساب سجّل دخولك، أو جرّب بريدًا آخر.");
  const adminEmail = isAdminEmail(env, email);
  if (adminEmail && !(await validAdminCode(env, b.adminCode)))
    return fail(env, req, 403, "تسجيل حساب الإدارة يتطلب رمز الإدارة السري الصحيح.");
  const { hash, salt } = await hashPassword(password);
  const id = uid();
  const role = adminEmail ? "admin" : "student";
  const status = role === "admin" ? "approved" : "pending";
  await env.DB.prepare(
    "INSERT INTO users(id,first_name,last_name,email,password_hash,password_salt,role,status,chosen_track_id,student_number,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .bind(id, firstName, lastName, email, hash, salt, role, status,
      role === "student" ? trackId : null,
      role === "student" ? await nextStudentNumber(env) : null, now()).run();
  const created = await env.DB.prepare("SELECT student_number FROM users WHERE id=?").bind(id).first();
  const user = { id, first_name: firstName, last_name: lastName, email, role, status, student_number: created && created.student_number,
    chosen_track_id: role === "student" ? trackId : null, grantedTracks: [] };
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
  const u = await env.DB.prepare("SELECT * FROM users WHERE email=?").bind(email).first();
  if (!u) { await hashPassword(password, b64(new Uint8Array(16).buffer));
    return fail(env, req, 401, "البريد الإلكتروني أو كلمة المرور غير صحيحة."); }
  const { hash } = await hashPassword(password, u.password_salt);
  if (!timingSafeEqual(hash, u.password_hash))
    return fail(env, req, 401, "البريد الإلكتروني أو كلمة المرور غير صحيحة.");
  // No auto-promotion on login: role is fixed at signup (admin only with the
  // secret code), so a squatted admin-email account can never gain admin here.
  if ((u.status || "approved") === "rejected")
    return json(env, req, {
      error: "لم تتم الموافقة على حسابك. تواصل مع إدارة الأكاديمية.",
      accountStatus: "rejected",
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
  const visible = enrolled.filter((t) => granted.includes(t));
  let videos = [];
  if (visible.length || ["admin","teacher"].includes(user.role)) {
    const marks = visible.map(() => "?").join(",");
    const q = ["admin","teacher"].includes(user.role)
      ? "SELECT id,track_id,title,size_bytes,created_at,youtube_id,description,cover_key FROM videos WHERE status='ready' ORDER BY created_at ASC"
      : `SELECT id,track_id,title,size_bytes,created_at,youtube_id,description,cover_key FROM videos WHERE status='ready' AND COALESCE(is_hidden,0)=0 AND track_id IN (${marks}) ORDER BY created_at ASC`;
    const stmt = env.DB.prepare(q);
    videos = (await (visible.length && !["admin","teacher"].includes(user.role) ? stmt.bind(...visible) : stmt).all()).results;
  }
  return json(env, req, {
    user: publicUser({ ...user, grantedTracks: granted }),
    tracks: TRACKS.map((t) => ({ ...t, granted: granted.includes(t.id),
      chosen: user.chosen_track_id === t.id })),
    enrolled, grantedTracks: granted, videos,
  });
}

// ---- Video upload to R2 (admin, chunked multipart) ----
// الأدوار: admin مدير عام (كل شيء)، registrar مسجل (الطلاب فقط)،
// teacher أستاذ (الدروس فقط). الفرض هنا في الخادم، لا في الواجهة فقط.
async function requireRole(env, req, roles) {
  const user = await currentUser(env, req);
  if (!user) return { error: fail(env, req, 401, "سجّل دخولك أولاً.") };
  if (!roles.includes(user.role) || (user.status || "approved") !== "approved")
    return { error: fail(env, req, 403, "هذا الإجراء ليس من صلاحيات دورك.") };
  return { user };
}
const requireAdmin = (env, req) => requireRole(env, req, ["admin"]);
const requireLessons = (env, req) => requireRole(env, req, ["admin", "teacher"]);
const requireStudents = (env, req) => requireRole(env, req, ["admin", "registrar"]);

async function uploadInit(env, req) {
  const { user, error } = await requireLessons(env, req);
  if (error) return error;
  const b = await body(req);
  const title = String(b.title || "").trim();
  const description = String(b.description || "").trim().slice(0, 500);
  const trackId = String(b.trackId || "");
  const size = Number(b.sizeBytes || 0);
  const ext = VIDEO_TYPES[String(b.contentType || "")];
  if (!title) return fail(env, req, 400, "اكتب عنوان الدرس.");
  if (!TRACKS.some((t) => t.id === trackId)) return fail(env, req, 400, "اختر مساراً صحيحاً.");
  if (!ext) return fail(env, req, 400, "صيغة الفيديو يجب أن تكون MP4 أو WebM أو MOV.");
  if (!size || size > MAX_VIDEO_BYTES) return fail(env, req, 400, "حجم الفيديو غير صالح (الحد 2GB).");
  const id = uid();
  const key = `videos/${trackId}/${id}.${ext}`;
  const mp = await env.VIDEOS.createMultipartUpload(key, {
    httpMetadata: { contentType: b.contentType },
  });
  await env.DB.prepare(
    `INSERT INTO videos(id,track_id,title,r2_key,content_type,size_bytes,status,uploaded_by,created_at,description)
     VALUES(?,?,?,?,?,?, 'uploading',?,?,?)`)
    .bind(id, trackId, title, key, b.contentType, size, user.id, now(), description || null).run();
  return json(env, req, { videoId: id, key, uploadId: mp.uploadId, partSize: 8 * 1024 * 1024 }, 201);
}

async function uploadPart(env, req, url) {
  const { error } = await requireLessons(env, req);
  if (error) return error;
  const key = url.searchParams.get("key") || "";
  const uploadId = url.searchParams.get("uploadId") || "";
  const partNumber = Number(url.searchParams.get("partNumber") || 0);
  if (!key.startsWith("videos/") || !uploadId || partNumber < 1)
    return fail(env, req, 400, "بيانات جزء الرفع ناقصة.");
  const mp = env.VIDEOS.resumeMultipartUpload(key, uploadId);
  const part = await mp.uploadPart(partNumber, req.body);
  return json(env, req, { partNumber: part.partNumber, etag: part.etag });
}

async function uploadComplete(env, req) {
  const { error } = await requireLessons(env, req);
  if (error) return error;
  const b = await body(req);
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(String(b.videoId || "")).first();
  if (!video || video.status !== "uploading") return fail(env, req, 404, "عملية الرفع غير موجودة.");
  const parts = Array.isArray(b.parts) ? b.parts
    .map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) }))
    .sort((a, c) => a.partNumber - c.partNumber) : [];
  if (!parts.length) return fail(env, req, 400, "لا توجد أجزاء مرفوعة.");
  const mp = env.VIDEOS.resumeMultipartUpload(video.r2_key, String(b.uploadId || ""));
  await mp.complete(parts);
  await env.DB.prepare("UPDATE videos SET status='ready' WHERE id=?").bind(video.id).run();
  return json(env, req, { ok: true, videoId: video.id });
}

async function uploadAbort(env, req) {
  const { error } = await requireLessons(env, req);
  if (error) return error;
  const b = await body(req);
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(String(b.videoId || "")).first();
  if (video) {
    try { await env.VIDEOS.resumeMultipartUpload(video.r2_key, String(b.uploadId || "")).abort(); } catch {}
    await env.DB.prepare("DELETE FROM videos WHERE id=?").bind(video.id).run();
  }
  return json(env, req, { ok: true });
}

async function addYoutubeLesson(env, req) {
  const { user, error } = await requireLessons(env, req);
  if (error) return error;
  const b = await body(req);
  const title = String(b.title || "").trim();
  const trackId = String(b.trackId || "");
  const m = String(b.youtube || "").match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|^)([\w-]{11})(?:[?&/]|$)/);
  if (!title) return fail(env, req, 400, "اكتب عنوان الدرس.");
  if (!TRACKS.some((t) => t.id === trackId)) return fail(env, req, 400, "اختر مساراً صحيحاً.");
  if (!m) return fail(env, req, 400, "رابط يوتيوب غير صحيح.");
  const dup = await env.DB.prepare("SELECT id FROM videos WHERE youtube_id=? AND track_id=? AND status='ready'")
    .bind(m[1], trackId).first();
  if (dup) return json(env, req, { ok: true, videoId: dup.id, duplicate: true });
  const id = uid();
  await env.DB.prepare(
    `INSERT INTO videos(id,track_id,title,r2_key,content_type,size_bytes,status,uploaded_by,created_at,youtube_id)
     VALUES(?,?,?,?,?,0,'ready',?,?,?)`)
    .bind(id, trackId, title, "youtube:" + m[1], "video/youtube", user.id, now(), m[1]).run();
  return json(env, req, { ok: true, videoId: id }, 201);
}

async function listAdminVideos(env, req) {
  const { error } = await requireLessons(env, req);
  if (error) return error;
  const { results } = await env.DB.prepare(
    "SELECT id,title,track_id,status,created_at,description,youtube_id,cover_key,COALESCE(is_hidden,0) AS is_hidden FROM videos ORDER BY created_at DESC").all();
  return json(env, req, {
    videos: results.map((v) => ({
      id: v.id, title: v.title, trackId: v.track_id,
      trackTitle: (TRACKS.find((t) => t.id === v.track_id) || {}).title || v.track_id,
      status: v.status, createdAt: v.created_at, description: v.description || "",
      youtubeId: v.youtube_id || null, hidden: !!v.is_hidden, hasCover: !!v.cover_key,
    })),
  });
}


async function updateVideo(env, req, id) {
  const { error } = await requireLessons(env, req);
  if (error) return error;
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود.");
  const b = await body(req);
  const title = String(b.title ?? video.title).trim();
  const description = String(b.description ?? video.description ?? "").trim().slice(0, 500);
  const trackId = String(b.trackId ?? video.track_id);
  if (!title) return fail(env, req, 400, "اكتب عنوان الدرس.");
  if (!TRACKS.some((t) => t.id === trackId)) return fail(env, req, 400, "اختر مساراً صحيحاً.");
  let youtubeId = video.youtube_id, r2Key = video.r2_key, contentType = video.content_type;
  if (b.youtube !== undefined && String(b.youtube).trim()) {
    const m = String(b.youtube).match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|^)([\w-]{11})(?:[?&/]|$)/);
    if (!m) return fail(env, req, 400, "رابط يوتيوب غير صحيح.");
    youtubeId = m[1]; r2Key = "youtube:" + m[1]; contentType = "video/youtube";
  }
  await env.DB.prepare(
    "UPDATE videos SET title=?,description=?,track_id=?,youtube_id=?,r2_key=?,content_type=? WHERE id=?")
    .bind(title, description || null, trackId, youtubeId, r2Key, contentType, id).run();
  return json(env, req, { ok: true, message: "حُفظ تعديل الدرس." });
}

async function setVideoVisibility(env, req, id) {
  const { error } = await requireLessons(env, req);
  if (error) return error;
  const b = await body(req);
  const hidden = b.hidden ? 1 : 0;
  const res = await env.DB.prepare("UPDATE videos SET is_hidden=? WHERE id=?").bind(hidden, id).run();
  if (!res.meta || !res.meta.changes) return fail(env, req, 404, "الدرس غير موجود.");
  return json(env, req, { ok: true, hidden: !!hidden,
    message: hidden ? "أُخفي الدرس عن الطلاب." : "أصبح الدرس ظاهراً للطلاب." });
}


const COVER_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
async function uploadCover(env, req, id) {
  const { error } = await requireLessons(env, req);
  if (error) return error;
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود.");
  const type = (req.headers.get("Content-Type") || "").split(";")[0].trim();
  const ext = COVER_TYPES[type];
  if (!ext) return fail(env, req, 400, "الغلاف يجب أن يكون صورة JPG أو PNG أو WebP.");
  const size = Number(req.headers.get("Content-Length") || 0);
  if (size > 5 * 1024 * 1024) return fail(env, req, 400, "حجم الغلاف أكبر من 5MB.");
  const key = `covers/${id}.${ext}`;
  await env.VIDEOS.put(key, req.body, { httpMetadata: { contentType: type } });
  await env.DB.prepare("UPDATE videos SET cover_key=? WHERE id=?").bind(key, id).run();
  return json(env, req, { ok: true, message: "حُفظ غلاف الدرس." });
}
async function serveCover(env, req, id) {
  const video = await env.DB.prepare("SELECT cover_key FROM videos WHERE id=? AND status='ready'").bind(id).first();
  if (!video || !video.cover_key) return fail(env, req, 404, "لا غلاف لهذا الدرس.");
  const obj = await env.VIDEOS.get(video.cover_key);
  if (!obj) return fail(env, req, 404, "ملف الغلاف غير موجود.");
  return new Response(obj.body, { headers: {
    "Content-Type": (obj.httpMetadata && obj.httpMetadata.contentType) || "image/jpeg",
    "Cache-Control": "public, max-age=3600", ...corsHeaders(env, req) } });
}
async function replaceInit(env, req, id) {
  const { error } = await requireLessons(env, req);
  if (error) return error;
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود.");
  const b = await body(req);
  const size = Number(b.sizeBytes || 0);
  const ext = VIDEO_TYPES[String(b.contentType || "")];
  if (!ext) return fail(env, req, 400, "صيغة الفيديو يجب أن تكون MP4 أو WebM أو MOV.");
  if (!size || size > MAX_VIDEO_BYTES) return fail(env, req, 400, "حجم الفيديو غير صالح (الحد 2GB).");
  const key = `videos/${video.track_id}/${id}-${uid()}.${ext}`;
  const mp = await env.VIDEOS.createMultipartUpload(key, { httpMetadata: { contentType: b.contentType } });
  return json(env, req, { key, uploadId: mp.uploadId, partSize: 8 * 1024 * 1024,
    sizeBytes: size, contentType: b.contentType }, 201);
}
async function replaceComplete(env, req, id) {
  const { error } = await requireLessons(env, req);
  if (error) return error;
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود.");
  const b = await body(req);
  const key = String(b.key || "");
  if (!key.startsWith("videos/")) return fail(env, req, 400, "بيانات الرفع ناقصة.");
  const parts = Array.isArray(b.parts) ? b.parts
    .map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) }))
    .sort((a, c) => a.partNumber - c.partNumber) : [];
  if (!parts.length) return fail(env, req, 400, "لا توجد أجزاء مرفوعة.");
  await env.VIDEOS.resumeMultipartUpload(key, String(b.uploadId || "")).complete(parts);
  await env.DB.prepare(
    "UPDATE videos SET r2_key=?,content_type=?,size_bytes=?,youtube_id=NULL,status='ready' WHERE id=?")
    .bind(key, String(b.contentType || "video/mp4"), Number(b.sizeBytes || 0), id).run();
  return json(env, req, { ok: true, message: "استُبدل فيديو الدرس." });
}
async function replaceAbort(env, req, id) {
  const { error } = await requireLessons(env, req);
  if (error) return error;
  const b = await body(req);
  try { await env.VIDEOS.resumeMultipartUpload(String(b.key || ""), String(b.uploadId || "")).abort(); } catch {}
  return json(env, req, { ok: true });
}

async function deleteVideo(env, req, id) {
  const { error } = await requireLessons(env, req);
  if (error) return error;
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=?").bind(id).first();
  if (!video) return fail(env, req, 404, "الدرس غير موجود، ربما حُذف من قبل.");
  // احذف السجل أولًا حتى يختفي الدرس عن الطلاب فورًا؛ فشل حذف الملف
  // من التخزين لا يُبقي درسًا محذوفًا ظاهرًا، ويُبلَّغ عنه في الرد.
  await env.DB.prepare("DELETE FROM videos WHERE id=?").bind(id).run();
  let fileDeleted = true;
  try { if (!video.youtube_id) await env.VIDEOS.delete(video.r2_key); } catch { fileDeleted = false; }
  return json(env, req, {
    ok: true, fileDeleted,
    message: fileDeleted ? "حُذف الدرس." : "حُذف الدرس من الموقع، لكن تعذر حذف ملفه من التخزين.",
  });
}

// ---- Streaming (enrolled students / admin) ----
async function canWatch(env, user, video) {
  if ((user.status || "approved") === "rejected") return false;
  if (["admin","teacher"].includes(user.role)) return true;
  if (video.is_hidden) return false;
  const row = await env.DB.prepare(
    `SELECT 1 AS ok FROM access_grants g JOIN enrollments e
       ON e.user_id=g.user_id AND e.track_id=g.track_id
     WHERE g.user_id=? AND g.track_id=? AND g.revoked_at IS NULL`)
    .bind(user.id, video.track_id).first();
  return !!row;
}

async function streamToken(env, req, id) {
  const user = await currentUser(env, req);
  if (!user) return fail(env, req, 401, "سجّل دخولك أولاً.");
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id=? AND status='ready'").bind(id).first();
  if (!video) return fail(env, req, 404, "الفيديو غير موجود.");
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
       AND (u.role='admin' OR (COALESCE(v.is_hidden,0)=0 AND EXISTS (SELECT 1 FROM access_grants g
         WHERE g.user_id=u.id AND g.track_id=v.track_id AND g.revoked_at IS NULL)))`)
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
  const headers = {
    "Content-Type": video.content_type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    ...corsHeaders(env, req),
  };
  if (range) {
    headers["Content-Range"] = `bytes ${range.start}-${range.end}/${video.size_bytes}`;
    headers["Content-Length"] = String(range.length);
    return new Response(obj.body, { status: 206, headers });
  }
  headers["Content-Length"] = String(video.size_bytes);
  return new Response(obj.body, { status: 200, headers });
}



// ---- حسابات الأدوار (المدير العام فقط) ----
async function listStaff(env, req) {
  const { error } = await requireAdmin(env, req);
  if (error) return error;
  const rows = (await env.DB.prepare(
    "SELECT id,first_name,last_name,email,role,status,created_at FROM users WHERE role IN ('admin','registrar','teacher') ORDER BY created_at ASC").all()).results;
  return json(env, req, { staff: rows.map((u) => ({ ...publicUser(u), createdAt: u.created_at })) });
}
async function createStaff(env, req) {
  const { error } = await requireAdmin(env, req);
  if (error) return error;
  const b = await body(req);
  const firstName = String(b.firstName || "").trim();
  const lastName = String(b.lastName || "").trim();
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  const role = ["admin", "registrar", "teacher"].includes(b.role) ? b.role : null;
  if (!validName(firstName) || !validName(lastName)) return fail(env, req, 400, "اكتب اسماً صحيحاً.");
  if (!validEmail(email)) return fail(env, req, 400, "اكتب بريداً إلكترونياً صحيحاً.");
  if (!validPassword(password)) return fail(env, req, 400, PASSWORD_MSG);
  if (!role) return fail(env, req, 400, "اختر الدور: مدير عام أو مسجل أو أستاذ.");
  const exists = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
  if (exists) return fail(env, req, 409, "يوجد حساب بهذا البريد أصلاً.");
  const { hash, salt } = await hashPassword(password);
  const id = uid();
  await env.DB.prepare(
    "INSERT INTO users(id,first_name,last_name,email,password_hash,password_salt,role,status,created_at) VALUES(?,?,?,?,?,?,?,'approved',?)")
    .bind(id, firstName, lastName, email, hash, salt, role, now()).run();
  return json(env, req, { ok: true, message: "أُنشئ الحساب. سلّم صاحبه البريد وكلمة المرور بنفسك." }, 201);
}
async function setStaffRole(env, req, id) {
  const { user, error } = await requireAdmin(env, req);
  if (error) return error;
  if (id === user.id) return fail(env, req, 400, "لا يمكنك تغيير دور حسابك بنفسك.");
  const b = await body(req);
  if (!["admin", "registrar", "teacher"].includes(b.role))
    return fail(env, req, 400, "اختر دوراً صحيحاً.");
  const res = await env.DB.prepare(
    "UPDATE users SET role=? WHERE id=? AND role IN ('admin','registrar','teacher')")
    .bind(b.role, id).run();
  if (!res.meta || !res.meta.changes) return fail(env, req, 404, "الحساب غير موجود.");
  await env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(id).run();
  return json(env, req, { ok: true, message: "تغيّر الدور، وسيسجل صاحبه دخوله من جديد." });
}


// ---- روابط دعوة الأدوار (مدير عام فقط، استعمال واحد، 48 ساعة) ----
async function ensureInvites(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS staff_invites(
    id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, role TEXT NOT NULL,
    created_by TEXT, expires_at INTEGER NOT NULL, used_at INTEGER, created_at INTEGER NOT NULL)`).run();
}
async function createInvite(env, req) {
  const { user, error } = await requireAdmin(env, req);
  if (error) return error;
  const b = await body(req);
  const role = ["admin","registrar","teacher"].includes(b.role) ? b.role : null;
  if (!role) return fail(env, req, 400, "اختر الدور: مدير عام أو مسجل أو أستاذ.");
  await ensureInvites(env);
  const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const expiresAt = now() + 48 * 3600;
  await env.DB.prepare("INSERT INTO staff_invites(id,token_hash,role,created_by,expires_at,created_at) VALUES(?,?,?,?,?,?)")
    .bind(uid(), await sha256(token), role, user.id, expiresAt, now()).run();
  return json(env, req, { ok: true, token, role, expiresAt,
    message: "أُنشئ رابط الدعوة. صالح 48 ساعة ولمرة واحدة." }, 201);
}
async function acceptInvite(env, req) {
  const b = await body(req);
  const token = String(b.token || "").trim();
  const name = String(b.name || "").trim().split(/\s+/).filter(Boolean);
  const email = String(b.username || b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  if (!token) return fail(env, req, 400, "رابط الدعوة ناقص.");
  if (name.length < 1 || !validName(name[0])) return fail(env, req, 400, "اكتب اسمك.");
  if (!validEmail(email)) return fail(env, req, 400, "اسم المستخدم يجب أن يكون بريداً إلكترونياً صحيحاً.");
  if (!validPassword(password)) return fail(env, req, 400, PASSWORD_MSG);
  await ensureInvites(env);
  const inv = await env.DB.prepare(
    "SELECT * FROM staff_invites WHERE token_hash=? AND used_at IS NULL AND expires_at>?")
    .bind(await sha256(token), now()).first();
  if (!inv) return fail(env, req, 410, "رابط الدعوة منتهٍ أو مستعمل. اطلب رابطاً جديداً من المدير العام.");
  const exists = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
  if (exists) return fail(env, req, 409, "يوجد حساب باسم المستخدم هذا أصلاً.");
  const claim = await env.DB.prepare(
    "UPDATE staff_invites SET used_at=? WHERE id=? AND used_at IS NULL").bind(now(), inv.id).run();
  if (!claim.meta || !claim.meta.changes)
    return fail(env, req, 410, "رابط الدعوة مستعمل. اطلب رابطاً جديداً.");
  const { hash, salt } = await hashPassword(password);
  const id = uid();
  await env.DB.prepare(
    "INSERT INTO users(id,first_name,last_name,email,password_hash,password_salt,role,status,created_at) VALUES(?,?,?,?,?,?,?,'approved',?)")
    .bind(id, name[0], name.slice(1).join(" ") || "-", email, hash, salt, inv.role, now()).run();
  return json(env, req, { ok: true, role: inv.role,
    message: "أُنشئ حسابك. سجل دخولك باسم المستخدم وكلمة المرور." }, 201);
}

// ---- Student access eligibility (admin, مبدأ الإسناد) ----
async function listStudents(env, req, url) {
  const { error } = await requireStudents(env, req);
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
    })),
    audit: audit.map((a) => ({ userId: a.user_id, trackId: a.track_id, action: a.action,
      actorName: a.actor_name || "الإدارة", createdAt: a.created_at })),
  });
}

async function setAccess(env, req, id, action) {
  const { user: admin, error } = await requireStudents(env, req);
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
  const { error } = await requireStudents(env, req);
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
  return json(env, req, { ok: true,
    message: "أُعيد تعيين كلمة مرور الطالب وأُلغيت جلساته الحالية. سلّمه الكلمة الجديدة بنفسك." });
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
  return json(env, req, { token: await newSession(env, user.id, req, b.deviceId, user.role), user: publicUser(user) });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/$/, "") || "/";
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(env, req) });
    try {
      await ensureSchema(env);
      if (path === "/api/health") { const chk = await env.DB.prepare("SELECT COUNT(*) AS c FROM videos WHERE title=? AND youtube_id='vXfSSkWOBdU'").bind("مشكلتك انحلت في الانجليزية مع اكاديميه نور").first(); return json(env, req, { ok: true, service: "noor-api", englishIntroReplaced: !!(chk && chk.c), features: { studentApproval: true, adminStudents: true, studentAccess: true, contentProtection: true, adminPasswordReset: true, securityHardening: true } }); }
      if (path === "/api/tracks" && req.method === "GET") return json(env, req, { tracks: TRACKS });
      if (path === "/api/auth/signup" && req.method === "POST") return signup(env, req);
      if (path === "/api/auth/login" && req.method === "POST") return login(env, req);
      if (path === "/api/auth/google-admin" && req.method === "POST") return googleAdminLogin(env, req);
      if (path === "/api/auth/forgot" && req.method === "POST")
        return fail(env, req, 501, "استعادة كلمة المرور بالبريد غير مفعّلة بعد. راسل إدارة الأكاديمية عبر واتساب +211913409769 لطلب إعادة تعيينها.");

      const videoCoverPub = path.match(/^\/api\/videos\/([\w-]+)\/cover$/);
      if (videoCoverPub && req.method === "GET") return serveCover(env, req, videoCoverPub[1]);
      const videoStream = path.match(/^\/api\/videos\/([\w-]+)\/stream$/);
      if (videoStream && req.method === "GET") return stream(env, req, url, videoStream[1]);
      const videoToken = path.match(/^\/api\/videos\/([\w-]+)\/stream-token$/);
      if (videoToken && req.method === "POST") return streamToken(env, req, videoToken[1]);
      const videoRenew = path.match(/^\/api\/videos\/([\w-]+)\/stream-token\/renew$/);
      if (videoRenew && req.method === "POST") return renewStreamToken(env, req, videoRenew[1]);

      if (path === "/api/admin/staff" && req.method === "GET") return listStaff(env, req);
      if (path === "/api/admin/staff" && req.method === "POST") return createStaff(env, req);
      if (path === "/api/admin/staff/invite" && req.method === "POST") return createInvite(env, req);
      if (path === "/api/auth/invite/accept" && req.method === "POST") return acceptInvite(env, req);
      const staffRole = path.match(/^\/api\/admin\/staff\/([\w-]+)\/role$/);
      if (staffRole && req.method === "POST") return setStaffRole(env, req, staffRole[1]);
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
      const studentAction = path.match(/^\/api\/admin\/students\/([\w-]+)\/(approve|reject)$/);
      if (studentAction && req.method === "POST")
        return setStudentStatus(env, req, studentAction[1], studentAction[2] === "approve" ? "approved" : "rejected");
      if (path === "/api/admin/videos" && req.method === "GET") return listAdminVideos(env, req);
      if (path === "/api/admin/videos/youtube" && req.method === "POST") return addYoutubeLesson(env, req);
      if (path === "/api/admin/videos/init" && req.method === "POST") return uploadInit(env, req);
      if (path === "/api/admin/videos/part" && req.method === "PUT") return uploadPart(env, req, url);
      if (path === "/api/admin/videos/complete" && req.method === "POST") return uploadComplete(env, req);
      if (path === "/api/admin/videos/abort" && req.method === "POST") return uploadAbort(env, req);
      const videoCover = path.match(/^\/api\/admin\/videos\/([\w-]+)\/cover$/);
      if (videoCover && req.method === "PUT") return uploadCover(env, req, videoCover[1]);
      const videoReplace = path.match(/^\/api\/admin\/videos\/([\w-]+)\/replace-(init|complete|abort)$/);
      if (videoReplace && req.method === "POST") {
        if (videoReplace[2] === "init") return replaceInit(env, req, videoReplace[1]);
        if (videoReplace[2] === "complete") return replaceComplete(env, req, videoReplace[1]);
        return replaceAbort(env, req, videoReplace[1]);
      }
      const videoVis = path.match(/^\/api\/admin\/videos\/([\w-]+)\/visibility$/);
      if (videoVis && req.method === "POST") return setVideoVisibility(env, req, videoVis[1]);
      const videoDelete = path.match(/^\/api\/admin\/videos\/([\w-]+)$/);
      if (videoDelete && req.method === "PATCH") return updateVideo(env, req, videoDelete[1]);
      if (videoDelete && req.method === "DELETE") return deleteVideo(env, req, videoDelete[1]);

      const user = await currentUser(env, req);
      if (!user) return fail(env, req, 401, "سجّل دخولك أولاً.");
      if (path === "/api/auth/me" && req.method === "GET") return json(env, req, { user: publicUser(await withAccess(env, user)) });
      if (path === "/api/auth/logout" && req.method === "POST") {
        const token = (req.headers.get("Authorization") || "").slice(7);
        await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
        return json(env, req, { ok: true });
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
