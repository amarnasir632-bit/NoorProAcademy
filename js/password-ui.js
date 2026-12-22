/* =========================================================
   Noor Pro Academy - Premium Password UI
   حقل كلمة مرور بتسمية عائمة + عين إظهار + شريط قوة حي
   + 5 متطلبات بعلامات صح فورية.
   المتطلبات الخمسة هي سياسة الخادم الحالية حرفيًا
   (backend/src/index.js: validPassword) بلا أي تشديد:
   8-128 حرفًا، نوعان على الأقل أو 14+، غير شائعة،
   وليست حرفًا واحدًا مكررًا. تحققها كلها = قبول الخادم.
   الاستعمال: <input type="password" data-premium-password>
   داخل .password-wrapper.pw-float وبعده <label>،
   أو data-premium-password="simple" لتسمية عائمة وعين فقط
   (حقل التأكيد). الشريط والقائمة يُبنيان هنا مرة واحدة.
   ========================================================= */
(function () {
  "use strict";

  // نفس قائمة الخادم COMMON_PASSWORDS حرفيًا
  var COMMON = ["12345678", "123456789", "1234567890", "87654321",
    "password", "password1", "password123", "qwerty123", "qwertyuiop",
    "11111111", "00000000", "abcd1234", "letmein123", "admin123",
    "iloveyou", "football", "sunshine", "princess", "welcome1",
    "shadow123", "superman", "trustno1", "noor1234", "academy1"];

  function kinds(v) {
    return [/\p{L}/u, /\d/, /[^\p{L}\d\s]/u]
      .filter(function (r) { return r.test(v); }).length;
  }

  // المتطلبات الخمسة: كل عنصر {label, met} وتحقّقها كلها = validPassword
  function checks(v) {
    v = String(v || "");
    return [
      { id: "len", label: "8 أحرف على الأقل", met: v.length >= 8 },
      { id: "max", label: "لا تتجاوز 128 حرفًا",
        met: v.length > 0 && v.length <= 128 },
      { id: "kinds", label: "نوعان: حروف وأرقام أو رموز — أو 14 حرفًا فأكثر",
        met: kinds(v) >= 2 || v.length >= 14 },
      { id: "common", label: "ليست كلمة شائعة سهلة التخمين",
        met: v.length > 0 && COMMON.indexOf(v.toLowerCase()) === -1 },
      { id: "repeat", label: "ليست حرفًا واحدًا مكررًا",
        met: v.length > 0 && !/^(.)\1+$/.test(v) }
    ];
  }
  function ok(v) {
    return checks(v).every(function (c) { return c.met; });
  }
  // 0 فارغة، 1 ضعيفة (أحمر)، 2 متوسطة (برتقالي)، 3 قوية (أخضر)
  function score(v) {
    v = String(v || "");
    if (!v) return 0;
    if (!ok(v)) return 1;
    return (v.length >= 12 && kinds(v) >= 2) || kinds(v) >= 3 ? 3 : 2;
  }

  var LEVELS = [
    { w: "0%", cls: "", t: "قوة كلمة المرور" },
    { w: "33%", cls: "is-weak", t: "ضعيفة" },
    { w: "66%", cls: "is-medium", t: "متوسطة" },
    { w: "100%", cls: "is-strong", t: "قوية" }
  ];

  var EYE = '<svg class="icon-eye" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>' +
    '<svg class="icon-eye-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/><path d="m3 3 18 18"/></svg>';
  var CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  function enhance(input) {
    if (input.dataset.pwReady) return;
    input.dataset.pwReady = "1";
    var wrap = input.closest(".password-wrapper") || input.parentElement;
    if (!input.placeholder) input.placeholder = " ";

    // عين الإظهار: تُبنى إن لم تكن موجودة في الصفحة
    var toggle = wrap.querySelector(".toggle-password");
    if (!toggle) {
      toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "toggle-password";
      toggle.innerHTML = EYE;
      wrap.appendChild(toggle);
    }
    toggle.setAttribute("aria-label", "إظهار كلمة المرور");
    toggle.setAttribute("aria-pressed", "false");
    toggle.addEventListener("click", function () {
      var show = input.type === "password";
      input.type = show ? "text" : "password";
      toggle.classList.toggle("is-visible", show);
      toggle.setAttribute("aria-pressed", String(show));
      toggle.setAttribute("aria-label",
        show ? "إخفاء كلمة المرور" : "إظهار كلمة المرور");
      input.focus();
    });

    if (input.dataset.premiumPassword === "simple") return;

    // شريط القوة + قائمة المتطلبات تحت الحقل مباشرة
    var uid = input.id || "pw";
    var box = document.createElement("div");
    box.className = "pw-premium";
    box.innerHTML =
      '<div class="pw-meter">' +
        '<div class="pw-meter-track" role="progressbar" aria-label="قوة كلمة المرور" ' +
          'aria-valuemin="0" aria-valuemax="3" aria-valuenow="0" id="' + uid + 'Meter">' +
          '<div class="pw-meter-fill"></div></div>' +
        '<span class="pw-meter-text" aria-live="polite">قوة كلمة المرور</span>' +
      "</div>" +
      '<ul class="pw-reqs" id="' + uid + 'Reqs">' +
        checks("").map(function (c) {
          return '<li data-req="' + c.id + '"><span class="pw-check">' +
            CHECK + "</span>" + c.label + "</li>";
        }).join("") +
      "</ul>";
    wrap.insertAdjacentElement("afterend", box);
    input.setAttribute("aria-describedby", uid + "Reqs");

    var track = box.querySelector(".pw-meter-track");
    var fill = box.querySelector(".pw-meter-fill");
    var text = box.querySelector(".pw-meter-text");
    var items = {};
    box.querySelectorAll("[data-req]").forEach(function (li) {
      items[li.dataset.req] = li;
    });

    function update() {
      var level = LEVELS[score(input.value)];
      fill.style.width = level.w;
      box.className = "pw-premium" + (level.cls ? " " + level.cls : "");
      text.textContent = level.t;
      track.setAttribute("aria-valuenow", String(score(input.value)));
      checks(input.value).forEach(function (c) {
        items[c.id].classList.toggle("met", c.met);
      });
    }
    input.addEventListener("input", update);
    input.addEventListener("change", update); // تعبئة تلقائية من المتصفح
    // تصفير النموذج (إضافة حساب إدارة) يعيد الشريط والقائمة لحالتهما
    if (input.form) input.form.addEventListener("reset", function () {
      setTimeout(update, 0);
    });
    update();
  }

  function init() {
    document.querySelectorAll("[data-premium-password]")
      .forEach(enhance);
  }

  var api = { checks: checks, ok: ok, score: score, enhance: enhance };
  if (typeof window !== "undefined") {
    window.NoorPassword = api;
    if (document.readyState === "loading")
      document.addEventListener("DOMContentLoaded", init);
    else init();
  }
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
