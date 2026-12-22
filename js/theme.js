/* ===== الوضع الداكن: كل صفحات نور =====
   التهيئة المبكرة في <head> تضع .dark على <html> قبل الرسم،
   وهذا الملف يدير زر التبديل وحفظ الاختيار وموشن الدائرة:
   للداكن تتوسع الدائرة من الزر، وللفاتح تنكمش راجعة لمحله. */
(() => {
  const root = document.documentElement;
  const toggle = document.getElementById("theme-toggle");
  if (!toggle) return;

  const render = () => {
    const dark = root.classList.contains("dark");
    if (toggle.dataset.icon !== "svg") toggle.textContent = dark ? "☀️" : "🌙";
    toggle.setAttribute("aria-label", dark ? "تفعيل الوضع النهاري" : "تفعيل الوضع الليلي");
    toggle.setAttribute("aria-pressed", String(dark));
  };
  render();

  let animating = false;
  toggle.addEventListener("click", () => {
    if (animating) return;
    const toDark = !root.classList.contains("dark");
    const apply = () => {
      const dark = root.classList.toggle("dark");
      try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch (e) { /* التخزين محظور: يبقى التبديل يعمل */ }
      render();
    };
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!document.startViewTransition || reduced) { apply(); return; }

    const r = toggle.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const full = `circle(${radius}px at ${x}px ${y}px)`;
    const point = `circle(0px at ${x}px ${y}px)`;

    animating = true;
    // عند الرجوع للفاتح: القديم (الداكن) فوق الجديد وينكمش لمحل الزر.
    if (!toDark) root.classList.add("theme-returning-light");
    const transition = document.startViewTransition(apply);
    transition.ready.then(() => {
      root.animate(
        { clipPath: toDark ? [point, full] : [full, point] },
        {
          duration: 650,
          easing: "cubic-bezier(.22,1,.36,1)",
          pseudoElement: toDark ? "::view-transition-new(root)" : "::view-transition-old(root)"
        }
      );
    }).catch(() => { /* متصفح بلا دعم كامل: التبديل نفسه تم */ });
    const done = () => {
      animating = false;
      root.classList.remove("theme-returning-light");
    };
    transition.finished.then(done, done);
  });
})();
