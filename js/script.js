/* =========================================================
   Noor Pro Academy - JavaScript موحد
   كل جزء يعمل فقط إذا وُجدت عناصره في الصفحة.
   ========================================================= */

/* ===== مساعدات مشتركة ===== */
const $ = (id) => document.getElementById(id);

function showStatus(type, message) {
  const box = $("formStatus");
  if (!box) return;
  box.className = "form-status show " + type;
  box.textContent = message;
}

function setupPasswordToggle() {
  const toggle = $("togglePassword");
  const input = $("password");
  if (!toggle || !input) return;
  toggle.addEventListener("click", () => {
    const hidden = input.type === "password";
    input.type = hidden ? "text" : "password";
    toggle.textContent = hidden ? "🙈" : "👁️";
    toggle.setAttribute("aria-label", hidden ? "إخفاء كلمة المرور" : "إظهار كلمة المرور");
  });
}

function setupGoogleButton() {
  const btn = $("googleBtn");
  if (!btn) return;
  btn.addEventListener("click", () => {
    showStatus("info", "الدخول عبر Google غير متاح بعد.");
  });
}

/* ===== حساب تجريبي محلي =====
   تحذير: حفظ كلمة المرور في localStorage تجريبي فقط وغير آمن للإنتاج.
   للإنتاج يلزم خادم ومصادقة حقيقية (مثل Firebase Auth أو Supabase Auth). */
const DEMO_ACCOUNT_KEY = "noorDemoAccount";
const DEMO_SESSION_KEY = "noorDemoSession";

/* حساب تجريبي ثابت مكشوف في الكود للمعاينة فقط.
   تحذير: بياناته ظاهرة لأي شخص يفتح الملف، ولازم يتشال قبل الإنتاج. */
const FIXED_DEMO_ACCOUNT = {
  name: "Al-Warith Tech",
  email: "info@alwarithtech.com",
  password: "alwarithtech"
};

function loadDemoAccount() {
  try { return JSON.parse(localStorage.getItem(DEMO_ACCOUNT_KEY)); } catch (e) { return null; }
}

/* ===== تسجيل الدخول ===== */
(() => {
  const form = $("loginForm");
  if (!form) return;
  setupPasswordToggle();
  setupGoogleButton();

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const email = $("email");
    const password = $("password");

    if (!email.checkValidity()) {
      showStatus("error", "يرجى إدخال بريد إلكتروني صحيح.");
      email.focus();
      return;
    }
    if (!password.value) {
      showStatus("error", "يرجى إدخال كلمة المرور.");
      password.focus();
      return;
    }

    const enteredEmail = email.value.trim().toLowerCase();
    // الحساب التجريبي الثابت يعمل من أي جهاز؛ يُحفظ محلياً لتعمل اللوحة.
    if (enteredEmail === FIXED_DEMO_ACCOUNT.email && password.value === FIXED_DEMO_ACCOUNT.password) {
      try {
        localStorage.setItem(DEMO_ACCOUNT_KEY, JSON.stringify(FIXED_DEMO_ACCOUNT));
        localStorage.setItem(DEMO_SESSION_KEY, FIXED_DEMO_ACCOUNT.email);
      } catch (e) { /* تجريبي */ }
      showStatus("success", "تم تسجيل الدخول، جاري تحويلك إلى لوحة التحكم...");
      window.setTimeout(() => { window.location.href = "dashboard.html"; }, 500);
      return;
    }

    const account = loadDemoAccount();
    if (!account) {
      showStatus("error", "لا يوجد حساب محفوظ على هذا الجهاز بعد. أنشئ حساباً أولاً من صفحة إنشاء حساب.");
      return;
    }
    if (account.email !== email.value.trim().toLowerCase() || account.password !== password.value) {
      showStatus("error", "البريد الإلكتروني أو كلمة المرور غير صحيحة.");
      return;
    }

    try { localStorage.setItem(DEMO_SESSION_KEY, account.email); } catch (e) { /* تجريبي */ }
    showStatus("success", "تم تسجيل الدخول، جاري تحويلك إلى لوحة التحكم...");
    window.setTimeout(() => { window.location.href = "dashboard.html"; }, 500);
  });
})();

/* ===== إنشاء حساب ===== */
(() => {
  const form = $("signupForm");
  if (!form) return;
  setupPasswordToggle();
  setupGoogleButton();

  const password = $("password");
  const confirmPassword = $("confirmPassword");
  const fill = $("strengthFill");
  const text = $("strengthText");
  const matchMsg = $("matchMsg");

  // قوة كلمة المرور: الطول أساسي، ثم تنوّع الأحرف.
  const scorePassword = (v) => {
    if (!v) return 0;
    if (v.length < 8) return 1; // ضعيفة دائماً تحت 8 أحرف
    const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(v)).length;
    if (kinds <= 1) return 1;
    if (kinds === 2) return v.length >= 12 ? 3 : 2;
    return v.length >= 10 ? 3 : 2;
  };

  const LEVELS = [
    { w: "0%", c: "transparent", t: "قوة كلمة المرور", tc: "var(--muted)" },
    { w: "33%", c: "var(--red)", t: "ضعيفة", tc: "var(--red)" },
    { w: "66%", c: "var(--orange)", t: "متوسطة", tc: "var(--orange)" },
    { w: "100%", c: "var(--green)", t: "قوية", tc: "var(--green)" }
  ];

  const updateStrength = () => {
    const l = LEVELS[scorePassword(password.value)];
    fill.style.width = l.w;
    fill.style.background = l.c;
    text.textContent = l.t;
    text.style.color = l.tc;
  };

  const updateMatch = () => {
    if (!confirmPassword.value) {
      matchMsg.textContent = "";
    } else if (password.value === confirmPassword.value) {
      matchMsg.textContent = "✓ كلمات المرور متطابقة";
      matchMsg.style.color = "var(--green)";
    } else {
      matchMsg.textContent = "✗ كلمات المرور غير متطابقة";
      matchMsg.style.color = "var(--red)";
    }
  };

  password.addEventListener("input", () => { updateStrength(); updateMatch(); });
  confirmPassword.addEventListener("input", updateMatch);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const fail = (msg, el) => { showStatus("error", msg); el.focus(); };

    if (!$("firstName").value.trim()) return fail("يرجى إدخال الاسم الأول.", $("firstName"));
    if (!$("lastName").value.trim()) return fail("يرجى إدخال الاسم الأخير.", $("lastName"));
    if (!$("email").checkValidity()) return fail("يرجى إدخال بريد إلكتروني صحيح.", $("email"));
    if (password.value.length < 8) return fail("يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.", password);
    if (password.value !== confirmPassword.value) return fail("كلمات المرور غير متطابقة.", confirmPassword);
    if (!$("terms").checked) return fail("يرجى الموافقة على الشروط والأحكام للمتابعة.", $("terms"));

    // تجريبي فقط: الحفظ في localStorage على هذا الجهاز، وغير آمن للإنتاج.
    const account = {
      name: ($("firstName").value.trim() + " " + $("lastName").value.trim()).trim(),
      email: $("email").value.trim().toLowerCase(),
      password: password.value
    };
    try {
      localStorage.setItem(DEMO_ACCOUNT_KEY, JSON.stringify(account));
      localStorage.setItem(DEMO_SESSION_KEY, account.email);
    } catch (e) {
      showStatus("error", "تعذر حفظ الحساب على هذا الجهاز.");
      return;
    }
    showStatus("success", "تم إنشاء الحساب التجريبي، جاري تحويلك إلى لوحة التحكم...");
    window.setTimeout(() => { window.location.href = "dashboard.html"; }, 500);
  });
})();

/* ===== الصفحة الرئيسية: القائمة والوضع الليلي ===== */
(() => {
  if (!document.body.classList.contains("page-home")) return;

  // القائمة على الجوال (تُدار بصنف CSS فقط)
  const menuButton = document.querySelector(".menu-btn");
  const navLinks = $("nav-links");
  if (menuButton && navLinks) {
    const setOpen = (open) => {
      navLinks.classList.toggle("open", open);
      menuButton.textContent = open ? "✕" : "☰";
      menuButton.setAttribute("aria-expanded", String(open));
      menuButton.setAttribute("aria-label", open ? "إغلاق القائمة" : "فتح القائمة");
    };
    menuButton.addEventListener("click", (e) => {
      e.stopPropagation();
      setOpen(!navLinks.classList.contains("open"));
    });
    document.addEventListener("click", (e) => {
      if (!navLinks.contains(e.target)) setOpen(false);
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") setOpen(false); });
    navLinks.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => setOpen(false)));
  }

  // الوضع الليلي (يُطبَّق على <html> وتُهيّئه سطور في <head> لتجنب الوميض)
  const root = document.documentElement;
  const toggle = $("theme-toggle");
  const render = () => {
    const dark = root.classList.contains("dark");
    if (!toggle) return;
    toggle.textContent = dark ? "☀️" : "🌙";
    toggle.setAttribute("aria-label", dark ? "تفعيل الوضع النهاري" : "تفعيل الوضع الليلي");
    toggle.setAttribute("aria-pressed", String(dark));
  };
  render();
  if (toggle) {
    toggle.addEventListener("click", () => {
      const dark = root.classList.toggle("dark");
      try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch (e) { /* التخزين محظور: يبقى التبديل يعمل */ }
      render();
    });
  }
})();

/* ===== فيديوهات البطاقات: تعمل فقط أثناء ظهورها على الشاشة ===== */
(function () {
  const videos = document.querySelectorAll(".card-video");
  if (!videos.length) return;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce || !("IntersectionObserver" in window)) return; // يبقى الفيديو صورة ثابتة (poster)
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      const v = en.target;
      if (en.isIntersecting) { const p = v.play(); if (p && p.catch) p.catch(() => {}); }
      else v.pause();
    });
  }, { threshold: 0.35 });
  videos.forEach((v) => io.observe(v));
})();

/* ===== لوحة التحكم التجريبية ===== */
(() => {
  if (!document.body.classList.contains("page-dashboard")) return;
  const account = loadDemoAccount();
  let session = null;
  try { session = localStorage.getItem(DEMO_SESSION_KEY); } catch (e) { /* تجريبي */ }
  if (!account || session !== account.email) {
    window.location.href = "login.html";
    return;
  }
  const nameEl = $("userName");
  if (nameEl) nameEl.textContent = account.name || account.email;
  const logout = $("logoutBtn");
  if (logout) {
    logout.addEventListener("click", () => {
      try { localStorage.removeItem(DEMO_SESSION_KEY); } catch (e) { /* تجريبي */ }
      window.location.href = "login.html";
    });
  }
})();
