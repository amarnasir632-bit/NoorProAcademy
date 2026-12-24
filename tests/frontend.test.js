// اختبارات واجهة ثابتة بلا متصفح: ترتيب تحميل config قبل أي كود inline
// يقرأ NOOR_API_BASE، وجود CSP في كل صفحة، وسلامة صياغة ملفات JS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (name) => readFileSync(new URL(name, root), "utf8");
const pages = readdirSync(root).filter((f) => f.endsWith(".html"));

test("every page carries a CSP meta and referrer policy", () => {
  assert.ok(pages.length >= 10);
  for (const page of pages) {
    const html = read(page);
    assert.match(html, /http-equiv="Content-Security-Policy"/, page);
    assert.match(html, /object-src 'none'/, page);
    assert.match(html, /<meta name="referrer"/, page);
  }
});

test("admin/invite load config.js (no defer) before inline API_BASE", () => {
  for (const page of ["admin.html", "invite.html"]) {
    const html = read(page);
    const cfg = html.indexOf('<script src="js/config.js"></script>');
    const inline = html.indexOf("window.NOOR_API_BASE");
    assert.ok(cfg >= 0 && inline > cfg, page + ": config must load first, without defer");
    assert.doesNotMatch(html, /<script defer src="js\/config\.js">/, page);
  }
});

test("invite strips token from URL and mentions pending approval", () => {
  const html = read("invite.html");
  assert.match(html, /history\.replaceState/);
  assert.match(html, /اعتماد المدير العام/);
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
});

test("dashboard has student number element; admin has approve/tracks/audit UI", () => {
  assert.match(read("dashboard.html"), /id="studentNumber"/);
  const admin = read("admin.html");
  assert.match(admin, /approve-staff-btn/);
  assert.match(admin, /tt-save-btn/);
  assert.match(admin, /\/api\/admin\/audit/);
});

test("all JS files and inline scripts parse", () => {
  for (const f of readdirSync(new URL("js/", root)).filter((x) => x.endsWith(".js")))
    new vm.Script(read("js/" + f), { filename: f });
  for (const page of pages) {
    const html = read(page);
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g))
      new vm.Script(m[1], { filename: page + " inline" });
  }
});
