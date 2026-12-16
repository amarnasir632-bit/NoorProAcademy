import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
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
    async delete(key) { store.delete(key); },
  };
  return { DB, VIDEOS, ADMIN_EMAILS: "info@alwarithtech.com", _store: store };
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

test("full flow: signup, login, enroll, admin R2 upload, stream", async () => {
  const env = makeEnv();
  // student signup + duplicate + wrong login
  let r = await worker.fetch(post("/api/auth/signup",
    { firstName: "أحمد", lastName: "محمد", email: "a@b.com", password: "password1", terms: true }), env);
  assert.equal(r.status, 201);
  const student = (await r.json()).token;
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "أحمد", lastName: "محمد", email: "a@b.com", password: "password1", terms: true }), env);
  assert.equal(r.status, 409);
  r = await worker.fetch(post("/api/auth/login", { email: "a@b.com", password: "wrong-pass" }), env);
  assert.equal(r.status, 401);

  // student cannot upload
  r = await worker.fetch(post("/api/admin/videos/init",
    { title: "درس", trackId: "english", sizeBytes: 10, contentType: "video/mp4" }, student), env);
  assert.equal(r.status, 403);

  // admin signup (ADMIN_EMAILS) and chunked upload of 20 bytes in 2 parts
  r = await worker.fetch(post("/api/auth/signup",
    { firstName: "إدارة", lastName: "نور", email: "info@alwarithtech.com", password: "adminpass1", terms: true }), env);
  const admin = (await r.json()).token;
  const data = Buffer.from("0123456789ABCDEFGHIJ");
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
  assert.equal(await r.text(), "56789");
  // logout kills session
  await worker.fetch(post("/api/auth/logout", {}, student), env);
  r = await worker.fetch(req("/api/auth/me", { headers: { Authorization: "Bearer " + student } }), env);
  assert.equal(r.status, 401);
});
