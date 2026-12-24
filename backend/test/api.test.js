import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { generateKeyPairSync, createSign } from "node:crypto";
import worker, { parseRange } from "../src/index.js";

function makeEnv() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const DB = {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...a) { args = a; return stmt; },
        async first() { return db.prepare(sql).get(...args) ?? null; },
        async all() { return { results: db.prepare(sql).all(...args) }; },
        async run() { db.prepare(sql).run(...args); return { success: true }; },
      };
      return stmt;
    },
  };
  const store = new Map(); const uploads = new Map();
  const VIDEOS = {
    async createMultipartUpload(key) {
      const uploadId = "up-" + Math.random();
      uploads.set(uploadId, { key, parts: new Map() });
      return { uploadId };
    },
    resumeMultipartUpload(key, uploadId) {
      const up = uploads.get(uploadId);
      return {
        async uploadPart(n, body) {
          const buf = Buffer.from(await new Response(body).arrayBuffer());
          up.parts.set(n, buf);
          return { partNumber: n, etag: "etag" + n };
        },
        async complete(parts) {
          const buf = Buffer.concat(parts.map((p) => up.parts.get(p.partNumber)));
          store.set(key, buf);
        },
        async abort() { uploads.delete(uploadId); },
      };
    },
    async get(key, opts) {
      const buf = store.get(key);
      if (!buf) return null;
      const slice = opts?.range ? buf.subarray(opts.range.offset, opts.range.offset + opts.range.length) : buf;
      return { body: slice };
    },
    async head(key) { const b = store.get(key); return b ? { size: b.length } : null; },
    async delete(key) { store.delete(key); },
    async put(key, buf) { store.set(key, Buffer.from(buf)); },
  };
  return { DB, VIDEOS, ADMIN_EMAILS: "info@alwarithtech.com",
    ADMIN_SIGNUP_CODE: "test-admin-secret-code-123", _store: store, _db: db };
}
const req = (path, opts = {}) => new Request("https://api.test" + path, {
  ...opts,
  headers: { Origin: "https://amarnasir632-bit.github.io", "Content-Type": "application/json", ...(opts.headers || {}) },
});
const post = (path, data, token) => req(path, {
  method: "POST", body: JSON.stringify(data),
  headers: token ? { Authorization: "Bearer " + token } : {},
});

test("range parsing", () => {
  assert.deepEqual(parseRange("bytes=2-5", 10), { offset: 2, length: 4, start: 2, end: 5 });
  assert.deepEqual(parseRange("bytes=-3", 10), { offset: 7, length: 3, start: 7, end: 9 });
  assert.equal(parseRange("bytes=20-30", 10), "invalid");
  assert.equal(parseRange("", 10), null);
});

test("full flow: self signup with track, locked lessons, grant, enroll, upload, stream, revoke", async () => {
  const env = makeEnv();
  // student signup + duplicate + wrong login
  // بلا اختيار مسار يُرفض التسجيل
  let r = await worker.fetch(post("/api/auth/signup",
    { firstName: "أحمد", lastName: "محمد", email: "a@b.com", password: "NoorLearn9", terms: true }), env);
  assert.equal(r.status, 400);
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "أحمد", lastName: "محمد", email: "a@b.com", password: "NoorLearn9", terms: true, trackId: "english" }), env);
  assert.equal(r.status, 201);
  const pendingBody = await r.json();
  assert.equal(pendingBody.awaitingAccess, true);
  assert.equal(pendingBody.user.status, "pending");
  assert.equal(pendingBody.user.chosenTrackId, "english");
  assert.deepEqual(pendingBody.user.grantedTracks, []);
  assert.ok(pendingBody.token); // الحساب يعمل ويدخل فورًا
  const earlyStudent = pendingBody.token;
  // يدخل اللوحة ويرى المسارات، لكن لا دروس ولا تسجيل في مسار قبل المنح
  r = await worker.fetch(req("/api/me/dashboard", { headers: { Authorization: "Bearer " + earlyStudent } }), env);
  assert.equal(r.status, 200);
  const earlyDash = await r.json();
  assert.deepEqual(earlyDash.grantedTracks, []);
  assert.equal(earlyDash.videos.length, 0);
  assert.equal(earlyDash.tracks.find((t) => t.id === "english").chosen, true);
  r = await worker.fetch(post("/api/enrollments", { trackId: "english" }, earlyStudent), env);
  assert.equal(r.status, 403);
  // والدخول بكلمة المرور يعمل أيضًا قبل المنح
  r = await worker.fetch(post("/api/auth/login", { email: "a@b.com", password: "NoorLearn9" }), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "أحمد", lastName: "محمد", email: "a@b.com", password: "NoorLearn9", terms: true, trackId: "english" }), env);
  assert.equal(r.status, 409);
  r = await worker.fetch(post("/api/auth/login", { email: "a@b.com", password: "wrong-pass" }), env);
  assert.equal(r.status, 401);

  // admin email alone is NOT enough: no code / wrong code rejected, no account created
  for (const adminCode of [undefined, "wrong-code-wrong-code"]) {
    r = await worker.fetch(post("/api/auth/signup",
      { firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com", password: "adminpass1", terms: true, adminCode }), env);
    assert.equal(r.status, 403);
  }
  // admin signup (ADMIN_EMAILS + secret code) and chunked upload of 20 bytes in 2 parts
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com", password: "adminpass1", terms: true,
      adminCode: "test-admin-secret-code-123" }), env);
  assert.equal(r.status, 201);
  const adminBody = await r.json();
  assert.equal(adminBody.user.role, "admin");
  const admin = adminBody.token;
  // الإدارة ترى الطالب بلا أهلية وتمنحه مساره المختار فقط
  r = await worker.fetch(req("/api/admin/students",
    { headers: { Authorization: "Bearer " + admin } }), env);
  assert.equal(r.status, 200);
  const pending = (await r.json()).students;
  assert.equal(pending.length, 1);
  assert.equal(pending[0].email, "a@b.com");
  assert.deepEqual(pending[0].grantedTracks, []);
  r = await worker.fetch(post(`/api/admin/students/${pending[0].id}/access`,
    { trackId: "english", action: "grant" }, admin), env);
  assert.equal(r.status, 200);
  const grantBody = await r.json();
  assert.equal(grantBody.user.status, "approved");
  assert.deepEqual(grantBody.grantedTracks, ["english"]);
  r = await worker.fetch(post("/api/auth/login", { email: "a@b.com", password: "NoorLearn9" }), env);
  assert.equal(r.status, 200);
  const student = (await r.json()).token;
  // approved student still cannot upload or list students
  r = await worker.fetch(post("/api/admin/videos/init",
    { title: "درس", trackId: "english", sizeBytes: 10, contentType: "video/mp4" }, student), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(req("/api/admin/students", { headers: { Authorization: "Bearer " + student } }), env);
  assert.equal(r.status, 403);
  const data = Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from("ftypisom"), Buffer.from("56789ABC")]); // 20 بايت MP4 بصمة
  r = await worker.fetch(post("/api/admin/videos/init",
    { title: "الدرس الأول", trackId: "english", sizeBytes: data.length, contentType: "video/mp4" }, admin), env);
  assert.equal(r.status, 201);
  const { videoId, key, uploadId } = await r.json();
  const parts = [];
  for (const [n, chunk] of [[1, data.subarray(0, 10)], [2, data.subarray(10)]]) {
    r = await worker.fetch(req(
      `/api/admin/videos/part?key=${encodeURIComponent(key)}&uploadId=${uploadId}&partNumber=${n}`,
      { method: "PUT", body: chunk, headers: { Authorization: "Bearer " + admin, "Content-Type": "video/mp4" } }), env);
    assert.equal(r.status, 200);
    parts.push(await r.json());
  }
  r = await worker.fetch(post("/api/admin/videos/complete", { videoId, uploadId, parts }, admin), env);
  assert.equal(r.status, 200);
  assert.equal(env._store.get(key).toString(), data.toString());

  // not enrolled yet: cannot watch
  r = await worker.fetch(post(`/api/videos/${videoId}/stream-token`, {}, student), env);
  assert.equal(r.status, 403);
  // enroll then watch with range
  r = await worker.fetch(post("/api/enrollments", { trackId: "english" }, student), env);
  assert.equal(r.status, 201);
  r = await worker.fetch(req("/api/me/dashboard", { headers: { Authorization: "Bearer " + student } }), env);
  const dash = await r.json();
  assert.deepEqual(dash.enrolled, ["english"]);
  assert.equal(dash.videos.length, 1);
  r = await worker.fetch(post(`/api/videos/${videoId}/stream-token`, {}, student), env);
  const { url } = await r.json();
  r = await worker.fetch(req(url, { headers: { Range: "bytes=5-9" } }), env);
  assert.equal(r.status, 206);
  assert.equal(r.headers.get("Content-Range"), "bytes 5-9/20");
  assert.equal(await r.text(), "typis");
  // سحب الأهلية يقفل الدروس ورابط البث القائم، والحساب نفسه يبقى يعمل
  r = await worker.fetch(post(`/api/admin/students/${pending[0].id}/access`,
    { trackId: "english", action: "revoke" }, admin), env);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).grantedTracks, []);
  r = await worker.fetch(req("/api/me/dashboard", { headers: { Authorization: "Bearer " + student } }), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).videos.length, 0);
  r = await worker.fetch(post(`/api/videos/${videoId}/stream-token`, {}, student), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(req(url), env);
  assert.equal(r.status, 401); // رابط البث السابق مات مع السحب
  r = await worker.fetch(post("/api/auth/login", { email: "a@b.com", password: "NoorLearn9" }), env);
  assert.equal(r.status, 200);
  // سجل التدقيق: منح ثم سحب، بفاعل ووقت
  r = await worker.fetch(req("/api/admin/students", { headers: { Authorization: "Bearer " + admin } }), env);
  const audit = (await r.json()).audit;
  assert.deepEqual(audit.map((a) => a.action), ["revoke", "grant"]);
  assert.ok(audit.every((a) => a.trackId === "english" && a.actorName && a.createdAt));
  // logout kills session
  await worker.fetch(post("/api/auth/logout", {}, student), env);
  r = await worker.fetch(req("/api/auth/me", { headers: { Authorization: "Bearer " + student } }), env);
  assert.equal(r.status, 401);
});

test("no auto-promotion by owner email; existing DB admin kept; password change revokes sessions", async () => {
  // secret not configured in Cloudflare yet -> admin email cannot register at all
  const env = makeEnv();
  delete env.ADMIN_SIGNUP_CODE;
  let r = await worker.fetch(post("/api/auth/signup",
    { firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com", password: "adminpass1", terms: true,
      adminCode: "anything-anything-anything" }), env);
  assert.equal(r.status, 403);

  // حساب طالب ببريد المالك لا يُرقّى عند الدخول ولا في القاعدة (P0)
  const env2 = makeEnv();
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "طالب", lastName: "عادي", email: "s@b.com", password: "NoorLearn9", terms: true, trackId: "arabic" }), env2);
  assert.equal(r.status, 201);
  env2._db.prepare("UPDATE users SET email='info@alwarithtech.com', status='pending'").run();
  r = await worker.fetch(post("/api/auth/login",
    { email: "info@alwarithtech.com", password: "NoorLearn9" }), env2);
  assert.equal(r.status, 200);
  const notPromoted = (await r.json()).user;
  assert.equal(notPromoted.role, "student");
  assert.equal(notPromoted.status, "pending");
  assert.equal(env2._db.prepare(
    "SELECT role FROM users WHERE email='info@alwarithtech.com'").get().role, "student");

  // أول مدير عام بالرمز السري فقط؛ وبعده يُغلق التسجيل الذاتي للإدارة
  // ولو بالرمز الصحيح، والحساب القائم في القاعدة يبقى admin كما هو
  const env3 = makeEnv();
  delete env3.ADMIN_EMAILS; // بريدا المالك مثبّتان في الكود لحماية التسجيل
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "إدارة", lastName: "نور", email: "admin@alwarithtech.com", password: "NoorAdmin9",
      terms: true, adminCode: "test-admin-secret-code-123" }), env3);
  assert.equal(r.status, 201);
  const login3 = await r.json();
  assert.equal(login3.user.role, "admin");
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "ثانٍ", lastName: "منتحل", email: "info@alwarithtech.com", password: "NoorAdmin9",
      terms: true, adminCode: "test-admin-secret-code-123" }), env3);
  assert.equal(r.status, 403); // مدير معتمد موجود: لا تسجيل إدارة ذاتيًا
  assert.equal(env3._db.prepare(
    "SELECT COUNT(*) n FROM users WHERE email='info@alwarithtech.com'").get().n, 0);
  // مدير قائم ينشئ حساب المالك الثاني بقراره، ويدخل admin كما في القاعدة
  r = await worker.fetch(post("/api/admin/staff",
    { firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com",
      password: "NoorAdmin9", role: "admin" }, login3.token), env3);
  assert.equal(r.status, 201);
  r = await worker.fetch(post("/api/auth/login",
    { email: "info@alwarithtech.com", password: "NoorAdmin9" }), env3);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).user.role, "admin");
  // تغيير كلمة المرور ذاتيًا بالحالية الصحيحة فقط، ويلغي كل الجلسات
  r = await worker.fetch(post("/api/auth/change-password",
    { currentPassword: "wrong-pass1", password: "admin1234" }, login3.token), env3);
  assert.equal(r.status, 401);
  r = await worker.fetch(post("/api/auth/change-password",
    { currentPassword: "NoorAdmin9", password: "admin1234" }, login3.token), env3);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).sessionsRevoked, true);
  r = await worker.fetch(req("/api/auth/me",
    { headers: { Authorization: "Bearer " + login3.token } }), env3);
  assert.equal(r.status, 401); // الجلسة الحالية نفسها أُلغيت
  r = await worker.fetch(post("/api/auth/login",
    { email: "admin@alwarithtech.com", password: "admin1234" }), env3);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).user.role, "admin");
});

test("login rate limit: 5 failures lock 15 minutes, success clears counter", async () => {
  const env = makeEnv();
  let r = await worker.fetch(post("/api/auth/signup",
    { firstName: "طالب", lastName: "حد", email: "limit@b.com", password: "NoorLearn9",
      terms: true, trackId: "english" }), env);
  assert.equal(r.status, 201);
  const wrong = () => worker.fetch(post("/api/auth/login",
    { email: "limit@b.com", password: "WrongPass9" }), env);
  const right = () => worker.fetch(post("/api/auth/login",
    { email: "limit@b.com", password: "NoorLearn9" }), env);
  // 4 فاشلة ثم دخول صحيح يصفّر العدّاد فلا يقفل بعد 4 أخرى
  for (let i = 0; i < 4; i++) { r = await wrong(); assert.equal(r.status, 401); }
  r = await right(); assert.equal(r.status, 200);
  for (let i = 0; i < 4; i++) { r = await wrong(); assert.equal(r.status, 401); }
  r = await right(); assert.equal(r.status, 200);
  // 5 فاشلة تقفل: حتى كلمة المرور الصحيحة تُرفض 429 مع Retry-After
  for (let i = 0; i < 5; i++) { r = await wrong(); assert.equal(r.status, 401); }
  r = await right();
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("Retry-After")) > 0);
  assert.ok((await r.json()).retryAfterSeconds > 0);
  // حساب آخر من نفس الشبكة لا يُقفل بعدّاد هذا البريد
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "طالب", lastName: "آخر", email: "other@b.com", password: "NoorLearn9",
      terms: true, trackId: "english" }), env);
  assert.equal(r.status, 201);
  r = await worker.fetch(post("/api/auth/login",
    { email: "other@b.com", password: "NoorLearn9" }), env);
  assert.equal(r.status, 200);
});

test("google admin login: fail-closed unconfigured; verified admin email links via Firebase token", async () => {
  const env = makeEnv();
  let r = await worker.fetch(post("/api/auth/google-admin", { idToken: "x.y.z" }), env);
  assert.equal(r.status, 501); // no FIREBASE_PROJECT_ID yet; password login untouched

  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  jwk.kid = "test-kid"; jwk.alg = "RS256"; jwk.use = "sig";
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ keys: [jwk] }),
    { headers: { "Content-Type": "application/json" } });
  const sign = (claims) => {
    const head = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-kid" })).toString("base64url");
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const sig = createSign("RSA-SHA256").update(head + "." + body).sign(privateKey).toString("base64url");
    return `${head}.${body}.${sig}`;
  };
  const nowS = Math.floor(Date.now() / 1000);
  const base = { iss: "https://securetoken.google.com/noor-test", aud: "noor-test",
    sub: "google-sub-1", iat: nowS, exp: nowS + 3600, name: "إدارة نور" };
  try {
    env.FIREBASE_PROJECT_ID = "noor-test";
    // non-admin Google email refused
    r = await worker.fetch(post("/api/auth/google-admin",
      { idToken: sign({ ...base, email: "someone@gmail.com", email_verified: true }) }), env);
    assert.equal(r.status, 403);
    // unverified admin email refused
    r = await worker.fetch(post("/api/auth/google-admin",
      { idToken: sign({ ...base, email: "info@alwarithtech.com", email_verified: false }) }), env);
    assert.equal(r.status, 403);
    // verified admin email creates approved admin and returns a session
    r = await worker.fetch(post("/api/auth/google-admin",
      { idToken: sign({ ...base, email: "info@alwarithtech.com", email_verified: true }) }), env);
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.user.role, "admin");
    assert.equal(body.user.status, "approved");
    r = await worker.fetch(req("/api/admin/students", { headers: { Authorization: "Bearer " + body.token } }), env);
    assert.equal(r.status, 200);
  } finally { globalThis.fetch = realFetch; }
});

test("student without eligibility enters dashboard but cannot enroll or watch", async () => {
  const env = makeEnv();
  let r = await worker.fetch(post("/api/auth/signup",
    { firstName: "طالب", lastName: "معلق", email: "p@b.com", password: "NoorLearn9", terms: true, trackId: "computer" }), env);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).awaitingAccess, true);
  // حتى لو وُجدت جلسة قديمة/مسرّبة، البوابة خادمية
  const { createHash } = await import("node:crypto");
  const token = "pending-session-token";
  const user = env._db.prepare("SELECT id FROM users WHERE email='p@b.com'").get();
  env._db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)")
    .run(createHash("sha256").update(token).digest("hex"), user.id,
      Math.floor(Date.now() / 1000) + 3600, Math.floor(Date.now() / 1000));
  r = await worker.fetch(req("/api/me/dashboard", { headers: { Authorization: "Bearer " + token } }), env);
  assert.equal(r.status, 200);
  const dash2 = await r.json();
  assert.deepEqual(dash2.grantedTracks, []);
  assert.equal(dash2.videos.length, 0);
  r = await worker.fetch(post("/api/enrollments", { trackId: "english" }, token), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(post("/api/videos/any-id/stream-token", {}, token), env);
  assert.equal(r.status, 404); // لا فيديو أصلًا؛ ومع فيديو حقيقي canWatch ترفض المعلّق
  r = await worker.fetch(req("/api/health"), env);
  assert.equal((await r.json()).features.studentAccess, true);
});

test("admin lessons list and delete: admin succeeds, student refused", async () => {
  const env = makeEnv();
  let r = await worker.fetch(post("/api/auth/signup", {
    firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com",
    password: "NoorLearn9", terms: true, adminCode: "test-admin-secret-code-123",
  }), env);
  const admin = (await r.json()).token;
  r = await worker.fetch(post("/api/auth/signup", {
    firstName: "طالب", lastName: "تجريبي", email: "s@b.com",
    password: "NoorLearn9", terms: true, trackId: "english",
  }), env);
  const student = (await r.json()).token;
  const adminId = env._db.prepare("SELECT id FROM users WHERE email=?")
    .get("info@alwarithtech.com").id;
  env._db.prepare(
    `INSERT INTO videos(id,title,track_id,r2_key,content_type,size_bytes,status,uploaded_by,created_at)
     VALUES(?,?,?,?,?,?,?,?,?)`)
    .run("vid-del", "درس للحذف", "english", "videos/vid-del.mp4", "video/mp4", 1, "ready", adminId, 1);
  env._store.set("videos/vid-del.mp4", Buffer.from("x"));

  // غير الإدارة: لا قائمة ولا حذف
  r = await worker.fetch(req("/api/admin/videos", { headers: { Authorization: "Bearer " + student } }), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(req("/api/admin/videos/vid-del",
    { method: "DELETE", headers: { Authorization: "Bearer " + student } }), env);
  assert.equal(r.status, 403);
  assert.ok(env._store.has("videos/vid-del.mp4"));

  // الإدارة: القائمة تعرض الدرس، والحذف يزيل السجل والملف
  r = await worker.fetch(req("/api/admin/videos", { headers: { Authorization: "Bearer " + admin } }), env);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).videos.map((v) => v.id), ["vid-del"]);
  r = await worker.fetch(req("/api/admin/videos/vid-del",
    { method: "DELETE", headers: { Authorization: "Bearer " + admin } }), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).fileDeleted, true);
  assert.equal(env._store.has("videos/vid-del.mp4"), false);
  r = await worker.fetch(req("/api/admin/videos", { headers: { Authorization: "Bearer " + admin } }), env);
  assert.deepEqual((await r.json()).videos, []);
  // حذف ثانٍ: رسالة عربية واضحة لا خطأ خام
  r = await worker.fetch(req("/api/admin/videos/vid-del",
    { method: "DELETE", headers: { Authorization: "Bearer " + admin } }), env);
  assert.equal(r.status, 404);
  assert.match((await r.json()).error, /غير موجود/);
});

test("content protection: session/device-bound short stream link, renew, session limit", async () => {
  const env = makeEnv();
  const UA1 = { "User-Agent": "PhoneA", "CF-Connecting-IP": "1.2.3.4" };
  const UA2 = { "User-Agent": "OtherDevice", "CF-Connecting-IP": "5.6.7.8" };
  const signup = async (email, extra = {}) => {
    const r = await worker.fetch(req("/api/auth/signup", {
      method: "POST", headers: UA1,
      body: JSON.stringify({ firstName: "طالب", lastName: "حماية", email,
        password: "NoorLearn9", terms: true, trackId: "english", ...extra }),
    }), env);
    assert.equal(r.status, 201);
    return r.json();
  };
  const adminR = await worker.fetch(post("/api/auth/signup", {
    firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com",
    password: "NoorLearn9", terms: true, adminCode: "test-admin-secret-code-123",
  }), env);
  const admin = (await adminR.json()).token;
  const a = await signup("a-protect@b.com", { deviceId: "device-a1" });
  const b = await signup("b-protect@b.com", { deviceId: "device-b1" });
  for (const u of [a.user, b.user]) {
    const r = await worker.fetch(post(`/api/admin/students/${u.id}/access`,
      { trackId: "english", action: "grant" }, admin), env);
    assert.equal(r.status, 200);
  }
  for (const u of [a, b]) {
    const r = await worker.fetch(req("/api/enrollments", {
      method: "POST", headers: { ...UA1, Authorization: "Bearer " + u.token },
      body: JSON.stringify({ trackId: "english" }),
    }), env);
    assert.equal(r.status, 201);
  }
  env._db.prepare(
    `INSERT INTO videos(id,title,track_id,r2_key,content_type,size_bytes,status,uploaded_by,created_at)
     VALUES(?,?,?,?,?,?,?,?,?)`)
    .run("vid-protect", "درس محمي", "english", "videos/vid-protect.mp4", "video/mp4", 4, "ready",
      env._db.prepare("SELECT id FROM users WHERE role='admin'").get().id, 1);
  env._store.set("videos/vid-protect.mp4", Buffer.from("data"));

  // الممنوح يحصل على رابط قصير وعلامة مائية باسمه وبريده
  let r = await worker.fetch(req("/api/videos/vid-protect/stream-token", {
    method: "POST", headers: { ...UA1, Authorization: "Bearer " + a.token }, body: "{}",
  }), env);
  assert.equal(r.status, 200);
  const issued = await r.json();
  assert.equal(issued.expiresInSeconds, 600);
  assert.equal(issued.watermark, undefined);
  const url = issued.url;
  const t = new URL("https://api.test" + url).searchParams.get("t");

  // نفس الجهاز/الشبكة: يعمل. جهاز آخر أو شبكة أخرى أو بلا رابط: يُرفض
  r = await worker.fetch(req(url, { headers: UA1 }), env);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), "data");
  r = await worker.fetch(req(url, { headers: UA2 }), env);
  assert.equal(r.status, 401);
  r = await worker.fetch(req(url, { headers: { "User-Agent": "PhoneA", "CF-Connecting-IP": "9.9.9.9" } }), env);
  assert.equal(r.status, 401);
  r = await worker.fetch(req("/api/videos/vid-protect/stream", { headers: UA1 }), env);
  assert.equal(r.status, 401);

  // طالب آخر لا يجدّد رابط غيره، وصاحبه يجدّده فيمتد عمره
  r = await worker.fetch(req("/api/videos/vid-protect/stream-token/renew", {
    method: "POST", headers: { ...UA1, Authorization: "Bearer " + b.token },
    body: JSON.stringify({ t }),
  }), env);
  assert.equal(r.status, 403);
  env._db.prepare("UPDATE stream_tokens SET expires_at=?")
    .run(Math.floor(Date.now() / 1000) + 60);
  r = await worker.fetch(req("/api/videos/vid-protect/stream-token/renew", {
    method: "POST", headers: { ...UA1, Authorization: "Bearer " + a.token },
    body: JSON.stringify({ t }),
  }), env);
  assert.equal(r.status, 200);
  const exp = env._db.prepare("SELECT expires_at FROM stream_tokens").get().expires_at;
  assert.ok(exp > Math.floor(Date.now() / 1000) + 500);

  // الرابط المنتهي يُرفض، ولا يُبعث بالتجديد بعد موته بزمن
  env._db.prepare("UPDATE stream_tokens SET expires_at=?")
    .run(Math.floor(Date.now() / 1000) - 3600);
  r = await worker.fetch(req(url, { headers: UA1 }), env);
  assert.equal(r.status, 401);
  r = await worker.fetch(req("/api/videos/vid-protect/stream-token/renew", {
    method: "POST", headers: { ...UA1, Authorization: "Bearer " + a.token },
    body: JSON.stringify({ t }),
  }), env);
  assert.equal(r.status, 401);

  // رابط جديد ثم سحب الأهلية: لا مشاهدة
  r = await worker.fetch(req("/api/videos/vid-protect/stream-token", {
    method: "POST", headers: { ...UA1, Authorization: "Bearer " + a.token }, body: "{}",
  }), env);
  const url2 = (await r.json()).url;
  r = await worker.fetch(post(`/api/admin/students/${a.user.id}/access`,
    { trackId: "english", action: "revoke" }, admin), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(req(url2, { headers: UA1 }), env);
  assert.equal(r.status, 401);
  r = await worker.fetch(req("/api/videos/vid-protect/stream-token", {
    method: "POST", headers: { ...UA1, Authorization: "Bearer " + a.token }, body: "{}",
  }), env);
  assert.equal(r.status, 403);

  // حد الجلسات: ثلاثة أجهزة تعمل، الرابع يُرفض برسالة عربية، وإعادة الدخول
  // من جهاز معروف لا تُقفل، وبعد خروج جهاز يدخل الرابع
  const login = (deviceId) => worker.fetch(req("/api/auth/login", {
    method: "POST", headers: UA1,
    body: JSON.stringify({ email: "b-protect@b.com", password: "NoorLearn9", deviceId }),
  }), env);
  r = await login("device-b2"); assert.equal(r.status, 200);
  const b2 = (await r.json()).token;
  r = await login("device-b3"); assert.equal(r.status, 200);
  r = await login("device-b4");
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /ثلاثة أجهزة/);
  r = await login("device-b1"); assert.equal(r.status, 200); // جهازه المعتاد
  await worker.fetch(post("/api/auth/logout", {}, b2), env);
  r = await login("device-b4"); assert.equal(r.status, 200);

  r = await worker.fetch(req("/api/health"), env);
  assert.equal((await r.json()).features.contentProtection, true);
});

test("admin resets student password; student cannot; old password and sessions die", async () => {
  const env = makeEnv();
  let r = await worker.fetch(post("/api/auth/signup",
    { firstName: "طالب", lastName: "نور", email: "s@b.com", password: "oldpassword1", terms: true, trackId: "arabic" }), env);
  assert.equal(r.status, 201);
  const student = (await r.json()).token;
  const sid = env._db.prepare("SELECT id FROM users WHERE email='s@b.com'").get().id;
  // student cannot reset own or anyone's password via admin route
  r = await worker.fetch(post(`/api/admin/students/${sid}/reset-password`, { password: "newpassword1" }, student), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com", password: "adminpass1", terms: true,
      adminCode: "test-admin-secret-code-123" }), env);
  const admin = (await r.json()).token;
  // too short rejected
  r = await worker.fetch(post(`/api/admin/students/${sid}/reset-password`, { password: "short" }, admin), env);
  assert.equal(r.status, 400);
  r = await worker.fetch(post(`/api/admin/students/${sid}/reset-password`, { password: "newpassword1" }, admin), env);
  assert.equal(r.status, 200);
  // old session revoked, old password dead, new password works
  r = await worker.fetch(req("/api/auth/me", { headers: { Authorization: "Bearer " + student } }), env);
  assert.equal(r.status, 401);
  r = await worker.fetch(post("/api/auth/login", { email: "s@b.com", password: "oldpassword1" }), env);
  assert.equal(r.status, 401);
  r = await worker.fetch(post("/api/auth/login", { email: "s@b.com", password: "newpassword1" }), env);
  assert.equal(r.status, 200);
});

test("security hardening: HTML name, common/weak password, student upload refused", async () => {
  const env = makeEnv();
  const base = { lastName: "محمد", email: "sec@b.com", password: "NoorLearn9",
    terms: true, trackId: "english" };
  // حمولة حقن HTML في الاسم تُرفض خادميًا ولا تُخزن
  let r = await worker.fetch(post("/api/auth/signup",
    { ...base, firstName: '<img src=x onerror=alert(1)>' }), env);
  assert.equal(r.status, 400);
  r = await worker.fetch(post("/api/auth/signup",
    { ...base, firstName: "أ".repeat(41) }), env);
  assert.equal(r.status, 400);
  assert.equal(env._db.prepare("SELECT COUNT(*) n FROM users").get().n, 0);
  // كلمات شائعة/أحادية النوع تُرفض
  for (const password of ["12345678", "password1", "abcdefgh", "11111111"]) {
    r = await worker.fetch(post("/api/auth/signup",
      { ...base, firstName: "أحمد", password }), env);
    assert.equal(r.status, 400, password);
  }
  // تسجيل سليم ثم محاولة رفع كطالب: رفض خادمي 403، وبلا جلسة 401
  r = await worker.fetch(post("/api/auth/signup", { ...base, firstName: "أحمد" }), env);
  assert.equal(r.status, 201);
  const student = (await r.json()).token;
  const init = { title: "درس", trackId: "english", sizeBytes: 10, contentType: "video/mp4" };
  r = await worker.fetch(post("/api/admin/videos/init", init, student), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(post("/api/admin/videos/init", init), env);
  assert.equal(r.status, 401);
  r = await worker.fetch(req("/api/admin/videos",
    { headers: { Authorization: "Bearer " + student } }), env);
  assert.equal(r.status, 403);
  // رسالة البريد المكرر عامة لا تؤكد وجود الحساب صراحة
  r = await worker.fetch(post("/api/auth/signup", { ...base, firstName: "أحمد" }), env);
  assert.equal(r.status, 409);
  assert.doesNotMatch((await r.json()).error, /يوجد حساب/);
  // دخول فاشل: نفس الرسالة لبريد موجود وغير موجود
  const e1 = await (await worker.fetch(post("/api/auth/login",
    { email: "sec@b.com", password: "WrongPass9" }), env)).json();
  const e2 = await (await worker.fetch(post("/api/auth/login",
    { email: "nobody@b.com", password: "WrongPass9" }), env)).json();
  assert.equal(e1.error, e2.error);
});

test("multi-track signup; admin grants one track then all tracks", async () => {
  const env = makeEnv();
  let r = await worker.fetch(post("/api/auth/signup",
    { firstName: "طالب", lastName: "متعدد", email: "m@b.com", password: "NoorLearn9",
      terms: true, trackIds: ["english", "computer", "english"] }), env);
  assert.equal(r.status, 201);
  const body = await r.json();
  assert.deepEqual(body.user.chosenTrackIds, ["english", "computer"]);
  assert.deepEqual(body.user.grantedTracks, []);
  r = await worker.fetch(req("/api/me/dashboard",
    { headers: { Authorization: "Bearer " + body.token } }), env);
  const dash = await r.json();
  assert.deepEqual(dash.tracks.filter((t) => t.chosen).map((t) => t.id), ["english", "computer"]);
  // منهج غير صحيح يرفض
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "طالب", lastName: "خطأ", email: "x@b.com", password: "NoorLearn9",
      terms: true, trackIds: ["english", "nope"] }), env);
  assert.equal(r.status, 400);
  // إدارة: منح منهج معين ثم كل المناهج
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com", password: "adminpass1",
      terms: true, adminCode: "test-admin-secret-code-123" }), env);
  const admin = (await r.json()).token;
  r = await worker.fetch(req("/api/admin/students",
    { headers: { Authorization: "Bearer " + admin } }), env);
  const st = (await r.json()).students.find((s) => s.email === "m@b.com");
  assert.deepEqual(st.chosenTrackIds, ["english", "computer"]);
  r = await worker.fetch(post(`/api/admin/students/${st.id}/access`,
    { trackId: "computer", action: "grant" }, admin), env);
  assert.deepEqual((await r.json()).grantedTracks, ["computer"]);
  r = await worker.fetch(post(`/api/admin/students/${st.id}/access`,
    { trackId: "all", action: "grant" }, admin), env);
  assert.deepEqual((await r.json()).grantedTracks.sort(), ["arabic", "computer", "english"]);
});

test("guest catalog: browse without login, free lessons play, locked require login, admin sets free", async () => {
  const env = makeEnv();
  let r = await worker.fetch(post("/api/auth/signup", {
    firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com",
    password: "adminpass1", terms: true, adminCode: "test-admin-secret-code-123",
  }), env);
  const admin = (await r.json()).token;
  const adminId = env._db.prepare("SELECT id FROM users WHERE email=?")
    .get("info@alwarithtech.com").id;
  const ins = env._db.prepare(
    `INSERT INTO videos(id,title,track_id,r2_key,content_type,size_bytes,status,uploaded_by,created_at,youtube_id,is_free)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  ins.run("vid-free", "درس مجاني", "english", "videos/vid-free.mp4", "video/mp4", 4, "ready", adminId, 1, null, 1);
  ins.run("vid-locked", "درس مقفل", "english", "videos/vid-locked.mp4", "video/mp4", 4, "ready", adminId, 2, null, 0);
  ins.run("vid-yt-free", "يوتيوب مجاني", "arabic", "youtube:abcdefghijk", "video/youtube", 0, "ready", adminId, 3, "abcdefghijk", 1);
  ins.run("vid-yt-locked", "يوتيوب مقفل", "arabic", "youtube:lmnopqrstuv", "video/youtube", 0, "ready", adminId, 4, "lmnopqrstuv", 0);
  env._store.set("videos/vid-free.mp4", Buffer.from("free"));
  env._store.set("videos/vid-locked.mp4", Buffer.from("lock"));

  // زائر بلا حساب يعاين الكتالوج، ولا يتسرب معرّف يوتيوب المقفل
  r = await worker.fetch(req("/api/public/catalog"), env);
  assert.equal(r.status, 200);
  const catalog = await r.json();
  const eng = catalog.tracks.find((t) => t.id === "english");
  assert.deepEqual(eng.lessons.map((l) => [l.id, l.free]),
    [["vid-free", true], ["vid-locked", false]]);
  const ar = catalog.tracks.find((t) => t.id === "arabic");
  assert.equal(ar.lessons[0].youtubeId, "abcdefghijk");
  assert.equal(ar.lessons[1].youtubeId, null);

  // المجاني يُشاهد بلا دخول (ملف ويوتيوب)، والمقفل يطلب دخول
  r = await worker.fetch(post("/api/videos/vid-free/stream-token", {}), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).url, "/api/videos/vid-free/free-stream");
  r = await worker.fetch(req("/api/videos/vid-free/free-stream"), env);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), "free");
  r = await worker.fetch(post("/api/videos/vid-yt-free/stream-token", {}), env);
  assert.equal((await r.json()).youtubeId, "abcdefghijk");
  r = await worker.fetch(post("/api/videos/vid-locked/stream-token", {}), env);
  assert.equal(r.status, 401);
  r = await worker.fetch(req("/api/videos/vid-locked/free-stream"), env);
  assert.equal(r.status, 403);

  // طالب بلا منح يرى المجاني في لوحته
  r = await worker.fetch(post("/api/auth/signup", {
    firstName: "طالب", lastName: "زائر", email: "g@b.com", password: "NoorLearn9",
    terms: true, trackId: "english",
  }), env);
  const student = (await r.json()).token;
  r = await worker.fetch(req("/api/me/dashboard",
    { headers: { Authorization: "Bearer " + student } }), env);
  assert.deepEqual((await r.json()).videos.map((v) => v.id).sort(),
    ["vid-free", "vid-yt-free"]);

  // غير الإدارة لا يحدد المجاني، والإدارة تلغيه فيتوقف بث الزائر فورًا
  r = await worker.fetch(post("/api/admin/videos/vid-locked/free", { free: true }, student), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(post("/api/admin/videos/vid-free/free", { free: false }, admin), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(req("/api/videos/vid-free/free-stream"), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(post("/api/admin/videos/vid-locked/free", { free: true }, admin), env);
  assert.equal((await r.json()).isFree, true);
  r = await worker.fetch(req("/api/videos/vid-locked/free-stream"), env);
  assert.equal(await r.text(), "lock");
});

test("staff accounts, roles, invites, lesson edit/hide/cover", async () => {
  const env = makeEnv();
  let r = await worker.fetch(post("/api/auth/signup",
    { firstName: "عمار", lastName: "ناصر", email: "info@alwarithtech.com",
      password: "NoorAdmin9", terms: true, adminCode: "test-admin-secret-code-123" }), env);
  assert.equal(r.status, 201);
  const admin = (await r.json()).token;
  const auth = { Authorization: "Bearer " + admin };
  // قائمة الحسابات (كانت 404: تعذر تحميل الحسابات)
  r = await worker.fetch(req("/api/admin/staff", { headers: auth }), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).staff.length, 1);
  // إنشاء أستاذ يدويًا + دخوله + رفضه لقائمة الحسابات
  r = await worker.fetch(post("/api/admin/staff",
    { firstName: "أستاذ", lastName: "نور", email: "t@b.com", password: "TeachNoor9", role: "teacher" }, admin), env);
  assert.equal(r.status, 201);
  r = await worker.fetch(post("/api/auth/login", { email: "t@b.com", password: "TeachNoor9" }), env);
  const teacher = (await r.json()).token;
  r = await worker.fetch(req("/api/admin/staff", { headers: { Authorization: "Bearer " + teacher } }), env);
  assert.equal(r.status, 403);
  // دعوة مسجل مربوطة ببريده: بلا بريد تُرفض، وببريد المالك تُرفض إنشاءً
  // وقبولًا، وببريد غير المقصود تُرفض دون أن تُستهلك
  r = await worker.fetch(post("/api/admin/staff/invite", { role: "registrar" }, admin), env);
  assert.equal(r.status, 400);
  r = await worker.fetch(post("/api/admin/staff/invite",
    { role: "admin", email: "admin@alwarithtech.com" }, admin), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(post("/api/admin/staff/invite",
    { role: "registrar", email: "reg@b.com" }, admin), env);
  assert.equal(r.status, 201);
  const inv = (await r.json()).token;
  r = await worker.fetch(post("/api/auth/invite/accept",
    { token: inv, name: "منتحل", username: "admin@alwarithtech.com", password: "RegNoor99" }), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(post("/api/auth/invite/accept",
    { token: inv, name: "غيره", username: "someone@b.com", password: "RegNoor99" }), env);
  assert.equal(r.status, 403);
  assert.equal(env._db.prepare(
    "SELECT COUNT(*) n FROM users WHERE email IN ('admin@alwarithtech.com','someone@b.com')").get().n, 0);
  r = await worker.fetch(post("/api/auth/invite/accept",
    { token: inv, name: "مسجل نور", username: "reg@b.com", password: "RegNoor99" }), env);
  assert.equal(r.status, 201);
  r = await worker.fetch(post("/api/auth/invite/accept",
    { token: inv, name: "ثاني", username: "reg2@b.com", password: "RegNoor99" }), env);
  assert.equal(r.status, 400);
  // تغيير دور + حماية آخر مدير
  r = await worker.fetch(req("/api/admin/staff", { headers: auth }), env);
  const staff = (await r.json()).staff;
  const tRow = staff.find((u) => u.email === "t@b.com");
  const aRow = staff.find((u) => u.email === "info@alwarithtech.com");
  r = await worker.fetch(post(`/api/admin/staff/${tRow.id}/role`, { role: "registrar" }, admin), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(post(`/api/admin/staff/${aRow.id}/role`, { role: "teacher" }, admin), env);
  assert.equal(r.status, 400);
  // درس يوتيوب: تعديل وإخفاء وغلاف
  r = await worker.fetch(post("/api/admin/videos/youtube",
    { title: "درس", trackId: "english", youtube: "https://youtu.be/dQw4w9WgXcQ" }, admin), env);
  const vid = (await r.json()).videoId;
  r = await worker.fetch(req(`/api/admin/videos/${vid}`, { method: "PATCH", headers: auth,
    body: JSON.stringify({ title: "درس معدل", description: "وصف", trackId: "arabic" }) }), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(req(`/api/admin/videos/${vid}/cover`, { method: "PUT",
    headers: { ...auth, "Content-Type": "image/png" }, body: new Uint8Array([137, 80, 78, 71]) }), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(req(`/api/videos/${vid}/cover`), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(post(`/api/admin/videos/${vid}/visibility`, { hidden: true }, admin), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(req("/api/public/catalog"), env);
  const cat = await r.json();
  assert.equal(cat.tracks.flatMap((t) => t.lessons).length, 0);
  r = await worker.fetch(req("/api/admin/videos", { headers: auth }), env);
  const vids = (await r.json()).videos;
  assert.equal(vids[0].hidden, true);
  assert.equal(vids[0].hasCover, true);
  assert.equal(vids[0].title, "درس معدل");
});

test("device limit: admin capped at three active devices, new login evicts oldest", async () => {
  const env = makeEnv();
  let r = await worker.fetch(post("/api/auth/signup",
    { firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com", password: "adminpass1",
      terms: true, adminCode: "test-admin-secret-code-123", deviceId: "admin-dev-1" }), env);
  assert.equal(r.status, 201);
  const login = (deviceId) => worker.fetch(post("/api/auth/login",
    { email: "info@alwarithtech.com", password: "adminpass1", deviceId }), env);
  r = await login("admin-dev-2"); assert.equal(r.status, 200);
  r = await login("admin-dev-3"); assert.equal(r.status, 200);
  const oldest = env._db.prepare(
    "SELECT COUNT(*) AS n FROM sessions").get().n;
  assert.equal(oldest, 3);
  r = await login("admin-dev-4"); assert.equal(r.status, 200); // يطرد الأقدم لا يُقفل
  assert.equal(env._db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 3);
  r = await login("admin-dev-1"); assert.equal(r.status, 200); // جهاز معروف لا يُقفل
});

test("device limit counts real devices: legacy/duplicate/idle sessions do not block, admin can reset sessions", async () => {
  const env = makeEnv();
  let r = await worker.fetch(post("/api/auth/signup",
    { firstName: "طالب", lastName: "تجريبي", email: "trial@b.com", password: "NoorLearn9",
      terms: true, trackId: "english", deviceId: "phone-1" }), env);
  assert.equal(r.status, 201);
  const sid = env._db.prepare("SELECT id FROM users WHERE email='trial@b.com'").get().id;
  const nowS = Math.floor(Date.now() / 1000);
  const ins = env._db.prepare(
    "INSERT INTO sessions(token_hash,user_id,expires_at,created_at,device_key,last_seen_at) VALUES(?,?,?,?,?,?)");
  // جلسات قديمة بلا معرّف جهاز + مكررة لنفس الجهاز + خاملة: كانت تملأ الحد
  ins.run("legacy1", sid, nowS + 86400, nowS, null, nowS);
  ins.run("legacy2", sid, nowS + 86400, nowS, null, nowS);
  ins.run("dup1", sid, nowS + 86400, nowS, "same-device", nowS);
  ins.run("dup2", sid, nowS + 86400, nowS, "same-device", nowS);
  ins.run("idle1", sid, nowS + 86400, nowS - 8 * 86400, "idle-device", nowS - 8 * 86400);
  const login = (deviceId) => worker.fetch(post("/api/auth/login",
    { email: "trial@b.com", password: "NoorLearn9", deviceId }), env);
  r = await login("phone-2"); assert.equal(r.status, 200); // الجهاز الثاني الحقيقي يدخل
  // الأجهزة الفعلية الآن: phone-1 وsame-device وphone-2 = ثلاثة
  r = await login("phone-3"); assert.equal(r.status, 403); // الرابع الفعلي يُرفض
  // الإدارة تنهي الجلسات فيدخل من جديد دون تغيير كلمة المرور
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com", password: "adminpass1",
      terms: true, adminCode: "test-admin-secret-code-123", deviceId: "admin-dev-1" }), env);
  const admin = (await r.json()).token;
  r = await worker.fetch(post(`/api/admin/students/${sid}/reset-sessions`, {}, admin), env);
  assert.equal(r.status, 200);
  r = await login("phone-3"); assert.equal(r.status, 200);
});

const MP4 = Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from("ftypisom"), Buffer.from("12345678")]);
async function makeAdmin(env) {
  const r = await worker.fetch(post("/api/auth/signup",
    { firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com", password: "adminpass1",
      terms: true, adminCode: "test-admin-secret-code-123" }), env);
  assert.equal(r.status, 201);
  return (await r.json()).token;
}
async function makeStudent(env, email) {
  const r = await worker.fetch(post("/api/auth/signup",
    { firstName: "طالب", lastName: "نور", email, password: "NoorLearn9", terms: true, trackId: "english" }), env);
  assert.equal(r.status, 201);
  return r.json();
}

test("partial grant is not re-granted all tracks on new isolate; legacy backfill once", async () => {
  const env = makeEnv();
  const admin = await makeAdmin(env);
  const stu = await makeStudent(env, "partial@b.com");
  let r = await worker.fetch(post(`/api/admin/students/${stu.user.id}/access`,
    { trackId: "english", action: "grant" }, admin), env);
  assert.deepEqual((await r.json()).grantedTracks, ["english"]);
  // isolate جديد: كائن DB جديد بنفس القاعدة يعيد ensureSchema
  const env2 = { ...env, DB: { prepare: env.DB.prepare } };
  r = await worker.fetch(req("/api/auth/me",
    { headers: { Authorization: "Bearer " + stu.token } }), env2);
  assert.deepEqual((await r.json()).user.grantedTracks, ["english"]);
  assert.equal(env._db.prepare(
    "SELECT COUNT(*) n FROM access_grants WHERE user_id=?").get(stu.user.id).n, 1);
  // قاعدة قديمة: طالب معتمد بلا أي منح قبل أول تشغيل يُمنح الكل مرة واحدة
  const env3 = makeEnv();
  const nowS = Math.floor(Date.now() / 1000);
  env3._db.prepare(
    `INSERT INTO users(id,first_name,last_name,email,password_hash,password_salt,role,status,created_at)
     VALUES('legacy1','قديم','طالب','legacy@b.com','x','y','student','approved',?)`).run(nowS);
  r = await worker.fetch(req("/api/health"), env3);
  assert.equal(r.status, 200);
  assert.equal(env3._db.prepare(
    "SELECT COUNT(*) n FROM access_grants WHERE user_id='legacy1'").get().n, 3);
  // رقم طالب للقديم أيضًا
  assert.match(env3._db.prepare(
    "SELECT student_number n FROM users WHERE id='legacy1'").get().n, /^NOR\d{8}$/);
});

test("student number issued at signup, unique, exposed in me and admin list", async () => {
  const env = makeEnv();
  const admin = await makeAdmin(env);
  const a = await makeStudent(env, "num1@b.com");
  const b = await makeStudent(env, "num2@b.com");
  assert.match(a.user.studentNumber, /^NOR\d{8}$/);
  assert.notEqual(a.user.studentNumber, b.user.studentNumber);
  let r = await worker.fetch(req("/api/auth/me",
    { headers: { Authorization: "Bearer " + a.token } }), env);
  assert.equal((await r.json()).user.studentNumber, a.user.studentNumber);
  r = await worker.fetch(req("/api/admin/students",
    { headers: { Authorization: "Bearer " + admin } }), env);
  const rows = (await r.json()).students;
  assert.ok(rows.every((u) => /^NOR\d{8}$/.test(u.studentNumber)));
});

test("signup rate limit per email; invite accept pending until admin approves", async () => {
  const env = makeEnv();
  const admin = await makeAdmin(env);
  for (let i = 0; i < 10; i++) {
    const r = await worker.fetch(post("/api/auth/signup",
      { firstName: "طالب", lastName: "نور", email: "spam@b.com", password: "weak",
        terms: true, trackId: "english" }), env);
    assert.equal(r.status, 400);
  }
  let r = await worker.fetch(post("/api/auth/signup",
    { firstName: "طالب", lastName: "نور", email: "spam@b.com", password: "NoorLearn9",
      terms: true, trackId: "english" }), env);
  assert.equal(r.status, 429);
  // دعوة: القبول معلّق، الدخول مرفوض، اعتماد المدير يفتحه
  r = await worker.fetch(post("/api/admin/staff/invite",
    { role: "teacher", email: "newteach@b.com" }, admin), env);
  const inv = (await r.json()).token;
  r = await worker.fetch(post("/api/auth/invite/accept",
    { token: inv, name: "أستاذ جديد", username: "newteach@b.com", password: "TeachNoor9" }), env);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).pendingApproval, true);
  r = await worker.fetch(post("/api/auth/login", { email: "newteach@b.com", password: "TeachNoor9" }), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(req("/api/admin/staff", { headers: { Authorization: "Bearer " + admin } }), env);
  const pending = (await r.json()).staff.find((u) => u.email === "newteach@b.com");
  assert.equal(pending.status, "pending");
  r = await worker.fetch(post(`/api/admin/staff/${pending.id}/role`, { role: "teacher" }, admin), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(post("/api/auth/login", { email: "newteach@b.com", password: "TeachNoor9" }), env);
  assert.equal(r.status, 200);
});

test("registrar grants/resets; teacher scoped to assigned tracks, free is admin-only; audit log", async () => {
  const env = makeEnv();
  const admin = await makeAdmin(env);
  const stu = await makeStudent(env, "scoped@b.com");
  let r = await worker.fetch(post("/api/admin/staff",
    { firstName: "مسجل", lastName: "نور", email: "reg2@b.com", password: "RegNoor99", role: "registrar" }, admin), env);
  assert.equal(r.status, 201);
  r = await worker.fetch(post("/api/admin/staff",
    { firstName: "أستاذ", lastName: "نور", email: "teach2@b.com", password: "TeachNoor9", role: "teacher" }, admin), env);
  assert.equal(r.status, 201);
  const login = async (email, password) =>
    (await (await worker.fetch(post("/api/auth/login", { email, password }), env)).json()).token;
  const registrar = await login("reg2@b.com", "RegNoor99");
  const teacher = await login("teach2@b.com", "TeachNoor9");
  // المسجل يمنح ويعيد تعيين كلمة المرور (كما التوثيق والواجهة)
  r = await worker.fetch(post(`/api/admin/students/${stu.user.id}/access`,
    { trackId: "english", action: "grant" }, registrar), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(post(`/api/admin/students/${stu.user.id}/reset-password`,
    { password: "NewPass99" }, registrar), env);
  assert.equal(r.status, 200);
  // الأستاذ بلا مسارات معيّنة: لا دروس ولا رفع
  r = await worker.fetch(req("/api/admin/videos", { headers: { Authorization: "Bearer " + teacher } }), env);
  assert.deepEqual((await r.json()).videos, []);
  r = await worker.fetch(post("/api/admin/videos/youtube",
    { title: "درس", trackId: "english", youtube: "https://youtu.be/dQw4w9WgXcQ" }, teacher), env);
  assert.equal(r.status, 403);
  // تعيين english فقط
  r = await worker.fetch(req("/api/admin/staff", { headers: { Authorization: "Bearer " + admin } }), env);
  const tRow = (await r.json()).staff.find((u) => u.email === "teach2@b.com");
  r = await worker.fetch(post(`/api/admin/staff/${tRow.id}/tracks`, { trackIds: ["english"] }, admin), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(post("/api/admin/videos/youtube",
    { title: "درس إنجليزي", trackId: "english", youtube: "https://youtu.be/dQw4w9WgXcQ" }, teacher), env);
  assert.equal(r.status, 201);
  const vid = (await r.json()).videoId;
  r = await worker.fetch(post("/api/admin/videos/youtube",
    { title: "درس عربي", trackId: "arabic", youtube: "https://youtu.be/abcdefghijk" }, teacher), env);
  assert.equal(r.status, 403);
  // نقل لمسار آخر والمجانية والحذف خارج النطاق ممنوعة؛ حذف داخل النطاق مسموح
  r = await worker.fetch(req(`/api/admin/videos/${vid}`, { method: "PATCH",
    headers: { Authorization: "Bearer " + teacher },
    body: JSON.stringify({ title: "درس", trackId: "arabic" }) }), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(post(`/api/admin/videos/${vid}/free`, { free: true }, teacher), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(req(`/api/admin/videos/${vid}`, { method: "DELETE",
    headers: { Authorization: "Bearer " + teacher } }), env);
  assert.equal(r.status, 200);
  // سجل التدقيق للمدير فقط وفيه الإجراءات الحساسة
  r = await worker.fetch(req("/api/admin/audit", { headers: { Authorization: "Bearer " + teacher } }), env);
  assert.equal(r.status, 403);
  r = await worker.fetch(req("/api/admin/audit", { headers: { Authorization: "Bearer " + admin } }), env);
  const actions = (await r.json()).audit.map((a) => a.action);
  for (const a of ["access.grant", "student.password_reset", "staff.create",
                   "teacher.tracks_set", "video.youtube_add", "video.delete"])
    assert.ok(actions.includes(a), a);
});

test("replace video ignores client type/size, rejects HTML, serves canonical type with nosniff", async () => {
  const env = makeEnv();
  const admin = await makeAdmin(env);
  let r = await worker.fetch(post("/api/admin/videos/youtube",
    { title: "درس", trackId: "english", youtube: "https://youtu.be/dQw4w9WgXcQ", isFree: true }, admin), env);
  const vid = (await r.json()).videoId;
  const replace = async (bytes) => {
    let rr = await worker.fetch(post(`/api/admin/videos/${vid}/replace-init`,
      { sizeBytes: bytes.length, contentType: "video/mp4" }, admin), env);
    const init = await rr.json();
    rr = await worker.fetch(req(
      `/api/admin/videos/part?key=${encodeURIComponent(init.key)}&uploadId=${init.uploadId}&partNumber=1`,
      { method: "PUT", body: bytes, headers: { Authorization: "Bearer " + admin } }), env);
    const part = await rr.json();
    return worker.fetch(post(`/api/admin/videos/${vid}/replace-complete`,
      { key: init.key, uploadId: init.uploadId, parts: [part],
        contentType: "text/html", sizeBytes: 999999 }, admin), env);
  };
  r = await replace(Buffer.from("<html><script>alert(1)</script></html>"));
  assert.equal(r.status, 400);
  // الدرس بقي يوتيوب كما هو
  assert.equal(env._db.prepare("SELECT youtube_id y FROM videos WHERE id=?").get(vid).y, "dQw4w9WgXcQ");
  r = await replace(MP4);
  assert.equal(r.status, 200);
  const row = env._db.prepare("SELECT content_type c,size_bytes n FROM videos WHERE id=?").get(vid);
  assert.equal(row.c, "video/mp4");
  assert.equal(row.n, MP4.length);
  r = await worker.fetch(req(`/api/videos/${vid}/free-stream`), env);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Content-Type"), "video/mp4");
  assert.equal(r.headers.get("X-Content-Type-Options"), "nosniff");
  // غلاف متنكر: ترويسة PNG وبصمة JPEG تُحفظ وتُخدم JPEG
  r = await worker.fetch(req(`/api/admin/videos/${vid}/cover`, { method: "PUT",
    headers: { Authorization: "Bearer " + admin, "Content-Type": "image/png" },
    body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) }), env);
  assert.equal(r.status, 200);
  r = await worker.fetch(req(`/api/videos/${vid}/cover`), env);
  assert.equal(r.headers.get("Content-Type"), "image/jpeg");
  assert.equal(r.headers.get("X-Content-Type-Options"), "nosniff");
});
