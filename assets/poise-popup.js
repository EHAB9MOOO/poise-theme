/* POISE Popup — منطق الظهور (ملف معزول، vanilla JS).
   القواعد (من الدراسة):
   - مغلق افتراضيًا من الـ Liquid (show_popup) — الملف ده مش بيشتغل أصلًا لو المفتاح مقفول.
   - لا يظهر أبدًا في أول 10 ثواني، ولا في السلة ولا في الدفع.
   - ديسكتوب: نية خروج (exit-intent) أو سكرول 60% أو بعد التأخير — أول واحد يكسب.
   - موبايل: بعد التأخير أو سكرول 60% (مفيش نية خروج على اللمس).
   - مرة واحدة كل N يوم (افتراضي 30) — localStorage.
   - إغلاق: زر ×، "لا، شكرًا"، ضغطة على الخلفية، زر Escape.
   - بعد الاشتراك الناجح: يظهر مرة واحدة برسالة النجاح، وبعدها يتقفل 30 يوم. */
(function () {
  'use strict';

  var overlay = document.querySelector('[data-ppop-overlay]');
  if (!overlay) return;

  var card = overlay.querySelector('[data-ppop-card]');
  var configEl = document.querySelector('[data-ppop-config]');
  var config = { delaySeconds: 45, showEveryDays: 30, showEveryVisit: false, copyHint: 'انسخ الكود', copiedHint: 'تم النسخ ✓', scrollPercent: 60 };
  try {
    if (configEl) config = Object.assign(config, JSON.parse(configEl.textContent));
  } catch (e) { /* إعدادات افتراضية */ }

  var LS_KEY = 'poise-popup-last-shown';
  var SS_KEY = 'poise-popup-subscribed';
  var MIN_DELAY_SECONDS = 10;

  var path = window.location.pathname || '';
  if (
    path.indexOf('/cart') === 0 ||
    path.indexOf('/checkouts') === 0 ||
    path.indexOf('/checkout') === 0
  ) {
    return;
  }

  var opened = false;
  var armed = false;

  function daysSince(timestamp) {
    return (Date.now() - timestamp) / 86400000;
  }

  function shouldShow() {
    if (config.showEveryVisit) return true;
    try {
      var last = window.localStorage.getItem(LS_KEY);
      if (!last) return true;
      return daysSince(parseInt(last, 10)) >= config.showEveryDays;
    } catch (e) {
      return true;
    }
  }

  function markShown() {
    try {
      window.localStorage.setItem(LS_KEY, String(Date.now()));
    } catch (e) { /* تجاهل — هيظهر تاني بس */ }
  }

  function open() {
    if (opened) return;
    opened = true;
    disarm();
    overlay.hidden = false;
    requestAnimationFrame(function () {
      overlay.classList.add('is-open');
    });
    markShown();
  }

  function close() {
    overlay.classList.remove('is-open');
    window.setTimeout(function () {
      overlay.hidden = true;
    }, 300);
  }

  function arm() {
    if (armed) return;
    armed = true;

    var delayMs = Math.max(config.delaySeconds, MIN_DELAY_SECONDS) * 1000;
    var timer = window.setTimeout(open, delayMs);

    function onScroll() {
      var doc = document.documentElement;
      var total = doc.scrollHeight - doc.clientHeight;
      if (total > 0 && window.scrollY / total >= config.scrollPercent / 100) {
        open();
      }
    }

    function onExitIntent(event) {
      if (window.innerWidth <= 640) return;
      if (!event.relatedTarget && event.clientY <= 8) {
        open();
      }
    }

    function disarmAll() {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onScroll, { passive: true });
      document.removeEventListener('mouseout', onExitIntent);
    }
    disarm = disarmAll;

    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('mouseout', onExitIntent);
  }

  var disarm = function () {};

  /* إغلاق */
  overlay.addEventListener('click', function (event) {
    if (event.target === overlay) close();
  });
  overlay.querySelectorAll('[data-ppop-close]').forEach(function (el) {
    el.addEventListener('click', close);
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && opened) close();
  });

  /* نسخ كود الخصم */
  var codeBtn = overlay.querySelector('[data-ppop-code]');
  if (codeBtn) {
    codeBtn.addEventListener('click', function () {
      var code = codeBtn.getAttribute('data-ppop-code') || '';
      var hint = codeBtn.querySelector('[data-ppop-code-hint]');
      function done() {
        if (hint) {
          hint.textContent = config.copiedHint || 'تم النسخ ✓';
          window.setTimeout(function () {
            hint.textContent = config.copyHint || 'انسخ الكود';
          }, 2000);
        }
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(done, done);
      } else {
        done();
      }
    });
  }

  /* بعد الاشتراك: الصفحة بترجع، والـ Liquid بيرندر رسالة النجاح — نظهرها مرة واحدة */
  var form = overlay.querySelector('.ppop-form');
  if (form) {
    form.addEventListener('submit', function () {
      try {
        window.sessionStorage.setItem(SS_KEY, '1');
      } catch (e) { /* تجاهل */ }
    });
  }

  try {
    if (window.sessionStorage.getItem(SS_KEY)) {
      window.sessionStorage.removeItem(SS_KEY);
      open();
      return;
    }
  } catch (e) { /* تجاهل */ }

  if (!shouldShow()) return;
  arm();
})();