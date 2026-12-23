/* الوضع الليلي: تبديل بسيط كما في الواجهة القديمة */
(() => {
  const root = document.documentElement;
  const toggle = document.getElementById("theme-toggle");
  if (!toggle) return;
  const render = () => {
    const dark = root.classList.contains("dark");
    toggle.setAttribute("aria-label", dark ? "تفعيل الوضع النهاري" : "تفعيل الوضع الليلي");
    toggle.setAttribute("aria-pressed", String(dark));
  };
  render();
  toggle.addEventListener("click", () => {
    const dark = root.classList.toggle("dark");
    try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch (e) {}
    render();
  });
})();
