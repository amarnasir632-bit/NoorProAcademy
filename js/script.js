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

/* دخول الإدارة عبر Google/Firebase: يعمل فقط بعد وضع إعدادات Firebase في
   js/config.js وضبط FIREBASE_PROJECT_ID في الخادم. الخادم يقبل بريد
   الإدارة الموثّق فقط؛ الطلاب يسجّلون ذاتيًا والدروس تُفتح بمنح الإدارة أهلية الوصول. */
function setupGoogleButton() {
  const btn = $("googleBtn");
  if (!btn) return;
  const cfg = window.NOOR_FIREBASE_CONFIG;
  // غير مفعّل: لا زر ولا رسالة تقنية للعموم إطلاقًا
  if (!cfg || !cfg.apiKey || !cfg.projectId) { btn.hidden = true; return; }
  btn.hidden = false;
  document.querySelectorAll(".google-divider").forEach((d) => { d.hidden = false; });
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const [{ initializeApp }, { getAuth, GoogleAuthProvider, signInWithPopup }] = await Promise.all([
        import("https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js"),
        import("https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js"),
      ]);
      const auth = getAuth(initializeApp(cfg));
      const cred = await signInWithPopup(auth, new GoogleAuthProvider());
      const idToken = await cred.user.getIdToken();
      const data = await api("/api/auth/google-admin", {
        method: "POST", body: JSON.stringify({ idToken, deviceId: deviceId() }),
      });
      saveSession(data.token);
      showStatus("success", "تم دخول الإدارة عبر Google، جاري تحويلك...");
      window.setTimeout(() => { window.location.href = "dashboard.html"; }, 400);
    } catch (err) {
      showStatus("error", err && err.message ? err.message : "تعذر الدخول عبر Google.");
      btn.disabled = false;
    }
  });
}

/* ===== حسابات حقيقية عبر الخادم (Cloudflare Worker + D1) =====
   يُحفظ رمز الجلسة فقط في localStorage، لا كلمة المرور أبداً. */
const API_BASE = (window.NOOR_API_BASE || "").replace(/\/$/, "");
const SESSION_KEY = "noorSessionToken";

async function api(path, opts = {}) {
  if (!API_BASE) throw new Error("الخادم غير مربوط بعد. تواصل مع إدارة الأكاديمية.");
  let res;
  try {
    res = await fetch(API_BASE + path, {
      ...opts,
      headers: {
        "Content-Type": "application/json",
        ...(localStorage.getItem(SESSION_KEY)
          ? { Authorization: "Bearer " + localStorage.getItem(SESSION_KEY) } : {}),
        ...(opts.headers || {}),
      },
    });
  } catch (e) {
    throw new Error("تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "حدث خطأ. حاول مرة أخرى.");
  return data;
}
const saveSession = (token) => { try { localStorage.setItem(SESSION_KEY, token); } catch (e) {} };
/* معرّف جهاز ثابت لهذا المتصفح: حد الجلسات يحسب الأجهزة لا مرات الدخول،
   فإعادة الدخول من نفس الجهاز لا تقفل الطالب. */
const deviceId = () => {
  try {
    let id = localStorage.getItem("noorDeviceId");
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
      localStorage.setItem("noorDeviceId", id);
    }
    return id;
  } catch (e) { return ""; }
};
const clearSession = () => { try { localStorage.removeItem(SESSION_KEY); } catch (e) {} };
const hasSession = () => { try { return !!localStorage.getItem(SESSION_KEY); } catch (e) { return false; } };

/* طالب مسجّل: لوحته ظاهرة في الصفحات العامة، ولا يُعاد لنماذج الدخول/التسجيل */
(() => {
  if (!hasSession()) return;
  if ($("loginForm") || $("signupForm")) { window.location.replace("dashboard.html"); return; }
  document.querySelectorAll(".login-nav-btn, .footer-links a[href='login.html']").forEach((a) => {
    a.href = "dashboard.html"; a.textContent = "لوحتي";
  });
  const live = $("liveJoinBtn");
  if (live) { live.href = "dashboard.html"; live.textContent = "اذهب إلى لوحتك"; }
})();

/* ===== تسجيل الدخول ===== */
(() => {
  const form = $("loginForm");
  if (!form) return;
  setupPasswordToggle();
  setupGoogleButton();
  // نسيت كلمة المرور: رابط واتساب مباشر للإدارة (لا خدمة بريد بعد)

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = $("email"), password = $("password");
    if (!email.checkValidity()) { showStatus("error", "يرجى إدخال بريد إلكتروني صحيح."); email.focus(); return; }
    if (!password.value) { showStatus("error", "يرجى إدخال كلمة المرور."); password.focus(); return; }
    const btn = form.querySelector(".auth-btn");
    btn.disabled = true;
    try {
      const data = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: email.value.trim(), password: password.value, deviceId: deviceId() }),
      });
      saveSession(data.token);
      showStatus("success", "تم تسجيل الدخول، جاري تحويلك إلى لوحة التحكم...");
      window.setTimeout(() => { window.location.href = "dashboard.html"; }, 400);
    } catch (err) {
      showStatus("error", err.message);
      if (window.__pwError) window.__pwError();
      btn.disabled = false;
    }
  });
})();

/* ===== إنشاء حساب ===== */
(() => {
  const form = $("signupForm");
  if (!form) return;
  setupPasswordToggle();
  setupGoogleButton();
  // اختيار المسار مسبقًا من زر «سجّل في المسار» (?track=english)
  const wanted = new URLSearchParams(location.search).get("track");
  if (wanted && ["english", "arabic", "computer"].includes(wanted)) $("trackId").value = wanted;
  // رمز الإدارة مخفي خلف رابط، لا يظهر للطالب العادي
  const adminToggle = $("adminSignupToggle");
  if (adminToggle) adminToggle.addEventListener("click", () => {
    const g = $("adminCodeGroup");
    g.hidden = !g.hidden;
    if (!g.hidden) $("adminCode").focus();
  });

  const password = $("password");
  const confirmPassword = $("confirmPassword");
  const fill = $("strengthFill");
  const text = $("strengthText");
  const matchMsg = $("matchMsg");

  const scorePassword = (v) => {
    if (!v) return 0;
    if (v.length < 8) return 1;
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
    fill.style.width = l.w; fill.style.background = l.c;
    text.textContent = l.t; text.style.color = l.tc;
  };
  const updateMatch = () => {
    if (!confirmPassword.value) matchMsg.textContent = "";
    else if (password.value === confirmPassword.value) {
      matchMsg.textContent = "✓ كلمات المرور متطابقة"; matchMsg.style.color = "var(--green)";
    } else {
      matchMsg.textContent = "✗ كلمات المرور غير متطابقة"; matchMsg.style.color = "var(--red)";
    }
  };
  password.addEventListener("input", () => { updateStrength(); updateMatch(); });
  confirmPassword.addEventListener("input", updateMatch);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const fail = (msg, el) => { showStatus("error", msg); el.focus(); };
    if (!$("firstName").value.trim()) return fail("يرجى إدخال الاسم الأول.", $("firstName"));
    if (!$("lastName").value.trim()) return fail("يرجى إدخال الاسم الأخير.", $("lastName"));
    if (!$("email").checkValidity()) return fail("يرجى إدخال بريد إلكتروني صحيح.", $("email"));
    if (password.value.length < 8) return fail("يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.", password);
    if (password.value !== confirmPassword.value) return fail("كلمات المرور غير متطابقة.", confirmPassword);
    if (!$("trackId").value) return fail("اختر مسارك التعليمي لإنشاء الحساب.", $("trackId"));
    if (!$("terms").checked) return fail("يرجى الموافقة على الشروط والأحكام للمتابعة.", $("terms"));

    const btn = form.querySelector(".auth-btn");
    btn.disabled = true;
    try {
      const data = await api("/api/auth/signup", {
        method: "POST",
        body: JSON.stringify({
          firstName: $("firstName").value.trim(),
          lastName: $("lastName").value.trim(),
          email: $("email").value.trim(),
          password: password.value,
          trackId: $("trackId").value,
          adminCode: ($("adminCode") ? $("adminCode").value.trim() : "") || undefined,
          deviceId: deviceId(),
          terms: true,
        }),
      });
      saveSession(data.token);
      showStatus("success", data.message ||
        "تم إنشاء الحساب، جاري تحويلك إلى لوحة التحكم...");
      window.setTimeout(() => { window.location.href = "dashboard.html"; }, 400);
    } catch (err) {
      showStatus("error", err.message);
      if (window.__pwError) window.__pwError();
      btn.disabled = false;
    }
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

/* ===== فيديوهات البطاقات التعريفية: تشغيل بيد الزائر بأدوات التحكم ===== */
(function () {
  const videos = document.querySelectorAll(".card-video");
  videos.forEach((v) => v.addEventListener("play", () =>
    videos.forEach((o) => { if (o !== v) o.pause(); })));
})();

/* ===== لوحة التحكم: مسارات ودروس من الخادم ===== */
(() => {
  if (!document.body.classList.contains("page-dashboard")) return;
  const logout = $("logoutBtn");
  if (logout) logout.addEventListener("click", async () => {
    try { await api("/api/auth/logout", { method: "POST", body: "{}" }); } catch (e) {}
    clearSession();
    window.location.href = "login.html";
  });

  const esc = (t) => String(t).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  (async () => {
    let data;
    try {
      data = await api("/api/me/dashboard");
    } catch (e) {
      // حساب معلّق/مرفوض: أظهر الحالة بدل طرده لصفحة الدخول بصمت
      try {
        const me = await api("/api/auth/me");
        if (me.user && me.user.status && me.user.status !== "approved") {
          const nameEl0 = $("userName");
          if (nameEl0) nameEl0.textContent = me.user.name || me.user.email;
          const box = $("pendingBox");
          if (box) {
            box.hidden = false;
            box.querySelector("p").textContent = me.user.status === "rejected"
              ? "لم تتم الموافقة على حسابك. تواصل مع إدارة الأكاديمية."
              : "الدروس بانتظار منح الوصول من الإدارة.";
          }
          const cards0 = $("trackCards");
          if (cards0) cards0.innerHTML = "";
          return;
        }
      } catch (e2) {}
      clearSession();
      window.location.href = "login.html";
      return;
    }
    const nameEl = $("userName");
    if (nameEl) nameEl.textContent = data.user.name || data.user.email;
    const adminLink = $("adminLink");
    if (adminLink && data.user.role === "admin") adminLink.style.display = "";

    const cards = $("trackCards");
    const view = $("trackView");
    if (!cards || !view) return;

    /* حماية محتوى خفيفة: علامة مائية متحركة باسم الطالب، تجديد رابط البث
       القصير أثناء المشاهدة، وإخفاء التنزيل/صورة داخل صورة. طبقة ردع
       عملية، والتشفير الكامل مرحلة لاحقة. */
    let renewTimer = null, watermarkTimer = null, streamState = null;
    const WM_SPOTS = [
      { top: "10px", insetInlineStart: "12px" }, { top: "10px", insetInlineEnd: "12px" },
      { bottom: "54px", insetInlineStart: "12px" }, { bottom: "54px", insetInlineEnd: "12px" },
      { top: "45%", insetInlineStart: "12px" }, { top: "45%", insetInlineEnd: "12px" },
    ];
    const moveWatermark = () => {
      const wm = $("watermark");
      if (!wm || wm.hidden) return;
      const spot = WM_SPOTS[Math.floor(Math.random() * WM_SPOTS.length)];
      wm.style.top = spot.top || "auto"; wm.style.bottom = spot.bottom || "auto";
      wm.style.insetInlineStart = spot.insetInlineStart || "auto";
      wm.style.insetInlineEnd = spot.insetInlineEnd || "auto";
    };
    const startProtection = (videoId, streamUrl, watermarkText) => {
      stopProtection();
      const t = new URL(streamUrl, location.href).searchParams.get("t") || "";
      streamState = { videoId, t };
      const wm = $("watermark");
      if (wm) { wm.textContent = watermarkText || ""; wm.hidden = !watermarkText; moveWatermark(); }
      watermarkTimer = setInterval(moveWatermark, 8000);
      // الرابط عمره 10 دقائق؛ التجديد كل 4 دقائق يبقي الدرس متصلًا
      renewTimer = setInterval(() => {
        if (streamState) api(`/api/videos/${streamState.videoId}/stream-token/renew`,
          { method: "POST", body: JSON.stringify({ t: streamState.t }) }).catch(() => {});
      }, 4 * 60 * 1000);
    };
    const stopProtection = () => {
      if (renewTimer) clearInterval(renewTimer);
      if (watermarkTimer) clearInterval(watermarkTimer);
      renewTimer = watermarkTimer = null; streamState = null;
      const wm = $("watermark");
      if (wm) wm.hidden = true;
    };
    const protectPlayer = (player) => {
      player.setAttribute("controlsList", "nodownload noremoteplayback");
      player.disablePictureInPicture = true;
      if (!player.dataset.protected) {
        player.dataset.protected = "1";
        player.addEventListener("contextmenu", (e) => e.preventDefault());
        // انقطع البث (انتهى الرابط أو تغيّرت الشبكة): رابط جديد واستئناف
        // من نفس الموضع مرة واحدة، بدل ترك الطالب أمام مشغل ميت.
        player.addEventListener("error", async () => {
          if (!streamState || player.dataset.recovering) return;
          player.dataset.recovering = "1";
          const at = player.currentTime || 0, wasPlaying = !player.paused;
          try {
            const fresh = await api(`/api/videos/${streamState.videoId}/stream-token`,
              { method: "POST", body: "{}" });
            player.src = API_BASE + fresh.url;
            startProtection(streamState.videoId, fresh.url, fresh.watermark);
            player.addEventListener("loadedmetadata", () => {
              player.currentTime = at;
              if (wasPlaying) player.play().catch(() => {});
              delete player.dataset.recovering;
            }, { once: true });
          } catch (e) { delete player.dataset.recovering; }
        });
      }
    };

    const stopPlayer = () => {
      stopProtection();
      const player = $("lessonPlayer");
      if (player) { player.pause(); player.removeAttribute("src"); player.load(); }
      $("playerBox").hidden = true;
      $("nowPlaying").textContent = "";
      if (player) { player.removeAttribute("title"); player.removeAttribute("aria-label"); }
    };

    /* قائمة المسارات: بطاقة لكل مسار، بدون دروس أو فيديو تحتها */
    const showTracks = () => {
      stopPlayer();
      view.hidden = true;
      cards.hidden = false;
      const granted = data.grantedTracks || [];
      const pendingBox = $("pendingBox");
      if (pendingBox && data.user.role !== "admin" && !granted.length) {
        pendingBox.hidden = false;
        pendingBox.querySelector("h3").textContent = "الدروس بانتظار منح الوصول من الإدارة";
        pendingBox.querySelector("p").textContent =
          "حسابك يعمل ويمكنك تصفح المسارات، وستفتح الدروس فور منحك أهلية الوصول من إدارة الأكاديمية.";
      } else if (pendingBox) pendingBox.hidden = true;
      cards.innerHTML = data.tracks.map((t) => {
        const enrolled = data.enrolled.includes(t.id);
        const hasAccess = granted.includes(t.id) || data.user.role === "admin";
        const count = data.videos.filter((v) => v.track_id === t.id).length;
        return `<div class="card"><div class="card-badge">${esc(t.badge)}</div>
          <h3>${esc(t.title)}${t.chosen ? " — مسارك المختار" : ""}</h3>
          <p>${!hasAccess
            ? "الدروس بانتظار منح الوصول من الإدارة."
            : enrolled
              ? (count ? `${count} ${count === 1 ? "درس متاح" : "دروس متاحة"} في هذا المسار.` : "لا توجد دروس مرفوعة بعد في هذا المسار.")
              : "لديك أهلية وصول. سجّل في المسار لمشاهدة دروسه."}</p>
          ${!hasAccess
            ? `<span class="card-link" aria-disabled="true">مقفول حتى منح الوصول</span>`
            : enrolled
              ? `<button type="button" class="card-link open-track-btn" data-track="${esc(t.id)}">ادخل المسار ←</button>`
              : `<button type="button" class="card-link enroll-btn" data-track="${esc(t.id)}">سجّل في المسار ←</button>`}
        </div>`;
      }).join("");

      cards.querySelectorAll(".enroll-btn").forEach((btn) =>
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            await api("/api/enrollments", { method: "POST", body: JSON.stringify({ trackId: btn.dataset.track }) });
            window.location.reload();
          } catch (e) { btn.disabled = false; alert(e.message); }
        }));
      cards.querySelectorAll(".open-track-btn").forEach((btn) =>
        btn.addEventListener("click", () => { location.hash = "track-" + btn.dataset.track; }));
    };

    /* مكان المسار الواحد: دروسه فقط، والمشغّل داخله */
    const showTrack = (track) => {
      stopPlayer();
      cards.hidden = true;
      view.hidden = false;
      const lessons = data.videos.filter((v) => v.track_id === track.id);
      $("trackBadge").textContent = track.badge;
      $("trackTitle").textContent = track.title;
      $("trackMeta").textContent = lessons.length
        ? `${lessons.length} ${lessons.length === 1 ? "درس" : "دروس"} — اختر درساً للمشاهدة.`
        : "لا توجد دروس مرفوعة بعد في هذا المسار.";
      const list = $("trackLessons");
      list.innerHTML = lessons.length
        ? lessons.map((v, i) =>
            `<button type="button" class="lesson-row" data-video="${esc(v.id)}" data-title="${esc(v.title)}">
               <span class="lesson-num">${i + 1}</span>
               <span class="lesson-name">${esc(v.title)}</span>
               <span class="lesson-play" aria-hidden="true">▶</span>
             </button>`).join("")
        : `<p class="track-empty">دروس هذا المسار ستظهر هنا فور رفعها.</p>`;

      let current = -1;
      const selectLesson = async (index, autoplay) => {
        const btn = list.querySelectorAll(".lesson-row")[index];
        if (!btn) return;
        try {
          const { url, title, watermark } = await api(`/api/videos/${btn.dataset.video}/stream-token`, { method: "POST", body: "{}" });
          const player = $("lessonPlayer");
          protectPlayer(player);
          startProtection(btn.dataset.video, url, watermark);
          const lessonTitle = title || btn.dataset.title;
          current = index;
          player.src = API_BASE + url;
          player.title = lessonTitle;
          player.setAttribute("aria-label", lessonTitle);
          $("playerBox").hidden = false;
          $("nowPlaying").textContent = lessonTitle;
          $("lessonMeta").textContent = `الدرس ${index + 1} من ${lessons.length} — ${track.title}`;
          $("prevLesson").disabled = index <= 0;
          $("nextLesson").disabled = index >= lessons.length - 1;
          list.querySelectorAll(".lesson-row").forEach((b, i) => {
            b.classList.toggle("active", i === index);
            b.setAttribute("aria-current", i === index ? "true" : "false");
          });
          if (autoplay) player.play().catch(() => {});
        } catch (e) { alert(e.message); }
      };
      list.querySelectorAll(".lesson-row").forEach((btn, i) =>
        btn.addEventListener("click", () => selectLesson(i, true)));
      $("prevLesson").onclick = () => selectLesson(current - 1, true);
      $("nextLesson").onclick = () => selectLesson(current + 1, true);
      if (lessons.length) selectLesson(0, false);
      view.scrollIntoView({ behavior: "smooth" });
    };

    const route = () => {
      const m = location.hash.match(/^#track-([\w-]+)$/);
      const track = m && data.tracks.find((t) => t.id === m[1]);
      if (track && data.enrolled.includes(track.id)) showTrack(track);
      else showTracks();
    };
    $("backToTracks").addEventListener("click", () => { location.hash = "tracks"; });
    window.addEventListener("hashchange", route);
    route();
  })();
})();

// Animated password strength line: weak = red sagging curve, strong = green straight line
(function () {
  var pw = document.getElementById("password");
  if (!pw) return;
  var wrap = pw.closest(".password-wrapper") || pw;
  var box = document.createElement("div");
  box.className = "pw-line-wrap";
  box.innerHTML = '<svg viewBox="0 0 100 14" preserveAspectRatio="none" aria-hidden="true"><path d="M1 3 Q 50 3 99 3"/></svg><div class="pw-line-text" aria-live="polite"></div>';
  wrap.insertAdjacentElement("afterend", box);
  var path = box.querySelector("path"), text = box.querySelector(".pw-line-text");
  function score(v) {
    var s = 0;
    if (v.length >= 8) s++;
    if (v.length >= 12) s++;
    if (/[a-z]/.test(v) && /[A-Z]/.test(v)) s++;
    if (/\d/.test(v)) s++;
    if (/[^A-Za-z0-9]/.test(v)) s++;
    return s;
  }
  function render() {
    var v = pw.value;
    if (!v) { path.setAttribute("d", "M1 3 Q 50 3 99 3"); path.style.stroke = "#cbd5e1"; text.textContent = ""; return; }
    var s = score(v);
    if (s <= 1) { path.setAttribute("d", "M1 3 Q 50 16 99 3"); path.style.stroke = "#ef4444"; text.style.color = "#ef4444"; text.textContent = "ضعيفة. أضف كلمة أخرى أو رموزاً."; }
    else if (s <= 3) { path.setAttribute("d", "M1 3 Q 50 9 99 3"); path.style.stroke = "#f59e0b"; text.style.color = "#f59e0b"; text.textContent = "متوسطة. الطول أهم من التعقيد."; }
    else { path.setAttribute("d", "M1 3 Q 50 3 99 3"); path.style.stroke = "#22c55e"; text.style.color = "#22c55e"; text.textContent = "قوية. الطول يتفوق على التعقيد."; }
  }
  pw.addEventListener("input", function () { if (wrap.classList) wrap.classList.remove("pw-fall"); render(); });
  render();
  window.__pwError = function () {
    path.setAttribute("d", "M1 3 Q 50 16 99 3");
    path.style.stroke = "#ef4444";
    text.style.color = "#ef4444";
    text.textContent = "كلمة المرور غير صحيحة.";
    if (wrap.classList) { wrap.classList.remove("pw-fall"); void wrap.offsetWidth; wrap.classList.add("pw-fall"); }
  };
})();
