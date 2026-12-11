/* POISE Assistant — rule-based chat that answers ONLY from live store data.
   Products come from /products.json, policies from /policies/*, FAQ from
   /pages/faq. Nothing about the store is hardcoded here: on any store the
   theme is installed on, the bot reads that store's own data. When it has
   no certain answer it says so and hands off to the contact channel the
   store owner configured in the section settings. */
(function () {
  if (window.__poiseAssistantInit) return;
  window.__poiseAssistantInit = true;

  function ready(fn) {
    if (document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn, { once: true });
  }

  var ROOT = '[data-ppas-root]';
  var instances = new Map();

  function sectionTarget(event) {
    if (event.target !== document) return event.target;
    var id = event.detail?.sectionId;
    return id ? document.getElementById('shopify-section-' + id) : null;
  }

  function sectionRoots(target) {
    if (!target) return [];
    if (target.matches?.(ROOT)) return [target];
    return Array.from(target.querySelectorAll(ROOT));
  }

  function unmountRoot(root) {
    var dispose = instances.get(root);
    if (!dispose) return;
    instances.delete(root);
    dispose();
  }

  function mountSection(target) {
    instances.forEach(function (_, root) {
      if (!root.isConnected) unmountRoot(root);
    });
    sectionRoots(target).forEach(function (root) {
      if (instances.has(root)) return;
      var dispose = initRoot(root);
      if (dispose) instances.set(root, dispose);
    });
  }

  /* ---------------- live store data ---------------- */
  var REQUEST_TIMEOUT_MS = 3500;
  var POLICY_PATHS = { shipping: 'policies/shipping-policy', returns: 'policies/refund-policy' };

  function pageText(html) {
    try {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      var el = doc.querySelector('main') || doc.body;
      var t = el ? el.textContent : '';
      return t.replace(/\s+/g, ' ').trim();
    } catch (e) { return ''; }
  }

  function contentText(element) {
    if (!element) return '';
    element.querySelectorAll('script, style, template, noscript, iframe, marquee, nav, aside, [hidden], [aria-hidden="true"], .vq-marquee, [data-vq-slot="marquee"], [data-product], [data-product-json]').forEach(function (node) {
      node.remove();
    });
    element.querySelectorAll('p, li, br, h1, h2, h3, h4, h5, h6, tr').forEach(function (block) {
      block.after('\u2028');
    });
    return element.textContent.split('\u2028').map(function (line) {
      return line.replace(/\s+/g, ' ').trim();
    }).filter(Boolean).join('\n');
  }

  function policyText(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    return contentText(doc.querySelector('.shopify-policy__body'));
  }

  async function fetchData(url, read, signal) {
    if (signal?.aborted) throw new Error('Request canceled');
    var controller = new AbortController();
    var rejectRequest;
    var canceled = new Promise(function (_, reject) { rejectRequest = reject; });
    function cancel() {
      rejectRequest(new Error('Request canceled or timed out'));
      controller.abort();
    }
    signal?.addEventListener('abort', cancel, { once: true });
    var timer = setTimeout(cancel, REQUEST_TIMEOUT_MS);
    try {
      return await Promise.race([
        canceled,
        fetch(url, { credentials: 'same-origin', signal: controller.signal }).then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return read(response);
        })
      ]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  /* Shopify's /products.json returns at most 250 products per request, so a
     store with more than 250 products needs several pages. Fetch page by
     page until a page comes back short (or empty); a safety cap of 20 pages
     (5,000 products) stops the loop if a page ever misbehaves. */
  function storefrontUrl(path) {
    var root = window.Shopify?.routes?.root;
    if (root) return root.replace(/\/?$/, '/') + path;
    var url = new URL('/' + path, window.location.origin);
    var lang = new URLSearchParams(window.location.search).get('lang');
    if (lang) url.searchParams.set('lang', lang);
    return url.pathname + url.search;
  }

  function productUrl(p, suffix) {
    return storefrontUrl('products/' + encodeURIComponent(p.handle) + (suffix || ''));
  }

  function feedPrice(value) {
    // Storefront product JSON uses numeric cents or decimal strings.
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value / 100;
    return typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : null;
  }

  function mapProduct(p) {
    var variants = Array.isArray(p.variants) ? p.variants.filter(Boolean) : [];
    var offered = variants.filter(function (v) { return v.available === true; });
    var explicit = typeof p.available === 'boolean';
    var available = explicit ? p.available : offered.length > 0;
    var options = Array.isArray(p.options) ? p.options : [];
    var index = options.findIndex(function (option) {
      return /\bsize\b|مقاس|قياس/i.test(typeof option === 'string' ? option : option?.name || '');
    });
    if (index < 0 && !options.length) index = 0;

    var price = null, sizes = [];
    if (available && offered.length) {
      var priced = offered.find(function (v) { return feedPrice(v.price) !== null; });
      if (priced) price = feedPrice(priced.price);
      offered.forEach(function (v) {
        if (index < 0 || (price !== null && feedPrice(v.price) !== price)) return;
        var size = v['option' + (index + 1)] || v.options?.[index];
        if (typeof size === 'string' && size && size !== 'Default Title' && !sizes.includes(size)) sizes.push(size);
      });
    } else if (available && !variants.some(function (v) { return typeof v.available === 'boolean'; })) {
      // A product-only feed confirms the price and status but has no size-level stock.
      price = feedPrice(p.price);
    }

    return {
      noriOptions: noriOptions(p),
      title: p.title || '', handle: p.handle || '',
      price: price, available: available, sizes: sizes,
      tags: Array.isArray(p.tags) ? p.tags.join(' ') : (typeof p.tags === 'string' ? p.tags : ''),
      material: p.material || p.composition,
      description: p.body_html || p.description || p.descriptionHtml
    };
  }

  function createSources(cfg) {
    var data = { products: [], shipping: '', returns: '', faq: '' };
    var ready = new Set();
    var pending = new Map();
    var nextPage = 1;

    async function loadCatalog(signal) {
      while (nextPage <= 20) {
        var page = await fetchData(storefrontUrl('products.json?limit=250&page=' + nextPage), function (response) {
          return response.json();
        }, signal);
        if (signal?.aborted || !Array.isArray(page.products)) throw new Error('Invalid catalog page');
        data.products.push(...page.products.filter(function (p) { return p && typeof p === 'object'; }).map(function (raw) {
          var mapped = mapProduct(raw);
          if (!mapped.material && cfg && cfg.pageMaterial && cfg.pageMaterial.handle === mapped.handle) {
            mapped.material = cfg.pageMaterial.material;
          }
          return mapped;
        }));
        nextPage++;
        if (page.products.length < 250) break;
      }
    }

    async function loadText(key, signal) {
      var policy = POLICY_PATHS[key];
      var html = await fetchData(storefrontUrl(policy || 'pages/faq'), function (response) {
        return response.text();
      }, signal);
      var text = (policy ? policyText : pageText)(html);
      if (signal?.aborted || !text) throw new Error('Source content unavailable');
      data[key] = text;
    }

    function load(key, signal) {
      if (ready.has(key) || signal?.aborted) return Promise.resolve();
      var existing = pending.get(key);
      if (existing && !existing.signal?.aborted) return existing.promise;
      var request = { signal: signal };
      request.promise = (key === 'products' ? loadCatalog(signal) : loadText(key, signal))
        .then(function () { if (!signal?.aborted) ready.add(key); })
        .catch(function () { /* Keep successful pages and let the next question retry. */ })
        .finally(function () { if (pending.get(key) === request) pending.delete(key); });
      pending.set(key, request);
      return request.promise;
    }

    return { data: data, load: load, isReady: function (key) { return ready.has(key); } };
  }

  /* ---------------- helpers ---------------- */
  function norm(s) { return (s || '').toLowerCase().replace(/[؟?!.,،:;()"'`]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function isArabic(s) { return /[\u0600-\u06FF]/.test(s || ''); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function words(s) {
    return norm(s).split(' ').filter(function (w) { return w.length > 2; });
  }
  function sentences(text) {
    return String(text || '').split(/\n+|(?<=[.!?؟])\s+/).map(function (s) { return s.trim(); })
      .filter(function (s) { return s.length > 3; });
  }
  function activeCurrency(cfg) {
    return window.Shopify?.currency?.active || cfg.currency;
  }

  function money(n, cfg) {
    var currency = activeCurrency(cfg);
    if (!Number.isFinite(n) || !currency) return '';
    return new Intl.NumberFormat('en', { style: 'currency', currency: currency }).format(n);
  }

  function needsMarketPrice(cfg) {
    return Boolean(cfg.currency && activeCurrency(cfg) !== cfg.currency);
  }

  async function marketProduct(p, cfg, signal) {
    if (!needsMarketPrice(cfg)) return p;
    // The Ajax Product API supplies presentment prices for the active market.
    try {
      var data = await fetchData(productUrl(p, '.js'), function (response) { return response.json(); }, signal);
      if (data.handle === p.handle) return mapProduct(data);
    } catch (_) { /* no confirmed market quote */ }
    return Object.assign({}, p, { price: null, available: null, sizes: [] });
  }

  /* ---------------- intents ---------------- */
  var INTENTS = [
    { key: 'shipping', priority: 6, words: ['shipping', 'delivery', 'deliver', 'ship', 'shipping policy', 'شحن', 'توصيل', 'شحنة', 'شحنه', 'توصل', 'ديليفري'] },
    { key: 'returns', priority: 6, words: ['return', 'returns', 'refund', 'refunds', 'exchange', 'exchanges', 'return window', 'استرجاع', 'استرجع', 'ارجاع', 'ارجع', 'استبدال', 'استبدل', 'مرتجع', 'ترجيع', 'برجع'] },
    { key: 'material', priority: 6, words: ['material', 'materials', 'fabric', 'composition', 'made of', 'made from', 'خامة', 'خامات', 'قماش', 'نسيج', 'مصنوع من', 'مصنوعة من', 'معمول من', 'معمولة من'] },
    { key: 'sizes', priority: 4, words: ['size', 'sizes', 'sizing', 'size chart', 'مقاس', 'مقاسات', 'سايز', 'مقاسك', 'مقاساته', 'مقاساتها'] },
    { key: 'price', priority: 1, words: ['price', 'cost', 'how much', 'expensive', 'سعر', 'بكام', 'بكم', 'اسعار', 'ثمن', 'فلوس'] },
    { key: 'contact', priority: 4, words: ['contact', 'whatsapp', 'email', 'call', 'reach', 'تواصل', 'اتصل', 'واتساب', 'واتس', 'ايميل', 'بريد', 'كلم'] },
    { key: 'greeting', priority: -20, words: ['hello', 'hi', 'hey', 'good morning', 'good afternoon', 'morning', 'afternoon', 'سلام', 'سلام عليكم', 'اهلا', 'هاي', 'مرحبا', 'صباح الخير', 'مساء الخير'] },
    { key: 'thanks', priority: -21, words: ['thank', 'thanks', 'thank you', 'great', 'nice', 'شكرا', 'ممتاز', 'جميل'] }
  ];

  function arabicForms(text) {
    return text.replace(/[\u0610-\u061a\u0640\u064b-\u065f\u0670]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي');
  }

  function tokens(text) {
    var plain = arabicForms(String(text || '').normalize('NFKC').toLowerCase());
    return (plain.match(/[\p{L}\p{N}]+/gu) || []).map(function (word) {
      // Keep the word intact except for the Arabic definite article and its attached preposition.
      return word.replace(/^(?:[وفبكل]?ال|لل)(?=[\u0621-\u064a]{3})/, '');
    });
  }

  function hasPhrase(padded, phrase) {
    return padded.includes(' ' + tokens(phrase).join(' ') + ' ');
  }

  function detectIntent(q) {
    var padded = ' ' + tokens(q).join(' ') + ' ';
    var best = null, bestScore = -Infinity;
    INTENTS.forEach(function (intent) {
      var hits = intent.words.filter(function (word) { return hasPhrase(padded, word); });
      if (!hits.length) return;
      var longest = Math.max.apply(null, hits.map(function (word) { return tokens(word).length; }));
      var score = hits.length * 2 + longest * 2 + intent.priority;
      if (score > bestScore) { best = intent.key; bestScore = score; }
    });
    return best;
  }

  var SYNONYMS = [
    { ar: ['هودي', 'هوديز'], en: 'hoodie' },
    { ar: ['اوبسيديان', 'اوبسديان', 'اوبسيدين'], en: 'obsidian' },
    { ar: ['تيشيرت', 'تيشرت', 'تشيرت'], en: 'tee t-shirt shirt' },
    { ar: ['حذاء', 'شوز', 'جزمه', 'جزمة', 'سنيكر'], en: 'shoe sneaker footwear' },
    { ar: ['جاكيت', 'معطف', 'جاكت'], en: 'jacket coat outerwear' },
    { ar: ['بنطلون'], en: 'pants trousers' },
    { ar: ['فستان'], en: 'dress' }
  ];

  function expandQuery(q) {
    var words = tokens(q);
    var padded = ' ' + words.join(' ') + ' ';
    SYNONYMS.forEach(function (entry) {
      if (entry.ar.some(function (word) { return hasPhrase(padded, word); })) words.push(...tokens(entry.en));
    });
    return new Set(words.filter(function (word) { return word.length > 2; }));
  }

  function findProduct(q, data) {
    var query = expandQuery(q);
    var best = null, bestScore = 0;
    data.products.forEach(function (p) {
      var title = new Set(tokens(p.title));
      var tags = new Set(tokens(p.tags));
      var score = 0;
      query.forEach(function (word) {
        if (title.has(word)) score += 2;
        else if (tags.has(word)) score += 1;
      });
      if (score > bestScore) { bestScore = score; best = p; }
      else if (score === bestScore) best = null;
    });
    return best;
  }

  function returnWindow(text) {
    var days = '[0-9٠-٩۰-۹]+\\s*(?:[-–]\\s*)?(?:(?:business\\s+)?days?\\b|[أا]?يام|يوم)';
    var enReturn = '\\b(?:returns?|returned|returning|exchanges?|exchanged)\\b';
    var arReturn = '(?:استرجاع|[إا]رجاع|[إا]عادة|استبدال|مرتجع)';
    var windows = [
      new RegExp(days + '\\s+(?:return|exchange)\\s+(?:window|policy|period)\\b', 'i'),
      new RegExp(enReturn + '.{0,65}(?:\\bwithin|\\bup to|\\bwindow[:,]?|\\bperiod[:,]?)\\s+' + days, 'i'),
      new RegExp('(?:\\bwithin|\\byou have|\\bup to)\\s+' + days + '.{0,65}\\b(?:to|for)\\s+(?:(?:request|start|initiate|make)\\s+(?:a\\s+)?|an?\\s+)?' + enReturn, 'i'),
      new RegExp(arReturn + '.{0,45}(?:خلال|في غضون|لمدة|مدتها|[:：])\\s*' + days),
      new RegExp('(?:خلال|لديك|أمامك|امامك|في غضون)\\s*' + days + '.{0,55}(?:(?:لطلب|لإجراء)\\s+(?:ال)?' + arReturn + '|لاسترجاع|لإرجاع|للاسترجاع|للاستبدال)')
    ];
    return sentences(text).find(function (sentence) {
      return sentence.split(/[,;،؛]/).some(function (clause) {
        if (/\brefunds?\b.{0,35}\b(?:processed?|issued?|credited)\b|معالج.{0,20}(?:رد|استرداد|إرجاع)\s+المبلغ/i.test(clause)) return false;
        return windows.some(function (pattern) { return pattern.test(clause); });
      });
    }) || '';
  }

  function policyReply(key, ar, data) {
    var text = data[key];
    var label, excerpt, missing;
    if (key === 'shipping') {
      label = ar ? 'سياسة الشحن' : 'Shipping policy';
      excerpt = text;
      missing = ar ? 'مقدرتش أتأكد من تفاصيل الشحن من السياسة الحالية.' : 'I couldn’t confirm shipping details from the current policy.';
    } else {
      label = ar ? 'سياسة الاسترجاع' : 'Return policy';
      excerpt = returnWindow(text);
      missing = ar ? 'مقدرتش أتأكد من مهلة الاسترجاع من السياسة الحالية.' : 'I couldn’t confirm the return window from the current policy.';
    }
    return esc(excerpt || missing) + '\n<a href="' + esc(storefrontUrl(POLICY_PATHS[key])) + '">' + esc(label) + '</a>';
  }

  /* ---------------- answers (null = no certain answer) ---------------- */
  function answerIntent(key, q, cfg, data) {
    var ar = isArabic(q) || cfg.locale === 'ar';
    if (key === 'greeting') return cfg.greeting;
    if (key === 'thanks') return ar ? 'العفو — أي سؤال تاني أنا موجود.' : 'You’re welcome — I’m here if you need anything else.';
    if (key === 'contact') return null; // handoff only
    if (key === 'sizes') {
      var p = findProduct(q, data);
      if (p && p.sizes.length) {
        var label = ar ? 'المقاسات المتاحة لـ ' : 'Available sizes for ';
        return label + p.title + ': ' + p.sizes.join(', ') + '.';
      }
      var all = [];
      data.products.forEach(function (pr) {
        pr.sizes.forEach(function (s) { if (all.indexOf(s) === -1) all.push(s); });
      });
      if (all.length) return (ar ? 'المقاسات المتاحة في المتجر: ' : 'Sizes available in the store: ') + all.join(', ') + '.';
      return null;
    }
    if (key === 'price') {
      if (!needsMarketPrice(cfg) && data.products.length) {
        var prices = data.products.map(function (x) { return x.price; }).filter(function (x) { return x != null; });
        if (prices.length) {
          var min = Math.min.apply(null, prices), max = Math.max.apply(null, prices);
          return (ar ? 'أسعار المنتجات من ' : 'Product prices range from ') + money(min, cfg) +
            (ar ? ' لـ ' : ' to ') + money(max, cfg) + '.';
        }
      }
      return null;
    }
    return null;
  }

  function productLink(p) {
    return '<a href="' + esc(productUrl(p)) + '">' + esc(p.title) + '</a>';
  }

  function materialReply(p, ar) {
    var doc = new DOMParser();
    var declared = typeof p.material === 'string' ? contentText(doc.parseFromString(p.material, 'text/html').body) : '';
    var description = typeof p.description === 'string' ? contentText(doc.parseFromString(p.description, 'text/html').body) : '';
    var careOrAccessory = /\b(?:sold\s+separately|do\s+not\s+(?:wash|iron|bleach|tumble)|dry\s+clean\s+only|tote|dust\s+bag|garment\s+bag)\b|(?:يباع\s+منفرد|لا\s+تقم|تنظيف\s+جاف\s+فقط|شنطة|حقيبة\s+قماش)/i;
    var pctOrConstruct = /(?:[0-9٠-٩۰-۹]+\s*%|\b(?:crafted|cut|woven|knit|knitted|made|tailored|spun|organic|heavyweight|full[- ]grain|virgin|merino|combed|brushed)\b|(?:مصنوع|مصنوعة|منسوج|محبوك|عضوي|ثقيل|طبيعي|خالص))/i;
    var evidence = declared || sentences(description).find(function (line) {
      var plain = arabicForms(line.normalize('NFKC'));
      var label = /(?:^(?:materials?|fabric|composition)|^(?:الخامة|خامة|التركيب))\s*[:：]\s*\S/i;
      if (label.test(plain)) return true;
      if (careOrAccessory.test(plain)) return false;
      var weight = /[0-9٠-٩۰-۹]+(?:[.,٫][0-9٠-٩۰-۹]+)?\s*(?:gsm\b|g\s*\/\s*m\s*2\b|(?:جرام|غرام|جم|غ)\s*(?:\/|لكل)\s*(?:متر\s+مربع|م\s*2))/i;
      if (weight.test(plain)) return true;
      var fabric = /^(?:cotton|fleece|polyester|wool|linen|denim|silk|jersey|nylon|elastane|viscose|rayon|bamboo|leather|suede|nubuck|calfskin|ripstop|قطن(?:ي|ية)?|فليس|صوف(?:ي|ية)?|كتان|دنيم|جينز|حرير|بوليستر|بوليستير|جيرسي|نايلون|ليكرا|فيسكوز|جلد|شمواه)$/i;
      var lineTokens = tokens(plain);
      var leadMatch = lineTokens.slice(0, 6).some(function (word) { return fabric.test(word); });
      var anyMatch = lineTokens.some(function (word) { return fabric.test(word); });
      return leadMatch || (anyMatch && pctOrConstruct.test(plain));
    });
    var text = evidence
      ? (ar ? 'الخامة: ' : 'Material: ') + evidence
      : (ar ? 'الخامة مش مذكورة في بيانات المنتج المتاحة.' : 'The available product details don’t specify the material.');
    return productLink(p) + ' — ' + esc(text);
  }

  function productLine(p, cfg, ar) {
    var avail = p.available === null
      ? (ar ? 'التوفر غير مؤكد' : 'Availability not confirmed')
      : p.available ? (ar ? 'متاح' : 'In stock') : (ar ? 'غير متاح حاليًا' : 'Currently unavailable');
    var price = money(p.price, cfg);
    return productLink(p) + ' — ' +
      (price ? esc(price) + ' · ' : '') + avail +
      (p.sizes.length ? ' · ' + (ar ? 'مقاسات: ' : 'Sizes: ') + esc(p.sizes.join(', ')) : '');
  }

  function answerFaq(q, cfg, data) {
    var qw = words(q);
    if (!qw.length || !data.faq) return null;
    var best = null, bestScore = 0;
    sentences(data.faq).forEach(function (s) {
      var ls = norm(s), score = 0;
      qw.forEach(function (w) { if (ls.indexOf(w) !== -1) score++; });
      if (score > bestScore) { bestScore = score; best = s; }
    });
    return bestScore >= 2 ? best : null;
  }

  function contactLine(cfg, ar) {
    return ar ? 'تقدر تتواصل معانا من هنا:' : 'You can reach us here:';
  }

  /* Kord Studio: exact product color/size matching from storefront data. */
  var noriColors = {
    red:['red','أحمر','حمراء'], white:['white','أبيض','بيضاء'], black:['black','noir','obsidian','أسود','سوداء'],
    blue:['blue','أزرق','زرقاء'], navy:['navy','كحلي','كحلية'], green:['green','forest pine','أخضر','خضراء'],
    gray:['gray','grey','concrete melange','رمادي','رمادية','رصاصي'], brown:['brown','بني','بنية'], beige:['beige','بيج'],
    cream:['cream','ivory','كريمي','عاجي'], pink:['pink','وردي','زهري'], purple:['purple','violet','بنفسجي'],
    yellow:['yellow','أصفر','صفراء'], orange:['orange','برتقالي'], olive:['olive','زيتوني'], burgundy:['burgundy','عنابي','نبيتي']
  };
  var noriKinds = {
    hoodie:['hoodie','hoodies','hooded sweatshirt','هودي','هوديز','هوديات'],
    shirt:['shirt','shirts','tee','tees','t shirt','t shirts','تيشيرت','تيشرت','تشيرت','تي شيرت','تي شرت','قميص','قمصان'],
    footwear:['shoe','shoes','sneaker','sneakers','footwear','حذاء','احذية','شوز','جزمة','سنيكر'],
    jacket:['jacket','jackets','coat','coats','outerwear','جاكيت','معطف','جاكت'],
    pants:['pant','pants','trouser','trousers','بنطلون'],dress:['dress','dresses','فستان'],bag:['bag','bags','حقيبة','شنطة']
  };
  function noriPadded(text) { return ' ' + tokens(text).join(' ') + ' '; }
  function noriClass(text, map) {
    var padded=noriPadded(text);
    return Object.keys(map).filter(function(key){return map[key].some(function(word){return hasPhrase(padded,word);});});
  }
  function noriDigits(text) { return String(text||'').replace(/[٠-٩۰-۹]/g,function(n){return String(n.charCodeAt(0)&15);}); }
  function noriSize(text) {
    var size=tokens(noriDigits(text)).join(' ');
    var aliases={'extra small':'xs','small':'s','medium':'m','large':'l','extra large':'xl', 'double extra large':'2xl','extra extra large':'2xl','xxl':'2xl','xxxl':'3xl','صغير':'s','سمول':'s','متوسط':'m','ميديم':'m','كبير':'l','لارج':'l','اكس لارج':'xl'};
    return aliases[size]||size;
  }
  function noriQuerySize(q, hasCategory) {
    var raw=arabicForms(noriDigits(q)).normalize('NFKC').toLowerCase();
    var size='(?:(?:us|uk|eu)\\s*)?(?:[0-9]{1,3}(?:[.,][0-9])?|[2-9]xl|x{1,5}l|xs|s|m|l|(?:double extra|extra extra|extra)\\s+(?:small|large)|small|medium|large|اكس لارج|صغير|متوسط|كبير|سمول|ميديم|لارج)';
    var labeled=raw.match(new RegExp('(?:^|[^\\p{L}\\p{N}])(?:size|(?:ال)?مقاس|سايز)\\s*[:#-]?\\s*('+size+')(?=$|[^\\p{L}\\p{N}])','u'));
    if(labeled)return noriSize(labeled[1].replace(',','.'));
    var end=hasCategory&&raw.match(new RegExp('(?:^|\\s)([2-9]xl|x{1,5}l|xs|s|m|l)\\s*[?!؟.]*$','u'));
    return end?noriSize(end[1]):'';
  }
  function noriOptions(raw) {
    var opts=Array.isArray(raw.options)?raw.options:[];
    var labels=opts.map(function(o){return noriPadded(typeof o==='string'?o:o?.name);});
    function index(re){return labels.findIndex(function(label){return re.test(label);});}
    var c=index(/\bcolou?r\b|لون|الوان/),s=index(/\bsize\b|مقاس|قياس/);
    var titleColors=noriClass(raw.title,noriColors), rawVariants=Array.isArray(raw.variants)?raw.variants:[];
    function value(v,i){return i<0?'':(v['option'+(i+1)]??v.options?.[i]??'');}
    return {kinds:noriClass([raw.product_type||raw.type||'',raw.title].join(' '),noriKinds),titleColors:titleColors,
      variants:rawVariants.filter(Boolean).map(function(v){var color=value(v,c),size=value(v,s);return {colors:c>=0?noriClass(color,noriColors):titleColors,size:noriSize(size),sizeLabel:size,price:feedPrice(v.price),available:v.available===true};})};
  }
  function noriConstraint(q) {
    var kinds=noriClass(q,noriKinds),colors=noriClass(q,noriColors),size=noriQuerySize(q,kinds.length>0||colors.length>0);
    return {kinds:kinds,colors:colors,size:size,active:colors.length>0||!!size};
  }
  function noriMatchingVariants(p,color,size) {
    return (p.noriOptions?.variants||[]).filter(function(v){return v.available&&(!color||v.colors.includes(color))&&(!size||size===v.size);});
  }
  function noriColorExists(p,color) {
    var opts=p.noriOptions;
    return opts?.variants?.length?opts.variants.some(v=>v.colors.includes(color)):opts?.titleColors?.includes(color);
  }
  function noriExactLine(p,variants,cfg,ar) {
    var same=variants.every(function(v){return v.price===variants[0].price;});
    var sizes=[...new Set(variants.map(function(v){return v.sizeLabel;}).filter(Boolean))];
    return productLine(Object.assign({},p,{available:true,price:same?variants[0].price:null,sizes:sizes}),cfg,ar);
  }
  async function noriQualifiedReply(q,req,cfg,sources,signal,ar,intent) {
    var data=sources.data;
    if(req.colors.length>1||req.kinds.length>1)return {text:ar?'حدد لون واحد ونوع قطعة واحد عشان أقدر أشيّك على الموجود.':'Tell me one color and one product type so I can check what is available.'};
    if(!sources.isReady('products'))return {text:ar?'مقدرتش أتأكد من الكتالوج دلوقتي. جرّب تاني بعد شوية.':'I couldn’t verify the catalog right now. Please try again in a moment.'};
    var color=req.colors[0]||'',kind=req.kinds[0]||'';
    var pool=kind?data.products.filter(p=>p.noriOptions?.kinds?.includes(kind)):data.products;
    var base=findProduct(q,{products:pool});
    var skip=new Set(tokens(noriColors[color]?.join(' ')||'').concat(tokens(noriKinds[kind]?.join(' ')||'')));
    var words=tokens(q),named=base&&tokens(base.title).some(w=>w.length>2&&!skip.has(w)&&words.includes(w));
    var candidates=named?[base]:pool;
    var exact=candidates.map(p=>({p:p,variants:noriMatchingVariants(p,color,req.size)})).filter(hit=>hit.variants.length),lines=[];
    for(var hit of exact.slice(0,3)){
      var market=await marketProduct(hit.p,cfg,signal),available=noriMatchingVariants(market,color,req.size);
      if(market.available===true&&available.length)lines.push(intent==='material'?materialReply(market,ar):noriExactLine(market,available,cfg,ar));
    }
    if(lines.length)return {html:lines.join('<br>')};
    if(exact.length)return {text:ar?'مقدرتش أأكد توفر الاختيار ده في بلدك دلوقتي.':'I couldn’t confirm availability for that selection in your market.'};
    var missingColor=color&&!candidates.some(p=>noriColorExists(p,color));
    var message=missingColor?(ar?'مفيش منتج بهذا اللون ضمن الاختيار اللي طلبته.':'There is no matching product in that color.'):
      req.size?(ar?'مفيش قطعة متاحة بالمقاس ده ضمن الاختيار اللي طلبته.':'There is no matching product in stock in that size.'):
      (ar?'اللون اللي طلبته مش متاح حاليًا.':'That color is currently out of stock.');
    var alt=[];
    for(var item of (kind?pool:candidates)){
      if(alt.length>=3)break;
      if(item.available!==true||!noriMatchingVariants(item,'','').length)continue;
      var other=await marketProduct(item,cfg,signal);
      if(other.available===true&&noriMatchingVariants(other,'','').length)alt.push(productLink(other));
    }
    return {html:esc(message)+(alt.length?'<br>'+esc(ar?'بدائل متاحة (لون أو مقاس مختلف):':'Available alternatives (different color or size):')+'<br>'+alt.join('<br>'):'')};
  }

  async function answer(q, cfg, sources, signal) {
    var data = sources.data;
    var intent = detectIntent(q);
    var ar = isArabic(q) || cfg.locale === 'ar';
    if (intent === 'contact') return { html: esc(contactLine(cfg, ar)), handoff: true, handoffMessage: '' };
    var qualifiers = noriConstraint(q);
    if ((intent === 'greeting' || intent === 'thanks') && !qualifiers.active) return { html: esc(answerIntent(intent, q, cfg, data)) };
    if (intent === 'shipping' || intent === 'returns') {
      await sources.load(intent, signal);
      return { html: policyReply(intent, ar, data) };
    }

    var catalog = sources.load('products', signal);
    if (qualifiers.active && (!intent || ['price','sizes','material','greeting','thanks'].includes(intent))) {
      await catalog;
      return noriQualifiedReply(q, qualifiers, cfg, sources, signal, ar, intent);
    }
    var faqLoad;
    if (!intent) {
      faqLoad = sources.load('faq', signal);
      await Promise.race([catalog, faqLoad]);
      var earlyFaq = answerFaq(q, cfg, data);
      if (earlyFaq && !findProduct(q, data)) return { html: esc(earlyFaq) };
    }
    await catalog;
    var product = findProduct(q, data);
    if (intent === 'material') return product ? { html: materialReply(product, ar) } : { handoff: true };
    if (product && (intent === 'price' || intent === 'sizes' || !intent)) {
      return { html: productLine(await marketProduct(product, cfg, signal), cfg, ar) };
    }
    if (intent) {
      var a = answerIntent(intent, q, cfg, data);
      if (a) return { html: esc(a) };
      if (intent === 'price' && needsMarketPrice(cfg) && data.products.length) {
        var sample = await Promise.all(data.products.slice(0, 8).map(function (item) {
          return marketProduct(item, cfg, signal);
        }));
        var mPrices = sample.map(function (x) { return x.price; }).filter(function (x) { return x != null; });
        if (mPrices.length) {
          var mMin = Math.min.apply(null, mPrices), mMax = Math.max.apply(null, mPrices);
          var rangeMsg = (ar ? 'أسعار المنتجات من ' : 'Product prices range from ') + money(mMin, cfg) +
            (ar ? ' لـ ' : ' to ') + money(mMax, cfg) + '.';
          return { html: esc(rangeMsg) };
        }
      }
    }
    if (product) return { html: productLine(await marketProduct(product, cfg, signal), cfg, ar) };
    await (faqLoad || sources.load('faq', signal));
    var faq = answerFaq(q, cfg, data);
    if (faq) return { html: esc(faq) };
    return { handoff: true };
  }

  /* ---------------- NORI face (living avatar) ----------------
     Drives the full NORI rig installed in the Liquid: each face SVG carries
     its parts as [data-nori-part="..."] hooks. Everything is animated with
     SVG transform/opacity attributes (the stylesheet sets no transforms on
     the rig's internal groups). The pupils and the whole head follow the
     visitor's pointer, the face blinks, and its mood changes with the
     conversation — listening while the visitor types, speaking while it
     answers, happy right after an answer. */
  var FACE_MOODS = ['neutral', 'happy', 'thinking', 'listening', 'speaking', 'sleepy', 'surprised'];
  var MOUTH_SMILE = 'M-21.2 0 Q0 15 21.2 0';
  var MOUTH_OPEN = 'M-23 0 Q0 2.4 23 0 Q13.8 21.2 0 21.2 Q-13.8 21.2 -23 0Z';
  var MOUTH_SHINE = 'M-12.9 12.3 Q0 15.2 12.9 12.3 Q0 20.2 -12.9 12.3Z';
  var MOUTH_WIDE = 'M-11 0 Q0 -6.4 11 0 Q6.6 20 0 20 Q-6.6 20 -11 0Z';
  function part(root, name) { return root.querySelector('[data-nori-part="' + name + '"]'); }

  function cacheFaces(root) {
    return Array.from(root.querySelectorAll('[data-ppas-face]')).map(function (svg) {
      var p = function (n) { return part(svg, n); };
      return {
        head: p('head'), features: p('features'), crown: p('crown'),
        foreheadOrb: p('foreheadOrb'), chinLight: p('chinLight'),
        leftFin: p('leftFin'), rightFin: p('rightFin'), satellite: p('satellite'),
        pupilL: p('pupilL'), pupilR: p('pupilR'),
        lidL: p('lidL'), lidR: p('lidR'),
        closedL: p('closedL'), closedR: p('closedR'),
        blushL: p('blushL'), blushR: p('blushR'),
        browL: p('browL'), browR: p('browR'),
        browPathL: p('browPathL'), browPathR: p('browPathR'),
        mouthFill: p('mouthFill'), mouthShine: p('mouthShine'), mouthLine: p('mouthLine'),
        x: 0, y: 0, blinkAt: Date.now() + 1800 + Math.random() * 2200
      };
    });
  }

  function setAttr(el, name, value) { if (el) el.setAttribute(name, value); }

  function setMouth(s, kind) {
    if (kind === 'open') {
      setAttr(s.mouthFill, 'd', MOUTH_OPEN); setAttr(s.mouthFill, 'opacity', '1');
      setAttr(s.mouthShine, 'd', MOUTH_SHINE); setAttr(s.mouthShine, 'opacity', '.85');
      setAttr(s.mouthLine, 'opacity', '0');
    } else if (kind === 'wide') {
      setAttr(s.mouthFill, 'd', MOUTH_WIDE); setAttr(s.mouthFill, 'opacity', '1');
      setAttr(s.mouthShine, 'opacity', '0');
      setAttr(s.mouthLine, 'opacity', '0');
    } else {
      setAttr(s.mouthFill, 'opacity', '0');
      setAttr(s.mouthShine, 'opacity', '0');
      setAttr(s.mouthLine, 'd', MOUTH_SMILE); setAttr(s.mouthLine, 'opacity', '1');
    }
  }

  function setBlush(s, v) { setAttr(s.blushL, 'opacity', v); setAttr(s.blushR, 'opacity', v); }

  function setBrows(s, dy, arch) {
    setAttr(s.browL, 'transform', 'translate(196 ' + (158 + dy) + ')');
    setAttr(s.browR, 'transform', 'translate(324 ' + (158 + dy) + ')');
    if (arch != null) {
      setAttr(s.browPathL, 'd', 'M-27 2 Q0 ' + (-13 + arch) + ' 26 1');
      setAttr(s.browPathR, 'd', 'M-26 1 Q0 ' + (-13 + arch) + ' 27 2');
    }
  }

  function setLids(s, open) {
    var t = 'scale(1 ' + open + ')';
    setAttr(s.lidL, 'transform', t); setAttr(s.lidR, 'transform', t);
    var c = open < 0.5 ? '1' : '0';
    setAttr(s.closedL, 'opacity', c); setAttr(s.closedR, 'opacity', c);
  }

  function applyMood(s, mood) {
    // restore the neutral baseline first, then layer the mood on top
    setBlush(s, '.55'); setMouth(s, 'closed'); setBrows(s, 0, 0); setLids(s, 1);
    if (mood === 'happy') { setBlush(s, '1'); setMouth(s, 'open'); }
    else if (mood === 'speaking') { setMouth(s, 'open'); }
    else if (mood === 'thinking') { setBrows(s, -6, -5); setBlush(s, '.32'); }
    else if (mood === 'listening') { setBrows(s, -3, 2); setBlush(s, '.45'); }
    else if (mood === 'sleepy') { setLids(s, .12); setBrows(s, 4, -2); }
    else if (mood === 'surprised') { setBrows(s, -8, 5); setMouth(s, 'wide'); setBlush(s, '.65'); }
  }

  function initFaces(root, signal, listen) {
    var faceStates = cacheFaces(root);
    var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    var faceTimer = null, talkTimer = null, talkOpen = false;
    var faceMoodNow = 'neutral';
    var frame = 0;

    function faceMood(mood, ms) {
      if (reduced.matches) return;
      if (FACE_MOODS.indexOf(mood) === -1) mood = 'neutral';
      if (talkTimer) { clearInterval(talkTimer); talkTimer = null; }
      if (faceTimer) { clearTimeout(faceTimer); faceTimer = null; }
      faceMoodNow = mood;
      talkOpen = false;
      faceStates.forEach(function (s) { applyMood(s, mood); });
      if (mood === 'speaking') {
        talkOpen = true; // first interval tick closes the mouth, so it alternates from open
        talkTimer = setInterval(function () {
          if (reduced.matches) return;
          talkOpen = !talkOpen;
          faceStates.forEach(function (s) { setMouth(s, talkOpen ? 'open' : 'closed'); });
        }, 170);
      }
      if (ms) faceTimer = setTimeout(function () { faceMood('neutral'); }, ms);
    }

    function startMotion() {
      if (!faceStates.length) return;
      var pointer = { x: 0, y: 0, inside: false };
      var wakeUntil = 0;
      var launcherEl = root.querySelector('.ppas-launcher');
      function isOpen() { return root.classList.contains('ppas-root--open'); }
      function requestTick() {
        if (!frame && !reduced.matches && !document.hidden && (isOpen() || Date.now() < wakeUntil)) {
          frame = requestAnimationFrame(tick);
        }
      }
      listen(window, 'pointermove', function (e) {
        pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
        pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
        pointer.inside = true;
        if (isOpen()) {
          requestTick();
        } else if (launcherEl) {
          var r = launcherEl.getBoundingClientRect();
          if (r.width && Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) < 160) {
            wakeUntil = Date.now() + 1800;
            requestTick();
          }
        }
      }, { passive: true });
      if (launcherEl) {
        listen(launcherEl, 'focus', function () {
          wakeUntil = Date.now() + 1800;
          requestTick();
        });
      }
      function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
      function tick() {
        frame = 0;
        if (reduced.matches || document.hidden) return;
        var now = Date.now();
        var openNow = isOpen();
        if (!openNow && now >= wakeUntil) return;
        var tx = pointer.inside ? pointer.x : Math.sin(now / 2600) * 0.35;
        var ty = pointer.inside ? pointer.y : Math.cos(now / 3200) * 0.25;
        var gazeY = faceMoodNow === 'thinking' ? -8 : 0;
        var leanX = faceMoodNow === 'listening' ? 6 : 0;
        var activeFaces = openNow ? faceStates : faceStates.slice(0, 1);
        activeFaces.forEach(function (s) {
          s.x += (tx - s.x) * 0.1;
          s.y += (ty - s.y) * 0.1;
          var px = clamp(s.x * 11, -13, 13).toFixed(2);
          var py = clamp(s.y * 9 + gazeY, -12, 12).toFixed(2);
          setAttr(s.pupilL, 'transform', 'translate(' + px + ' ' + py + ')');
          setAttr(s.pupilR, 'transform', 'translate(' + px + ' ' + py + ')');
          var hx = (s.x * 12 + leanX).toFixed(2), hy = (s.y * 9).toFixed(2);
          var rot = (s.x * 5).toFixed(2);
          setAttr(s.head, 'transform', 'translate(' + hx + ' ' + hy + ') rotate(' + rot + ' 260 218)');
          setAttr(s.features, 'transform', 'translate(' + (s.x * 8).toFixed(2) + ' ' + (s.y * 5).toFixed(2) + ')');
          setAttr(s.crown, 'transform', 'translate(' + (260 + s.x * 6).toFixed(2) + ' ' + (98 + s.y * 3).toFixed(2) + ') rotate(' + (s.x * 4).toFixed(2) + ')');
          setAttr(s.foreheadOrb, 'transform', 'translate(' + (260 + s.x * 10).toFixed(2) + ' ' + (132 + s.y * 4).toFixed(2) + ')');
          setAttr(s.chinLight, 'transform', 'translate(' + (260 + s.x * 10).toFixed(2) + ' ' + (327 + s.y * 3).toFixed(2) + ')');
          setAttr(s.leftFin, 'transform', 'rotate(' + (s.x * 6).toFixed(2) + ' 150 150)');
          setAttr(s.rightFin, 'transform', 'rotate(' + (s.x * 6).toFixed(2) + ' 375 150)');
          setAttr(s.satellite, 'transform', 'translate(' + (s.x * 18).toFixed(2) + ' ' + (s.y * 6).toFixed(2) + ')');
          if (now > s.blinkAt) {
            setLids(s, .08);
            s.blinkTimer = setTimeout(function () {
              s.blinkTimer = null;
              if (!reduced.matches) setLids(s, faceMoodNow === 'sleepy' ? .12 : 1);
            }, 180);
            s.blinkAt = now + 2600 + Math.random() * 3200;
          }
        });
        if (openNow || Date.now() < wakeUntil) {
          frame = requestAnimationFrame(tick);
        }
      }

      function syncMotion() {
        if (reduced.matches || document.hidden) {
          cancelAnimationFrame(frame);
          frame = 0;
        } else if (!frame && (isOpen() || Date.now() < wakeUntil)) {
          faceMood('neutral');
          frame = requestAnimationFrame(tick);
        }
      }
      listen(reduced, 'change', syncMotion);
      listen(document, 'visibilitychange', syncMotion);
      faceMood._wake = function (ms) {
        wakeUntil = Math.max(wakeUntil, Date.now() + (ms || 1800));
        requestTick();
      };
      syncMotion();
    }

    function stopMotion() {
      cancelAnimationFrame(frame);
      frame = 0;
      clearTimeout(faceTimer);
      clearInterval(talkTimer);
      faceTimer = talkTimer = null;
      faceStates.forEach(function (face) { clearTimeout(face.blinkTimer); });
    }
    signal.addEventListener('abort', stopMotion, { once: true });
    startMotion();
    return faceMood;
  }

  /* ---------------- one chat root ---------------- */
  function initRoot(root) {
    var cfg;
    try { cfg = JSON.parse(root.querySelector('[data-ppas-config]').textContent); }
    catch (e) { return; }
    var panel = root.querySelector('[data-ppas-panel]');
    var messages = root.querySelector('[data-ppas-messages]');
    var form = root.querySelector('[data-ppas-form]');
    var input = root.querySelector('[data-ppas-input]');
    var launcher = root.querySelector('.ppas-launcher');
    var toggles = root.querySelectorAll('[data-ppas-toggle]');
    var chips = root.querySelectorAll('[data-ppas-chip]');
    if (!panel || !messages || !form || !input || !launcher) return;
    var lifetime = new AbortController();
    function listen(target, type, handler, options) {
      target.addEventListener(type, handler, Object.assign({ signal: lifetime.signal }, options));
    }
    var faceMood = initFaces(root, lifetime.signal, listen);
    initCelestial(root, lifetime.signal, listen);
    var opened = false, greeted = false;
    var sources = createSources(cfg);
    var conversation = null;
    var pendingReplies = new Set();
    var openLabel = launcher.getAttribute('aria-label');
    var closeLabel = launcher.getAttribute('data-ppas-close-label') || (cfg.locale === 'ar' ? 'اقفل المساعد' : 'Close the assistant');

    /* ---------------- free pointer drag & persistence ---------------- */
    var POS_KEY = 'poise-assistant-pos';
    var DRAG_THRESHOLD = 6;
    var EDGE = 12;
    var PANEL_GAP = 14;
    var STUDIO_GAP = 14;
    var studio = document.querySelector('.vq-studio-fab');
    var dock = document.querySelector('[data-vq-mobile-dock], .vq-mobile-dock');
    var tryMeButton = document.getElementById('tm-fab');
    var dockClearance = 0;
    var tryMeClearance = 0;
    var placed = false;
    var savedPos = null;
    var drag = null;
    var suppressClick = false;
    var suppressTimer = null;

    function updateBottomClearance() {
      var dockRect = dock && dock.getBoundingClientRect();
      dockClearance = dockRect && dockRect.height
        ? dockRect.height + Math.max(0, window.innerHeight - dockRect.bottom) + EDGE
        : 0;

      if (!dockClearance) {
        tryMeClearance = 0;
      } else if (tryMeButton) {
        // On product pages the Try Me launcher is replaced by the in-buy-box
        // button ([data-vq-try-me]), so the floating launcher is hidden and
        // must not reserve clearance for it.
        if (document.querySelector('[data-vq-try-me]')) {
          tryMeClearance = 0;
        } else {
          var buttonRect = tryMeButton.getBoundingClientRect();
          // Try Me hides its launcher while chat is open. Keep its last clearance.
          if (buttonRect.height) tryMeClearance = window.innerHeight - buttonRect.top + EDGE;
        }
      }
      root.style.setProperty('--ppas-bottom-clearance', Math.max(dockClearance, tryMeClearance) + 'px');
    }

    function getBounds() {
      var vv = window.visualViewport;
      var vw = vv ? vv.width : window.innerWidth;
      var vh = vv ? vv.height : window.innerHeight;
      var left = vv ? vv.offsetLeft : 0;
      var top = vv ? vv.offsetTop : 0;
      var cs = getComputedStyle(root);
      return {
        left: left + Math.max(EDGE, parseFloat(cs.scrollMarginLeft) || 0),
        right: left + vw - Math.max(EDGE, parseFloat(cs.scrollMarginRight) || 0),
        top: top + Math.max(EDGE, parseFloat(cs.scrollMarginTop) || 0),
        bottom: Math.min(
          top + vh - Math.max(EDGE, parseFloat(cs.scrollMarginBottom) || 0),
          window.innerHeight - dockClearance
        ),
        height: vh
      };
    }

    function clamp(n, min, max) {
      return Math.min(Math.max(min, n), Math.max(min, max));
    }

    function studioObstacle(bounds) {
      if (!studio || !studio.isConnected) studio = document.querySelector('.vq-studio-fab');
      if (!studio) return null;
      var r = studio.getBoundingClientRect();
      var cs = getComputedStyle(studio);
      if (!r.width || !r.height || cs.visibility !== 'visible' || cs.display === 'none') return null;
      var obstacle = { left: r.left - STUDIO_GAP, right: r.right + STUDIO_GAP,
        top: r.top - STUDIO_GAP, bottom: r.bottom + STUDIO_GAP };
      return obstacle.right > bounds.left && obstacle.left < bounds.right &&
        obstacle.bottom > bounds.top && obstacle.top < bounds.bottom ? obstacle : null;
    }

    function overlapsStudio(p, width, height, obstacle) {
      return obstacle && p.x + width > obstacle.left + .05 && p.x < obstacle.right - .05 &&
        p.y + height > obstacle.top + .05 && p.y < obstacle.bottom - .05;
    }

    function placeNear(x, y, width, height, bounds, obstacle) {
      function within(xx, yy) {
        return { x: clamp(xx, bounds.left, bounds.right - width),
          y: clamp(yy, bounds.top, bounds.bottom - height) };
      }
      var original = within(x, y);
      if (!overlapsStudio(original, width, height, obstacle)) return original;
      return [within(obstacle.left - width, original.y), within(obstacle.right, original.y),
        within(original.x, obstacle.top - height), within(original.x, obstacle.bottom)]
        .filter(function (p) { return !overlapsStudio(p, width, height, obstacle); })
        .sort(function (a, b) {
          return Math.hypot(a.x - original.x, a.y - original.y) - Math.hypot(b.x - original.x, b.y - original.y);
        })[0] || original;
    }

    function clampPos(x, y) {
      var bounds = getBounds();
      var rect = root.getBoundingClientRect();
      bounds.bottom = Math.min(bounds.bottom, window.innerHeight - tryMeClearance);
      return placeNear(x, y, rect.width, rect.height, bounds, studioObstacle(bounds));
    }

    function syncPanelPlacement() {
      if (!opened) return;
      var bounds = getBounds();
      var rect = root.getBoundingClientRect();
      var narrow = window.innerWidth <= 640;
      var availableWidth = Math.max(0, bounds.right - bounds.left);
      var width = narrow ? availableWidth : Math.min(360, availableWidth);
      var alignX = getComputedStyle(root).direction === 'rtl' ? rect.left : rect.right - width;
      var x = narrow ? bounds.left : clamp(alignX, bounds.left, bounds.right - width);
      var usableHeight = Math.max(0, bounds.bottom - bounds.top);
      var compact = usableHeight < 400;
      var preferredHeight = compact ? usableHeight : Math.min(narrow ? 480 : 520, bounds.height * (narrow ? 0.68 : 0.7));
      var aboveBottom = Math.min(bounds.bottom, rect.top - PANEL_GAP);
      var belowTop = Math.max(bounds.top, rect.bottom + PANEL_GAP);
      var above = Math.max(0, aboveBottom - bounds.top);
      var below = Math.max(0, bounds.bottom - belowTop);
      var opensAbove = above >= preferredHeight || above >= below;
      var height = Math.min(preferredHeight, opensAbove ? above : below);
      var y = opensAbove ? aboveBottom - height : belowTop;

      // Use the visible area rather than splitting it around the launcher when space is tight.
      if (compact || height < Math.min(200, preferredHeight)) {
        height = Math.min(preferredHeight, usableHeight);
        y = clamp(y, bounds.top, bounds.bottom - height);
      }

      var obstacle = studioObstacle(bounds);
      var safe = placeNear(x, y, width, height, bounds, obstacle);
      if (overlapsStudio(safe, width, height, obstacle)) {
        var topRoom = Math.max(0, obstacle.top - bounds.top);
        var bottomRoom = Math.max(0, bounds.bottom - obstacle.bottom);
        var goAbove = topRoom >= bottomRoom;
        var room = goAbove ? topRoom : bottomRoom;
        if (room > 0) {
          height = Math.min(height, room);
          usableHeight = Math.min(usableHeight, room);
          compact = usableHeight < 400;
          safe.y = goAbove ? clamp(y, bounds.top, obstacle.top - height) :
            clamp(y, obstacle.bottom, bounds.bottom - height);
        }
      }
      x = safe.x;
      y = safe.y;

      var willResize = panel.style.getPropertyValue('--ppas-panel-width') !== width + 'px' ||
        panel.style.getPropertyValue('--ppas-panel-height') !== height + 'px';
      var wasAtLatest = willResize && messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 24;
      panel.classList.toggle('ppas-panel--compact', compact);
      panel.classList.toggle('ppas-panel--minimal', usableHeight < 270);
      panel.style.setProperty('--ppas-panel-left', x + 'px');
      panel.style.setProperty('--ppas-panel-top', y + 'px');
      panel.style.setProperty('--ppas-panel-width', width + 'px');
      panel.style.setProperty('--ppas-panel-height', height + 'px');
      if (wasAtLatest) scrollDown();
    }

    function applyPos(x, y) {
      var res = clampPos(x, y);
      placed = true;
      root.classList.add('ppas-root--placed');
      root.style.left = res.x + 'px';
      root.style.top = res.y + 'px';
      syncPanelPlacement();
      return res;
    }

    function savePos(x, y) {
      savedPos = { x: Math.round(x), y: Math.round(y) };
      try {
        var dir = getComputedStyle(root).direction;
        var oppositeX = Math.round(window.innerWidth - root.getBoundingClientRect().width - savedPos.x);
        localStorage.setItem(POS_KEY, JSON.stringify(Object.assign({ dir: dir, oppositeX: oppositeX }, savedPos)));
      } catch (e) {}
    }

    function restorePos() {
      try {
        var raw = localStorage.getItem(POS_KEY);
        if (!raw) return;
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed.x === 'number' && typeof parsed.y === 'number' && isFinite(parsed.x) && isFinite(parsed.y)) {
          var dir = getComputedStyle(root).direction;
          // Older records stored a physical left coordinate in the default LTR layout.
          var savedDir = parsed.dir === 'rtl' ? 'rtl' : 'ltr';
          var mirrored = Number.isFinite(parsed.oppositeX)
            ? parsed.oppositeX : window.innerWidth - root.getBoundingClientRect().width - parsed.x;
          savedPos = { x: dir === savedDir ? parsed.x : mirrored, y: parsed.y };
          applyPos(savedPos.x, savedPos.y);
        }
      } catch (e) {}
    }

    function keepInViewport() {
      updateBottomClearance();
      if (!savedPos && !(drag && drag.moved)) {
        if (placed) {
          root.classList.remove('ppas-root--placed');
          root.style.removeProperty('left');
          root.style.removeProperty('top');
          placed = false;
        }
        var defaultRect = root.getBoundingClientRect();
        var bounds = getBounds();
        if (overlapsStudio({ x: defaultRect.left, y: defaultRect.top }, defaultRect.width,
          defaultRect.height, studioObstacle(bounds))) {
          applyPos(defaultRect.left, defaultRect.top);
        } else {
          syncPanelPlacement();
        }
        return;
      }
      var rect = root.getBoundingClientRect();
      var tx = savedPos && !opened ? savedPos.x : rect.left;
      var ty = savedPos && !opened ? savedPos.y : rect.top;
      applyPos(tx, ty);
    }

    if (launcher) {
      listen(launcher, 'pointerdown', function (e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        var rect = root.getBoundingClientRect();
        drag = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origLeft: rect.left,
          origTop: rect.top,
          moved: false
        };
        try { launcher.setPointerCapture(e.pointerId); } catch (err) {}
      });

      listen(launcher, 'pointermove', function (e) {
        if (!drag || e.pointerId !== drag.id) return;
        var dx = e.clientX - drag.startX;
        var dy = e.clientY - drag.startY;
        if (!drag.moved) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          drag.moved = true;
          root.classList.add('ppas-root--dragging');
        }
        if (e.cancelable) e.preventDefault();
        applyPos(drag.origLeft + dx, drag.origTop + dy);
      });

      function endDrag(e) {
        if (!drag || e.pointerId !== drag.id) return;
        var wasMoved = drag.moved;
        var pid = drag.id;
        drag = null;
        root.classList.remove('ppas-root--dragging');
        try {
          if (launcher.hasPointerCapture && launcher.hasPointerCapture(pid)) {
            launcher.releasePointerCapture(pid);
          }
        } catch (err) {}
        if (wasMoved) {
          suppressClick = true;
          if (suppressTimer) clearTimeout(suppressTimer);
          suppressTimer = setTimeout(function () { suppressClick = false; }, 350);
          var rect = root.getBoundingClientRect();
          var clamped = applyPos(rect.left, rect.top);
          savePos(clamped.x, clamped.y);
        }
      }

      listen(launcher, 'pointerup', endDrag);
      listen(launcher, 'pointercancel', endDrag);
    }

    updateBottomClearance();
    restorePos();
    keepInViewport();
    listen(window, 'load', keepInViewport);
    listen(window, 'resize', keepInViewport, { passive: true });
    listen(window, 'orientationchange', keepInViewport);
    if (window.visualViewport) {
      listen(window.visualViewport, 'resize', keepInViewport, { passive: true });
      listen(window.visualViewport, 'scroll', keepInViewport, { passive: true });
    }
    if ('ResizeObserver' in window) {
      var placementObserver = new ResizeObserver(function () {
        if (!lifetime.signal.aborted) keepInViewport();
      });
      if (dock) placementObserver.observe(dock);
      if (tryMeButton) placementObserver.observe(tryMeButton);
      if (studio) placementObserver.observe(studio);
    }

    function setOpen(open, restoreFocus) {
      var prevRect = placed ? root.getBoundingClientRect() : null;
      opened = open;
      if (open) conversation = new AbortController();
      else cancelReplies();
      panel.hidden = !open;
      root.classList.toggle('ppas-root--open', open);
      launcher.setAttribute('aria-expanded', open ? 'true' : 'false');
      launcher.setAttribute('aria-label', open ? closeLabel : openLabel);
      if (placed && prevRect) {
        if (open) {
          var nextRect = root.getBoundingClientRect();
          applyPos(
            prevRect.left + (prevRect.width - nextRect.width) / 2,
            prevRect.top + (prevRect.height - nextRect.height) / 2
          );
        } else if (savedPos) {
          applyPos(savedPos.x, savedPos.y);
        } else {
          keepInViewport();
        }
      } else {
        keepInViewport();
      }
      faceMood(open ? 'happy' : 'neutral', open ? 1600 : 0);
      if (open && faceMood._wake) faceMood._wake(2500);
      if (open) {
        if (!greeted) {
          greeted = true;
          addBot(cfg.greeting);
        }
        input.focus();
      } else if (restoreFocus !== false) {
        launcher.focus({ preventScroll: true });
      }
    }
    toggles.forEach(function (t) {
      listen(t, 'click', function (e) {
        if (t === launcher && suppressClick) {
          suppressClick = false;
          if (suppressTimer) { clearTimeout(suppressTimer); suppressTimer = null; }
          e.preventDefault();
          return;
        }
        setOpen(!opened);
      });
    });
    listen(document, 'click', function (e) {
      if (opened && e.target.closest?.('[data-vq-drawer-open="vq-studio-drawer"]')) setOpen(false, false);
    }, { capture: true });
    listen(document, 'keydown', function (e) {
      if (e.key === 'Escape' && opened) setOpen(false);
    });

    function scrollDown() { messages.scrollTop = messages.scrollHeight; }
    function addMsg(html, who, isHtml) {
      var d = document.createElement('div');
      d.className = 'ppas-msg ppas-msg--' + who;
      if (isHtml) d.innerHTML = html; else d.textContent = html;
      messages.appendChild(d);
      scrollDown();
      return d;
    }
    function addBot(text) { return addMsg(text, 'bot', false); }
    function addBotHtml(html) { return addMsg(html, 'bot', true); }
    function addHandoff(message) {
      var wrap = document.createElement('div');
      wrap.className = 'ppas-handoff';
      var links = [];
      if (cfg.showWhatsapp && cfg.whatsapp) {
        links.push('<a href="https://wa.me/' + esc(String(cfg.whatsapp).replace(/\D/g, '')) + '" target="_blank" rel="noopener">WhatsApp</a>');
      }
      if (cfg.showEmail && cfg.contactEmail) {
        links.push('<a href="mailto:' + esc(cfg.contactEmail) + '">' + esc(cfg.contactEmail) + '</a>');
      }
      links.push('<a class="ppas-handoff--ghost" href="' + esc(cfg.contactUrl || '/pages/contact') + '">' +
        (/^ar(?:-|$)/i.test(cfg.locale || '') ? 'صفحة التواصل' : 'Contact page') + '</a>');
      wrap.innerHTML = links.join('');
      var d = document.createElement('div');
      d.className = 'ppas-msg ppas-msg--bot';
      var text = (message === undefined) ? cfg.fallback : message;
      if (text) d.appendChild(document.createTextNode(text));
      d.appendChild(wrap);
      messages.appendChild(d);
      scrollDown();
    }
    function showTyping() {
      var d = document.createElement('div');
      d.className = 'ppas-msg ppas-msg--bot ppas-msg--typing';
      d.setAttribute('aria-hidden', 'true');
      d.innerHTML = '<i></i><i></i><i></i>';
      messages.appendChild(d);
      scrollDown();
      return d;
    }

    function cancelReplies() {
      conversation?.abort();
      conversation = null;
      pendingReplies.forEach(function (reply) {
        clearTimeout(reply.timer);
        reply.typing.remove();
        reply.question.remove();
      });
      pendingReplies.clear();
    }

    function queueReply(q, resolve) {
      if (!opened || !conversation) return;
      var signal = conversation.signal;
      var reply = { question: addMsg(q, 'user', false), typing: showTyping(), timer: null };
      pendingReplies.add(reply);
      faceMood('speaking');
      reply.timer = setTimeout(async function () {
        var res;
        try { res = await resolve(signal); }
        catch (_) { res = { handoff: true }; }
        if (signal.aborted) return;

        pendingReplies.delete(reply);
        reply.typing.remove();
        if (res.html) addBotHtml(res.html);
        else if (res.text) addBot(res.text);
        if (res.handoff || (!res.html && !res.text)) addHandoff(res.handoffMessage);
        if (!pendingReplies.size) faceMood('happy', 1500);
      }, 450);
    }

    listen(input, 'input', function () {
      if (opened && input.value.trim()) faceMood('listening');
    });

    listen(form, 'submit', function (e) {
      e.preventDefault();
      var q = input.value.trim();
      if (!opened || !q) return;
      input.value = '';
      queueReply(q, function (signal) { return answer(q, cfg, sources, signal); });
    });

    chips.forEach(function (chip) {
      listen(chip, 'click', function () {
        var key = chip.getAttribute('data-ppas-chip');
        var q = chip.textContent.trim();
        queueReply(q, async function (signal) {
          if (key === 'contact') {
            return { text: contactLine(cfg, isArabic(q) || cfg.locale === 'ar'), handoff: true, handoffMessage: '' };
          }
          if (POLICY_PATHS[key]) {
            await sources.load(key, signal);
            return { html: policyReply(key, cfg.locale === 'ar', sources.data) };
          }
          await sources.load('products', signal);
          return { text: answerIntent(key, q, cfg, sources.data) };
        });
      });
    });

    return function dispose() {
      if (opened) setOpen(false, false);
      else cancelReplies();
      lifetime.abort();
      placementObserver?.disconnect();
      clearTimeout(suppressTimer);
      if (drag && launcher.hasPointerCapture(drag.id)) launcher.releasePointerCapture(drag.id);
      drag = null;
      root.classList.remove('ppas-root--dragging');
    };
  }

  /* NORI Celestial: pointer motion for the layered SVG in this theme. */
  function initCelestial(root, signal, listen) {
    var frame = 0, previous = 0;
    var cursor = null;
    var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    var faces = Array.from(root.querySelectorAll('svg[data-ppas-face]')).map(function (svg) {
      var head = part(svg, 'head');
      var left = part(svg, 'pupilL');
      var right = part(svg, 'pupilR');
      if (!head || !left || !right) return null;
      return { svg: svg, head: head, pupils: [left, right], x: 0, y: 0 };
    }).filter(Boolean);
    if (!faces.length) return;

    function queue() {
      if (!frame && !reduced.matches && !document.hidden && root.classList.contains('ppas-root--open')) {
        frame = requestAnimationFrame(draw);
      }
    }
    function stopMotion() {
      cancelAnimationFrame(frame);
      frame = previous = 0;
    }
    function draw(now) {
      frame = 0;
      if (reduced.matches) return;
      var smoothing = 1 - Math.exp(-Math.min(previous ? now - previous : 16, 32) / 65);
      previous = now;
      var moving = false;
      faces.forEach(function (face) {
        if (!face.svg.isConnected) return;
        var r = face.svg.getBoundingClientRect();
        if (!r.width || !r.height) return;
        var dx = cursor ? cursor.x - (r.left + r.width / 2) : 0;
        var dy = cursor ? cursor.y - (r.top + r.height / 2) : 0;
        var distance = Math.max(48, Math.min(r.width, r.height) * 0.75, Math.hypot(dx, dy));
        var x = dx / distance, y = dy / distance;
        face.x += (x - face.x) * smoothing;
        face.y += (y - face.y) * smoothing;
        if (Math.abs(x - face.x) + Math.abs(y - face.y) > 0.002) moving = true;
        else { face.x = x; face.y = y; }
        var fmt = function (n) { return n.toFixed(2); };
        face.head.setAttribute('transform', 'translate(' + fmt(face.x * 23) + ' ' + fmt(face.y * 15) + ') rotate(' + fmt(face.x * 9) + ' 260 218)');
        var gaze = 'translate(' + fmt(face.x * 15) + ' ' + fmt(face.y * 13) + ')';
        face.pupils.forEach(function (pupil) { pupil.setAttribute('transform', gaze); });
      });
      if (moving) queue();
      else previous = 0;
    }
    function move(e) {
      if (e.pointerType === 'touch') return;
      cursor = { x: e.clientX, y: e.clientY };
      queue();
    }
    function reset() { cursor = null; queue(); }

    listen(window, 'pointermove', move, { passive: true, capture: true });
    listen(window, 'pointerout', function (e) { if (!e.relatedTarget) reset(); }, { passive: true, capture: true });
    listen(window, 'blur', reset);
    listen(window, 'resize', queue, { passive: true });
    listen(window, 'scroll', queue, { passive: true, capture: true });
    listen(reduced, 'change', function () {
      if (reduced.matches) stopMotion();
      else queue();
    });
    signal.addEventListener('abort', stopMotion, { once: true });
    queue();
  }

  ready(function () {
    mountSection(document);
    document.addEventListener('shopify:section:load', function (event) {
      mountSection(sectionTarget(event));
    });
    document.addEventListener('shopify:section:unload', function (event) {
      sectionRoots(sectionTarget(event)).forEach(unmountRoot);
    });
  });
})();
