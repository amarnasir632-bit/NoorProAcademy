/* =========================================================
   Noor Pro Academy - JavaScript موحد
   كل جزء يعمل فقط إذا وُجدت عناصره في الصفحة.
   ========================================================= */

/* ===== مساعدات مشتركة ===== */
const $ = (id) => document.getElementById(id);

function clearStatus() {
  const box = $("formStatus");
  if (box) { box.className = "form-status"; box.textContent = ""; }
}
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
    toggle.classList.toggle("is-visible", hidden); toggle.setAttribute("aria-pressed", String(hidden)); toggle.setAttribute("aria-label", hidden ? "إخفاء كلمة المرور" : "إظهار كلمة المرور");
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
      window.setTimeout(() => { window.location.href = "admin.html"; }, 400);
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

/* طالب مسجّل: لوحته ظاهرة في الصفحات العامة، ولا يُعاد لنماذج الدخول/التسجيل.
   استثناء تبديل الحساب: ?reason=admin أو ?switch=1 يبقي نموذج الدخول ظاهرًا
   حتى لو توجد جلسة طالب، وإلا لا يستطيع المدير الدخول بحساب الإدارة أبدًا. */
const switchingAccount = () => {
  const q = new URLSearchParams(location.search);
  return q.get("reason") === "admin" || q.get("switch") === "1";
};
(() => {
  // زر الرجوع بعد الخروج قد يعرض صفحة محمية من ذاكرة المتصفح: أعد التحقق
  window.addEventListener("pageshow", (e) => {
    const protectedPage = document.body.classList.contains("page-dashboard");
    if (protectedPage && !hasSession()) { window.location.replace("login.html"); return; }
    if (($("loginForm") || $("signupForm")) && hasSession() && !switchingAccount()) {
      window.location.replace("dashboard.html"); return;
    }
    if (e.persisted && protectedPage) window.location.reload();
  });
  if (!hasSession()) return;
  if (($("loginForm") || $("signupForm")) && !switchingAccount()) { window.location.replace("dashboard.html"); return; }
  // «لوحتي» للروابط فقط: زر الخروج ورابط الإدارة لا يُمسّان أبدًا
  document.querySelectorAll(
    "a.login-nav-btn:not(#adminLink), .footer-links a[href='login.html']").forEach((a) => {
    a.href = "dashboard.html"; a.textContent = "لوحتي";
  });
  document.querySelectorAll(".footer-links a[href='signup.html']").forEach((a) => {
    const li = a.closest("li"); if (li) li.hidden = true; else a.hidden = true;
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
  if (new URLSearchParams(location.search).get("reason") === "admin")
    showStatus("info", hasSession()
      ? "أنت مسجّل بحساب آخر الآن. أدخل بريد حساب الإدارة وكلمة مروره للتبديل إليه."
      : "سجّل دخولك أولًا للوصول إلى إدارة الأكاديمية.");
  form.addEventListener("input", clearStatus);
  // زر الدخول المستحيل (زي الفيديو): رصيف بيضاوي، مكان أصلي متقطع وخط ربط،
  // فيزياء زنبرك بسرعة وخماد، يبطأ كل ما اكتمل حقل، ويهدأ ويرجع مكانه
  // ويتوهج أول ما البريد صحيح وكلمة المرور 8 أحرف فأكثر.
  // لوحة المفاتيح لا تتأثر، واللمس يهرب بطلب عمار السابق.
  (() => {
    const btn = $("loginBtn"), dock = $("loginDock"), socket = $("loginSocket");
    const tether = $("loginTether"), rope = $("loginTetherRope"), twist = $("loginTetherTwist");
    const anchor = $("loginTetherAnchor"), knot = $("loginTetherKnot");
    const email = $("email"), password = $("password");
    const emailGroup = $("emailGroup"), passwordGroup = $("passwordGroup");
    if (!btn || !dock || !email || !password) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
    const state = { email: false, password: false };
    const validCount = () => (state.email ? 1 : 0) + (state.password ? 1 : 0);
    const check = () => {
      state.email = /^\S+@\S+\.\S{2,}$/.test(email.value.trim());
      state.password = password.value.length >= 8;
      emailGroup?.classList.toggle("is-valid", state.email);
      passwordGroup?.classList.toggle("is-valid", state.password);
      btn.classList.toggle("is-ready", validCount() === 2);
    };
    [email, password].forEach((input) => input.addEventListener("input", check));
    check();
    const pos = { x: 0, y: 0 }, vel = { x: 0, y: 0 }, target = { x: 0, y: 0 };
    // الحبل ينحني تحت الزر حتى وهو في مكانه، فما يختفي خلف جسم الزر
    // خصوصًا في الهاتف حيث مسافة الهروب أقصر من نصف عرض الزر.
    const drawTether = () => {
      if (!tether || !rope || !twist || !anchor || !knot) return;
      const d = dock.getBoundingClientRect();
      const dist = Math.hypot(pos.x, pos.y);
      const show = clamp((dist - 4) / 30, 0, 1);
      const cx = d.width / 2, cy = d.height / 2;
      const bx = cx + pos.x, by = cy + pos.y;
      const sag = clamp(68 + dist * 0.14, 68, 84);
      const mx = (cx + bx) / 2, my = (cy + by) / 2 + sag;
      const dPath = `M ${cx} ${cy} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
      rope.setAttribute("d", dPath);
      twist.setAttribute("d", dPath);
      anchor.setAttribute("cx", cx); anchor.setAttribute("cy", cy);
      knot.setAttribute("cx", bx); knot.setAttribute("cy", by);
      tether.style.opacity = "1";
      if (socket) {
        socket.style.opacity = Math.max(0.22, show * 0.9);
        socket.style.setProperty("--w", btn.offsetWidth + "px");
      }
    };
    drawTether();
    addEventListener("resize", drawTether, { passive: true });
    if (reduced) return;
    let tilt = 0, pointer = null, lastEscape = 0, lastTime = performance.now(), hinted = false;
    let pressed = false, pressScale = 1;
    const limits = () => {
      const d = dock.getBoundingClientRect();
      // هامش أمان يشمل ميلان الزر، فما بيمرق برا الرصيف أبدًا
      return { d, maxX: Math.max(0, (d.width - btn.offsetWidth) / 2 - 12),
               maxY: Math.max(0, (d.height - btn.offsetHeight) / 2 - 10) };
    };
    const escape = () => {
      const { maxX } = limits();
      target.x = pos.x > 0 ? -maxX : maxX;
      lastEscape = performance.now();
      if (!hinted) { hinted = true; showStatus("info", "أدخل بريدك وكلمة المرور أولًا، وبعدها الزر بيقف ليك."); }
    };
    addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse" || e.pointerType === "pen")
        pointer = { x: e.clientX, y: e.clientY };
    }, { passive: true });
    document.documentElement.addEventListener("pointerleave", () => { pointer = null; });
    const setPressed = (on) => { pressed = on; btn.classList.toggle("is-pressed", on); };
    btn.addEventListener("pointerdown", (e) => {
      if (!btn.disabled) setPressed(true);
      if (validCount() < 2 && !btn.disabled) { e.preventDefault(); escape(); }
    });
    ["pointerup", "pointercancel", "pointerleave", "blur"].forEach((ev) =>
      btn.addEventListener(ev, () => setPressed(false)));
    addEventListener("pointerup", () => setPressed(false), { passive: true });
    btn.addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !btn.disabled) setPressed(true); });
    btn.addEventListener("keyup", () => setPressed(false));
    btn.addEventListener("click", (e) => {
      if (e.detail > 0 && validCount() < 2) e.preventDefault();
    });
    const frame = (now) => {
      const f = clamp((now - lastTime) / 16.667, 0, 2);
      lastTime = Math.max(lastTime, now);
      const n = validCount();
      const calm = n === 2 || btn.disabled;
      const { d, maxX, maxY } = limits();
      let near = false;
      if (!calm && pointer) {
        const dx = d.left + d.width / 2 + pos.x - pointer.x;
        const dy = d.top + d.height / 2 + pos.y - pointer.y;
        const dist = Math.hypot(dx, dy) || 0.001;
        const R = n === 0 ? 160 : 120;
        const power = n === 0 ? 14 : 5;
        if (dist < R) {
          near = true;
          const t = (R - dist) / R;
          const push = t * t * (3 - 2 * t);
          target.x += (dx / dist) * push * power * f;
          target.y += (dy / dist) * push * power * 0.4 * f;
          const cx = clamp(target.x, -maxX, maxX);
          if (cx !== target.x && dist < R * 0.6 && now - lastEscape > 700) escape();
          else target.x = cx;
        }
      }
      target.x = clamp(target.x, -maxX, maxX);
      target.y = clamp(target.y, -maxY, maxY);
      if (!near) {
        const pull = 1 - Math.pow(1 - (calm ? 0.1 : 0.02), f);
        target.x -= target.x * pull;
        target.y -= target.y * pull;
      }
      const stiffness = calm ? 0.07 : n === 0 ? 0.09 : 0.045;
      const damping = Math.pow(calm ? 0.74 : 0.8, f);
      vel.x = (vel.x + (target.x - pos.x) * stiffness * f) * damping;
      vel.y = (vel.y + (target.y - pos.y) * stiffness * f) * damping;
      const speed = Math.hypot(vel.x, vel.y);
      if (speed > 11) { vel.x *= 11 / speed; vel.y *= 11 / speed; }
      pos.x = clamp(pos.x + vel.x * f, -maxX, maxX);
      pos.y = clamp(pos.y + vel.y * f, -maxY, maxY);
      const lean = clamp(vel.x * 1.6, -10, 10);
      tilt = clamp(tilt + (lean - tilt) * (1 - Math.pow(0.85, f)), -10, 10);
      // ضغط غائر: ينكمش الزر طيلة الضغط ويرجع عند فك اليد
      pressScale += ((pressed ? 0.93 : 1) - pressScale) * (1 - Math.pow(pressed ? 0.45 : 0.7, f));
      btn.style.transform =
        `translate(-50%, -50%) translate(${pos.x.toFixed(2)}px, ${pos.y.toFixed(2)}px) rotate(${tilt.toFixed(2)}deg) scale(${pressScale.toFixed(3)})`;
      drawTether();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  })();
  // نسيت كلمة المرور: رابط واتساب مباشر للإدارة (لا خدمة بريد بعد)


  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearStatus();
    const email = $("email"), password = $("password");
    if (!email.checkValidity()) { showStatus("error", "يرجى إدخال بريد إلكتروني صحيح."); email.focus(); return; }
    if (!password.value) { showStatus("error", "يرجى إدخال كلمة المرور."); password.focus(); return; }
    const btn = form.querySelector(".auth-btn");
    btn.disabled = true; btn.classList.add("is-loading");
    try {
      const data = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: email.value.trim(), password: password.value, deviceId: deviceId() }),
      });
      saveSession(data.token);
      const staff = ["admin", "registrar", "teacher"].includes(data.user && data.user.role);
      const toAdmin = staff || new URLSearchParams(location.search).get("reason") === "admin";
      showStatus("success", toAdmin
        ? "تم تسجيل الدخول، جاري تحويلك إلى إدارة الأكاديمية..."
        : "تم تسجيل الدخول، جاري تحويلك إلى لوحة التحكم...");
      window.setTimeout(() => { window.location.href = toAdmin ? "admin.html" : "dashboard.html"; }, 400);
    } catch (err) {
      showStatus("error", err.message);
      if (window.__pwError) window.__pwError();
      btn.disabled = false; btn.classList.remove("is-loading");
    }
  });
})();

/* ===== إنشاء حساب ===== */
(() => {
  const form = $("signupForm");
  if (!form) return;
  // العين وشريط القوة والمتطلبات: js/password-ui.js (Premium Password UI)
  setupGoogleButton();
  // اختيار منهج مسبقًا من زر «سجّل في المسار» (?track=english) — ويمكن إضافة غيره
  const wanted = new URLSearchParams(location.search).get("track");
  if (wanted && ["english", "arabic", "computer"].includes(wanted)) { const r=form.querySelector(`input[name="trackIds"][value="${wanted}"]`); if(r) r.checked=true; }
  // رمز الإدارة مخفي خلف رابط، لا يظهر للطالب العادي
  const adminToggle = $("adminSignupToggle");
  if (adminToggle) adminToggle.addEventListener("click", () => {
    const g = $("adminCodeGroup");
    g.hidden = !g.hidden;
    if (!g.hidden) $("adminCode").focus();
  });

  const password = $("password");
  const confirmPassword = $("confirmPassword");
  const matchMsg = $("matchMsg");

  // نفس سياسة الخادم حرفيًا عبر المكوّن المشترك، بلا تشديد
  const passwordOk = (v) => window.NoorPassword.ok(v);
  const updateMatch = () => {
    if (!confirmPassword.value) matchMsg.textContent = "";
    else if (password.value === confirmPassword.value) {
      matchMsg.textContent = "كلمات المرور متطابقة"; matchMsg.style.color = "var(--green)";
    } else {
      matchMsg.textContent = "✗ كلمات المرور غير متطابقة"; matchMsg.style.color = "var(--red)";
    }
  };
  form.addEventListener("input", clearStatus);
  password.addEventListener("input", updateMatch);
  confirmPassword.addEventListener("input", updateMatch);


  /* خطوات إنشاء الحساب الثلاث */
  let curStep=1;
  const goStep=(n)=>{curStep=n;
    form.querySelectorAll(".signup-panel").forEach(el=>el.hidden=+el.dataset.step!==n);
    form.querySelectorAll("[data-step-dot]").forEach(el=>el.classList.toggle("is-active",+el.dataset.stepDot<=n));
    const first=form.querySelector(`.signup-panel[data-step="${n}"] input:not([type=radio]):not([type=checkbox])`);
    if(first) first.focus({preventScroll:true});
  };
  const nameOk2=(v)=>v.trim().length>=1&&v.trim().length<=40&&!/[<>]/.test(v);
  const validStep=(n)=>{
    if(n===1){
      if(!nameOk2($("firstName").value)){showStatus("error","يرجى إدخال الاسم الأول صحيحًا.");$("firstName").focus();return false;}
      if(!nameOk2($("lastName").value)){showStatus("error","يرجى إدخال الاسم الأخير صحيحًا.");$("lastName").focus();return false;}
      if(!$("email").checkValidity()){showStatus("error","يرجى إدخال بريد إلكتروني صحيح.");$("email").focus();return false;}
    }
    if(n===2){
      if(!passwordOk(password.value)){showStatus("error","كلمة المرور ضعيفة أو شائعة. اختر 8 أحرف على الأقل تجمع نوعين: حروف وأرقام أو رموز.");password.focus();return false;}
      if(password.value!==confirmPassword.value){showStatus("error","كلمات المرور غير متطابقة.");confirmPassword.focus();return false;}
    }
    clearStatus(); return true;
  };
  form.querySelectorAll("[data-next]").forEach(b=>b.addEventListener("click",()=>{if(validStep(curStep))goStep(+b.dataset.next);}));
  form.querySelectorAll("[data-back]").forEach(b=>b.addEventListener("click",()=>goStep(+b.dataset.back)));
  form.addEventListener("keydown",(e)=>{if(e.key==="Enter"&&curStep<3&&e.target.tagName!=="TEXTAREA"){e.preventDefault();if(validStep(curStep))goStep(curStep+1);}});
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearStatus();
    const fail = (msg, el) => { showStatus("error", msg); el.focus(); };
    const nameOk = (v) => v.trim().length >= 1 && v.trim().length <= 40 && !/[<>]/.test(v);
    if (!nameOk($("firstName").value))
      return fail("يرجى إدخال الاسم الأول صحيحًا (40 حرفًا كحد أقصى، دون < أو >).", $("firstName"));
    if (!nameOk($("lastName").value))
      return fail("يرجى إدخال الاسم الأخير صحيحًا (40 حرفًا كحد أقصى، دون < أو >).", $("lastName"));
    if (!$("email").checkValidity()) return fail("يرجى إدخال بريد إلكتروني صحيح.", $("email"));
    if (!passwordOk(password.value))
      return fail("كلمة المرور ضعيفة أو شائعة. اختر 8 أحرف على الأقل تجمع نوعين: حروف وأرقام أو رموز.", password);
    if (password.value !== confirmPassword.value) return fail("كلمات المرور غير متطابقة.", confirmPassword);
    const trackIds=[...form.querySelectorAll('input[name="trackIds"]:checked')].map(el=>el.value);
    if (!trackIds.length) { goStep(3); return fail("اختر منهجًا واحدًا على الأقل لإنشاء الحساب.", form.querySelector('input[name="trackIds"]')); }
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
          trackIds, trackId: trackIds[0],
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

/* ===== القائمة (الصفحات ذات التنقل) ===== */
(() => {
  // القائمة على الجوال (تُدار بصنف CSS فقط)
  const menuButton = document.querySelector(".menu-btn");
  const navLinks = $("nav-links");
  if (menuButton && navLinks) {
    const setOpen = (open) => {
      navLinks.classList.toggle("open", open);
      menuButton.classList.toggle("is-open", open);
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

  // الوضع الداكن وزرّه وموشن الدائرة في js/theme.js (يُحمَّل في كل الصفحات)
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
    const numEl = $("studentNumber");
    if (numEl && data.user.studentNumber) numEl.textContent = "رقم الطالب: " + data.user.studentNumber;
    const adminLink = $("adminLink");
    if (adminLink && data.user.role === "admin") adminLink.style.display = "";

    const cards = $("trackCards");
    const view = $("trackView");
    if (!cards || !view) return;

    /* حماية روابط البث المؤقتة: تجديد الرابط القصير أثناء المشاهدة،
       وإخفاء التنزيل/صورة داخل صورة. */
    let renewTimer = null, streamState = null;
    const startProtection = (videoId, streamUrl) => {
      stopProtection();
      const t = new URL(streamUrl, location.href).searchParams.get("t") || "";
      streamState = { videoId, t };
      // الرابط عمره 10 دقائق؛ التجديد كل 4 دقائق يبقي الدرس متصلًا
      renewTimer = setInterval(() => {
        if (streamState) api(`/api/videos/${streamState.videoId}/stream-token/renew`,
          { method: "POST", body: JSON.stringify({ t: streamState.t }) }).catch(() => {});
      }, 4 * 60 * 1000);
    };
    const stopProtection = () => {
      if (renewTimer) clearInterval(renewTimer);
      renewTimer = null; streamState = null;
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
            startProtection(streamState.videoId, fresh.url);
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
      if (player) { player.pause(); player.removeAttribute("src"); player.load(); player.hidden = false; }
      const yt = $("youtubeFrame");
      if (yt) { yt.hidden = true; yt.removeAttribute("src"); }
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
        const freeCount = data.videos.filter((v) => v.track_id === t.id && v.is_free).length;
        return `<div class="card"><div class="card-badge">${esc(t.badge)}</div>
          <h3>${esc(t.title)}${t.chosen ? " — من مناهجك المختارة" : ""}</h3>
          <p>${!hasAccess
            ? (freeCount ? `${freeCount} درس مجاني متاح الآن، وبقية الدروس بانتظار منح الوصول من الإدارة.`
                         : "الدروس بانتظار منح الوصول من الإدارة.")
            : enrolled
              ? (count ? `${count} ${count === 1 ? "درس متاح" : "دروس متاحة"} في هذا المسار.` : "لا توجد دروس مرفوعة بعد في هذا المسار.")
              : "لديك أهلية وصول. سجّل في المسار لمشاهدة دروسه."}</p>
          ${!hasAccess
            ? (freeCount
                ? `<button type="button" class="card-link open-track-btn" data-track="${esc(t.id)}">شاهد الدروس المجانية <svg class="inline-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg></button>`
                : `<span class="card-link" aria-disabled="true">مقفول حتى منح الوصول</span>`)
            : enrolled
              ? `<button type="button" class="card-link open-track-btn" data-track="${esc(t.id)}">ادخل المسار <svg class="inline-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg></button>`
              : `<button type="button" class="card-link enroll-btn" data-track="${esc(t.id)}">سجّل في المسار <svg class="inline-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg></button>`}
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
               ${v.cover_key ? `<img src="${API_BASE}/api/videos/${esc(v.id)}/cover" alt="" style="width:64px;height:40px;object-fit:cover;border-radius:8px">` : `<span class="lesson-num">${i + 1}</span>`}
               <span class="lesson-name">${esc(v.title)}</span>
               ${v.is_free ? '<span class="badge free-badge">مجاني</span>' : ""}
               <span class="lesson-play" aria-hidden="true"><svg class="" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3"/></svg></span>
             </button>`).join("")
        : `<p class="track-empty">دروس هذا المسار ستظهر هنا فور رفعها.</p>`;

      let current = -1;
      const selectLesson = async (index, autoplay) => {
        const btn = list.querySelectorAll(".lesson-row")[index];
        if (!btn) return;
        try {
          const { url, title, youtubeId } = await api(`/api/videos/${btn.dataset.video}/stream-token`, { method: "POST", body: "{}" });
          const player = $("lessonPlayer");
          const yt = $("youtubeFrame");
          if (youtubeId) {
            stopProtection(); player.pause(); player.hidden = true;
            yt.hidden = false;
            yt.src = "https://www.youtube-nocookie.com/embed/" + youtubeId + (autoplay ? "?autoplay=1&rel=0" : "?rel=0");
          } else {
            yt.hidden = true; yt.removeAttribute("src"); player.hidden = false;
            protectPlayer(player);
            if (!url.includes("/free-stream")) startProtection(btn.dataset.video, url);
          }
          const lessonTitle = title || btn.dataset.title;
          current = index;
          if (!youtubeId) player.src = API_BASE + url;
          player.title = lessonTitle;
          player.setAttribute("aria-label", lessonTitle);
          $("playerBox").hidden = false;
          $("nowPlaying").textContent = lessonTitle;
          $("lessonMeta").textContent = `الدرس ${index + 1} من ${lessons.length} — ${track.title}`;
          $("lessonDesc").textContent = lessons[index].description || "";
          $("prevLesson").disabled = index <= 0;
          $("nextLesson").disabled = index >= lessons.length - 1;
          list.querySelectorAll(".lesson-row").forEach((b, i) => {
            b.classList.toggle("active", i === index);
            b.setAttribute("aria-current", i === index ? "true" : "false");
          });
          if (autoplay && !youtubeId) player.play().catch(() => {});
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
      const hasFree = track && data.videos.some((v) => v.track_id === track.id && v.is_free);
      if (track && (data.enrolled.includes(track.id) || hasFree)) showTrack(track);
      else showTracks();
    };
    $("backToTracks").addEventListener("click", () => { location.hash = "tracks"; });
    window.addEventListener("hashchange", route);
    route();
  })();
})();

// عند خطأ كلمة المرور: اهتزاز النموذج فقط، بلا مقياس ثانٍ يناقض مقياس التسجيل
// وبلا رسالة مكررة تحت الحقل.
window.__pwError = function () {
  var form = document.querySelector(".page-auth form");
  if (!form) return;
  form.classList.remove("shake"); void form.offsetWidth; form.classList.add("shake");
};

/* ===== كتالوج الزائر: معاينة الدورات بدون حساب، والمجاني يُشاهد،
   وأي إجراء آخر (درس مقفل/تسجيل في منهج) يطلب تسجيل دخول ===== */
(() => {
  const box = $("guestCatalog");
  if (!box) return;
  const esc = (t) => String(t ?? "").replace(/[&<>\"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const requireLogin = (trackId) => {
    let dlg = $("guestLoginDialog");
    if (!dlg) {
      dlg = document.createElement("dialog");
      dlg.id = "guestLoginDialog"; dlg.className = "pw-dialog guest-dialog";
      dlg.innerHTML = `<form method="dialog">
        <h2>سجّل دخولك للمتابعة</h2>
        <p class="tab-help">المعاينة والدروس المجانية بدون حساب، لكن هذا الإجراء يحتاج حسابًا ومنح وصول من الإدارة.</p>
        <div class="pw-dialog-actions">
          <a class="auth-btn" href="login.html" style="text-align:center">تسجيل الدخول</a>
          <a class="secondary-btn" id="guestSignupLink" href="signup.html">إنشاء حساب</a>
          <button type="submit" class="secondary-btn">إغلاق</button>
        </div></form>`;
      document.body.appendChild(dlg);
    }
    const link = dlg.querySelector("#guestSignupLink");
    if (link) link.href = "signup.html" + (trackId ? "?track=" + encodeURIComponent(trackId) : "");
    if (typeof dlg.showModal === "function") dlg.showModal();
    else window.location.href = "login.html";
  };
  const playFree = async (lesson, trackTitle) => {
    const playerBox = $("guestPlayerBox"), player = $("guestPlayer"), yt = $("guestYoutube");
    try {
      const data = await api(`/api/videos/${lesson.id}/stream-token`, { method: "POST", body: "{}" });
      if (data.youtubeId) {
        player.pause(); player.hidden = true;
        yt.hidden = false;
        yt.src = "https://www.youtube-nocookie.com/embed/" + data.youtubeId + "?autoplay=1&rel=0";
      } else {
        yt.hidden = true; yt.removeAttribute("src"); player.hidden = false;
        player.src = API_BASE + data.url;
        player.play().catch(() => {});
      }
      playerBox.hidden = false;
      $("guestNowPlaying").textContent = (data.title || lesson.title) + " — درس مجاني · " + trackTitle;
      playerBox.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (e) { requireLogin(lesson.trackId); }
  };
  (async () => {
    try {
      const data = await api("/api/public/catalog");
      const total = data.tracks.reduce((n, t) => n + t.lessons.length, 0);
      if (!total) {
        box.innerHTML = '<p class="track-empty">لا توجد دروس منشورة بعد. عاين تفاصيل المناهج فوق، وسجّل حسابك ليصلك جديدها.</p>';
        return;
      }
      box.innerHTML = data.tracks.map((t) => `
        <div class="guest-track">
          <h3>${esc(t.title)} <span class="guest-count">${t.lessons.length} ${t.lessons.length === 1 ? "درس" : "دروس"} · ${t.lessons.filter((l) => l.free).length} مجاني</span></h3>
          <div class="track-lessons">${t.lessons.length ? t.lessons.map((l, i) => `
            <button type="button" class="lesson-row guest-lesson" data-id="${esc(l.id)}"
              data-free="${l.free ? "1" : ""}" data-track="${esc(t.id)}" data-title="${esc(l.title)}">
              <span class="lesson-num">${i + 1}</span>
              <span class="lesson-name">${esc(l.title)}${l.description ? `<small class="guest-desc">${esc(l.description)}</small>` : ""}</span>
              ${l.free ? '<span class="badge free-badge">مجاني</span><span class="lesson-play" aria-hidden="true"><svg class="" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3"/></svg></span>'
                       : '<span class="badge lock-badge">مقفل</span><span class="lesson-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></span>'}
            </button>`).join("") : '<p class="track-empty">لا دروس منشورة في هذا المنهج بعد.</p>'}
          </div>
        </div>`).join("");
      box.querySelectorAll(".guest-lesson").forEach((btn) =>
        btn.addEventListener("click", () => {
          if (btn.dataset.free)
            playFree({ id: btn.dataset.id, title: btn.dataset.title, trackId: btn.dataset.track },
              btn.closest(".guest-track").querySelector("h3").textContent);
          else requireLogin(btn.dataset.track);
        }));
    } catch (e) {
      box.innerHTML = '<p class="track-empty">تعذر تحميل الدروس الآن. عاين تفاصيل المناهج فوق وحاول مرة أخرى.</p>';
    }
  })();
})();
