---
version: alpha
name: NoorProAcademy — أكاديمية نور
description: أكاديمية تعليمية عربية RTL، هوية خضراء زجاجية، هاتف أولاً وطالب ضعيف تقنيًا هو المعيار
colors:
  primary: "#0F9D8A"
  primary-hover: "#0B8173"
  secondary: "#075E54"
  tertiary: "#E8F7F3"
  tertiary-strong: "#D9F0E9"
  neutral: "#F6FAF9"
  surface: "#FFFFFF"
  on-surface: "#102A2A"
  ink-secondary: "#40585A"
  muted: "#64748B"
  faint: "#94A3B8"
  success: "#10B981"
  warning: "#F59E0B"
  error: "#EF4444"
  dark-background: "#101B1B"
  dark-surface: "#172827"
  dark-on-surface: "#E8F3F1"
  dark-muted: "#B2C4C0"
  dark-accent: "#8CE0D1"
typography:
  headline-lg:
    fontFamily: Cairo
    fontSize: 32px
    fontWeight: 800
    lineHeight: 1.3
  headline-md:
    fontFamily: Cairo
    fontSize: 24px
    fontWeight: 800
    lineHeight: 1.3
  body-md:
    fontFamily: Cairo
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.7
  label-md:
    fontFamily: Cairo
    fontSize: 14px
    fontWeight: 700
    lineHeight: 1.4
rounded:
  sm: 12px
  lg: 24px
  full: 9999px
spacing:
  sm: 8px
  md: 16px
  lg: 32px
  xl: 64px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    padding: 12px
  button-secondary:
    backgroundColor: "{colors.tertiary}"
    textColor: "{colors.secondary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    padding: 12px
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.sm}"
    padding: 12px
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.lg}"
    padding: 32px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    padding: 12px
  page:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
  text-secondary:
    textColor: "{colors.ink-secondary}"
    typography: "{typography.body-md}"
  text-muted:
    textColor: "{colors.muted}"
    typography: "{typography.label-md}"
  text-faint:
    textColor: "{colors.faint}"
    typography: "{typography.label-md}"
  lesson-row-active:
    backgroundColor: "{colors.tertiary-strong}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.sm}"
    padding: 16px
  status-success:
    backgroundColor: "{colors.success}"
    rounded: "{rounded.full}"
    padding: 8px
  status-warning:
    backgroundColor: "{colors.warning}"
    rounded: "{rounded.full}"
    padding: 8px
  status-error:
    backgroundColor: "{colors.error}"
    rounded: "{rounded.full}"
    padding: 8px
  dark-page:
    backgroundColor: "{colors.dark-background}"
    textColor: "{colors.dark-on-surface}"
    typography: "{typography.body-md}"
  dark-card:
    backgroundColor: "{colors.dark-surface}"
    textColor: "{colors.dark-on-surface}"
    rounded: "{rounded.lg}"
    padding: 32px
  dark-text-muted:
    textColor: "{colors.dark-muted}"
    typography: "{typography.label-md}"
  dark-accent-text:
    textColor: "{colors.dark-accent}"
    typography: "{typography.label-md}"
---

# NoorProAcademy — DESIGN.md

هوية نور الموثقة من الكود الحي (`css/style.css` على `main`)، لا من
تخمين. الهوية مسلّمة وتُستعمل كما هي؛ أي تغيير هوية يُكتب هنا أولاً
بموافقة عمار ناصر ثم يُطبق في الكود في نفس التعديل.

## Overview

أكاديمية تعليمية عربية: `lang="ar" dir="rtl"` في كل صفحة، هاتف
أولاً، والطالب أو المدير الضعيف تقنيًا هو المعيار — مهمة واحدة وزر
أساسي واحد واضح لكل شاشة، وتبويبات للصفحات كثيفة البيانات (الإدارة)
بدل الحشر. المزاج: أخضر مزرقّ هادئ ونظيف، زجاجي في الدخول وإنشاء
الحساب، ومرح محسوب في تفصيلة واحدة (زر الدخول الهارب) لا في كل شيء.
الشعار كما هو: أيقونة 44×44 بزوايا 12، واسم بوزن 800 بلون primary؛
لا يُبدَّل ولا يُعاد رسمه.

## Colors

قاعدة 60-30-10 مطبقة في الكود (2026-12-21):

- **60% هادئ:** `neutral` ‏`#F6FAF9` خلفية الصفحات و`surface`
  الأبيض للبطاقات والحقول.
- **30% ثانوي:** `tertiary` ‏`#E8F7F3` و`tertiary-strong`
  ‏`#D9F0E9` للأسطح الثانوية (أزرار ثانوية، تبويبات، قوائم دروس)،
  و`secondary` ‏`#075E54` الأخضر العميق للتركيز والنص على الفاتح
  وجانب صورة التسجيل (تدرج `#0B6F63` ← `#063F39`).
- **10% accent:** `primary` ‏`#0F9D8A` للفعل الأهم والحالة المختارة
  فقط، و`primary-hover` ‏`#0B8173` عند التمرير. لا مساحات مشبعة
  كبيرة به.
- **النص:** `on-surface` ‏`#102A2A` أساسي، `ink-secondary`
  ‏`#40585A` ثانوي، `muted` ‏`#64748B` باهت، `faint` ‏`#94A3B8`
  خفيف — أربعة مستويات بفروق إضاءة ≥15 نقطة، ولا رمادي بيني جديد:
  القريب يُدمج في مستواه حرفيًا.
- **الحالات فقط:** `success` ‏`#10B981`، `warning` ‏`#F59E0B`،
  `error` ‏`#EF4444` — لقوة كلمة المرور والرسائل، لا للزخرفة.
  خطوة إنشاء الحساب النشطة ومربع المسار المختار يستعملان الأخضر
  حاليًا (`--green` وخلفية `rgba(22,163,74,.16)`) كما هو في الكود؛
  لا تُوحَّد الدرجتان ولا تُبدَّلان دون قرار عمار.
- **الليلي:** خلفية `#101B1B`، أسطح `#172827`، نص `#E8F3F1`،
  باهت `#B2C4C0`، وتمييز `#8CE0D1` — نفس الفكرة، بلا إطارات.
  يطبق في كل صفحات الموقع (بما فيها التسجيل والدعوة والإدارة و404)
  بزر تبديل في كل صفحة واختيار محفوظ؛ منطق التبديل في `js/theme.js`
  وحده. موشن الدائرة من موضع الزر: تتوسع عند الذهاب للداكن،
  وتنكمش راجعة لمحل الزر عند الرجوع للفاتح.
- تباين معروف: الأبيض على `primary` = ‏3.38:1، فيصلح لنص زر عريض
  كبير فقط؛ نص عادي على أخضر يكون على `secondary` ‏(7.67:1).

## Typography

- الخط الواحد Cairo لكل شيء (عناوين وجسمًا)، بدائله
  `system-ui, 'Segoe UI', Tahoma`. لا Tajawal في نور.
- أربعة أحجام فقط: 14 صغير / 16 جسم / 24 عنوان (1.5× الجسم) /
  32 عنوان قسم، وبطل الرئيسية يمتد `clamp(32px, 5vw, 48px)`.
  على الجوال ينزل عنوان القسم إلى 24 لا أقل، فيبقى 1.5× الجسم.
- ثلاثة أوزان فقط: 400 جسم / 700 تأكيد / 800 عنوان وشعار.
- الصغير 14 يفرّق عن الجسم باللون والوزن معًا، لا بالحجم وحده.
- ارتفاع سطر الجسم 1.7، والعناوين 1.3.

## Layout

- حاوية `min(1120px, 92%)`؛ شبكة بطاقات المسارات 3 أعمدة تنهار
  لعمود على الجوال؛ صفحة المسار: مشغل + قائمة دروس 360px تنهار
  تحت 860px.
- مسافات 8/16/32/64 فقط في التخطيط — كل فجوة تساوي جارتها أو
  ضعفها؛ نصف مسافة القسم على الجوال، لا قيم بينية.
- خصائص منطقية RTL دائمًا (`inset-inline-*`, `margin-inline-*`)،
  لا `left/right` في الجديد.
- أهداف لمس ≥48px حيث الفعل مهم (أزرار التنقل بين الخطوات 52px).

## Elevation & Depth

- الفصل بالمسافة وتبديل الخلفية، لا بالخطوط والصناديق: بطاقات
  وقوائم بلا إطار، بظل خفيف مستويين فقط — بطاقة
  `0 8px 24px rgba(7,60,54,.08)` ورفع عند التمرير
  `0 16px 32px rgba(7,60,54,.16)`.
- الحد الباقي للتركيز والاختيار والإدخال فقط: حقل بحد 1.5px بلون
  `muted` (تباين ≥3:1)، وتركيز بحلقة `secondary`، ومختار بحلقة
  داخلية 2px. فاصل «أو» الوحيد بخط شفافية 7% يبدأ عند النص.
  لا خطوط عمودية.
- الزجاجي في الدخول وإنشاء الحساب فقط: لوحة
  `rgba(255,255,255,.72)` مع `blur(18px) saturate(145%)` بلا
  إطار، فوق تدرج أخضر، وبديل شبه معتم حيث لا يُدعم التمويه.
  لا يُعمَّم الزجاجي على بقية الصفحات دون قرار.

## Shapes

- استدارة مستويين + دائري: 12 للعناصر الصغيرة (أزرار، حقول،
  صفوف)، 24 للبطاقات واللوحات والزجاجي، و`9999px` للحبوب
  والدوائر (شارات، مؤشرات خطوات، شريط قوة).
- زوايا مستمرة `corner-shape: squircle` تحسين تدريجي حيث تُدعم،
  و`border-radius` بديل كامل حيث لا تُدعم.

## Motion & Micro-interaction

نعومة آيفون مطبقة (2026-12-21) فوق الحركات الحالية لا بدلها:

- لمس فوري: `touch-action: manipulation`، لا وميض رمادي، والضغط
  يبدأ في 70ms (`scale(.97)` للأزرار).
- spring بتجاوز ~1.5%: `cubic-bezier(.3,1.22,.5,1)` في 0.38s.
- momentum لقوائم الدروس الداخلية، وrubber band عند حواف الصفحة
  والقائمة (لا يُلغى الارتداد الافتراضي).
- كلها transitions قابلة للمقاطعة، لا animations تقفز.
- `prefers-reduced-motion` محترم دائمًا: الحركات تُطفأ، والزر
  الهارب لا يتحرك أصلاً.
- **زر الدخول الهارب** تفصيلة هوية مقصودة: يجري من المؤشر/اللمس
  ما دامت البيانات ناقصة (8 قفزات كحد أقصى، `transform` فقط)،
  ويقف مكانه أول ما تكتمل؛ لوحة المفاتيح وقارئ الشاشة لا يتأثران.
  لا يُحذف ولا يُعمَّم على أزرار أخرى.
- دخول صفحات الحساب: صعود متدرج خفيف واهتزاز عند الخطأ، كما هو.

## Iconography

- مكتبة واحدة: Lucide بصيغة SVG inline، `stroke="currentColor"`
  و`stroke-width="2"` بوزن الخط (العين 22px، الصح 12px، المزايا
  15px). لا مكتبة ثانية ولا أيقونات emoji.
- لا مخلوقات في أي صورة أو تصميم: لا بشر لا حيوانات — أشياء
  ورموز ونص وأشكال مجردة.
- **لا فيديو فيه فتاة أو امرأة في الموقع أبدًا** (قرار عمار
  2026-12-16) — يُفحص كل فيديو درس قبل نشره.

## Components

- **Buttons:** الأساسي `primary` بأبيض عريض، واحد هو الأهم في
  الشاشة؛ الثانوي خلفية `tertiary` ونص `secondary` بلا إطار.
  المعطّل شفافية 0.5.
- **Inputs:** حد واضح 1.5px، زوايا 12، خط جسم 16 (يمنع زوم iOS)،
  تركيز بحلقة خضراء. على الزجاجي: خلفية بيضاء 0.9.
- **Password بريميوم:** تسمية عائمة، عين إظهار Lucide، شريط قوة
  حي أحمر/برتقالي/أخضر، و5 متطلبات فورية بعلامات صح — إرشادية
  لا حاجبة، ومتطلباتها تطابق سياسة الخادم الحالية حرفيًا لا أقوى
  منها. تظهر حيث تُنشأ/تُغيَّر كلمة مرور: التسجيل، الدعوة، إنشاء
  حساب موظف، إعادة تعيين كلمة مرور طالب (نافذة زجاجية لا `prompt`).
- **إنشاء الحساب 3 خطوات:** (1) الاسم والبريد، (2) كلمة المرور
  وحدها، (3) المسار مربعات اختيار كبيرة — عنوان المسار 24 عريض،
  خلفية خضراء فاتحة، والمختار أغمق بحلقة 2px. مؤشر خطوات أعلى
  النموذج: دائرة رقم + خط سفلي 3px للنشطة. لا تُدمج الخطوات ولا
  يُعاد ترتيبها دون قرار عمار.
- **Cards:** بيضاء بلا إطار، زوايا 24، حشوة 32 (16 جوال)، رفع
  خفيف عند التمرير؛ شارة أيقونة 48×48 بخلفية `#E3F5F0`.
- **قائمة الدروس:** صفوف بلا إطار على خلفية فاتحة، النشط
  `tertiary-strong` بحلقة `secondary` داخلية؛ الفيديو كاملاً دون
  قص (`object-fit: contain`).
- **الإدارة:** تبويبات بخلفية `tertiary` والنشط `primary`،
  اختيارات أدوار بحلقة عميقة، وبطاقات نظرة عامة على `tertiary` —
  مدير لا يعرف ما يفعل هو المعيار: تبويبات مسماة بوضوح لا حشر.

## Do's and Don'ts

- Do: التزم بالـtokens فوق؛ أي تغيير هوية يُكتب هنا أولاً بموافقة
  عمار ثم يُطبق في الكود، ويُحدَّث هذا الملف مع أي تغيير متفق عليه.
- Do: تباين WCAG AA للنص العادي (4.5:1)، ولمس ≥48px، وتركيز
  مرئي دائمًا (`outline` ‏3px بلون `secondary`، وفي الليلي
  `#7FE3CF`).
- Don't: تبدّل الشعار أو الأخضر أو Cairo، ولا تستعير هوية مشروع
  آخر، ولا تضف لونًا خارج اللوحة أو رماديًا بينيًا أو حجم خط خامسًا.
- Don't: حدود زخرفية، أو مساحة مشبعة كبيرة بـ`primary`، أو زجاجي
  خارج الدخول/إنشاء الحساب، أو أيقونات emoji أو مكتبة ثانية.
- Don't: فيديو فيه فتاة/امرأة، أو صورة فيها مخلوق، أو حذف الزر
  الهارب، أو تقوية سياسة كلمة المرور من الواجهة.
