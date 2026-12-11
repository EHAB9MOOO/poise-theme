(() => {
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  let activeDrawer = null;
  let lastTrigger = null;

  function isFocusTarget(el) {
    return el instanceof HTMLElement && el.isConnected && !el.matches(':disabled') &&
      !el.closest('[hidden], [inert]') && el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility === 'visible';
  }

  function trapFocus(e) {
    if (!activeDrawer || e.key !== 'Tab') return;
    const nodes = Array.from(activeDrawer.querySelectorAll(FOCUSABLE)).filter(isFocusTarget);
    if (!nodes.length) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (!nodes.includes(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function openDrawer(id, triggerEl) {
    const el = document.getElementById(id);
    if (!el) return;
    if (activeDrawer && activeDrawer !== el) closeDrawer();
    lastTrigger = triggerEl || document.activeElement;
    activeDrawer = el;
    el.hidden = false;
    document.body.style.overflow = 'hidden';
    if (triggerEl && triggerEl.hasAttribute('aria-expanded')) {
      triggerEl.setAttribute('aria-expanded', 'true');
    }
    const elastic = el.querySelector('[data-vq-elastic-search]');
    if (elastic) {
      elastic.classList.remove('is-active');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (activeDrawer === el) elastic.classList.add('is-active');
        });
      });
    }
    const focusTarget = [...el.querySelectorAll('input[type="search"]'),
      ...el.querySelectorAll('button[data-vq-drawer-close]'), ...el.querySelectorAll(FOCUSABLE)].find(isFocusTarget);
    focusTarget?.focus({ preventScroll: true });
  }

  function closeDrawer() {
    if (!activeDrawer) return;
    const elastic = activeDrawer.querySelector('[data-vq-elastic-search]');
    if (elastic) elastic.classList.remove('is-active');
    activeDrawer.hidden = true;
    document.body.style.overflow = '';
    if (lastTrigger && lastTrigger.hasAttribute('aria-expanded')) {
      lastTrigger.setAttribute('aria-expanded', 'false');
    }
    const closingId = activeDrawer.id;
    const trigger = lastTrigger;
    const candidates = [trigger, trigger?.id ? document.getElementById(trigger.id) : null];
    if (trigger?.hasAttribute('data-vq-dock-bag')) {
      candidates.push(document.querySelector('[data-vq-dock-bag]'));
    }
    candidates.push(...Array.from(document.querySelectorAll('[data-vq-drawer-open]'))
      .filter((button) => button.dataset.vqDrawerOpen === closingId));
    activeDrawer = null;
    lastTrigger = null;
    candidates.find(isFocusTarget)?.focus({ preventScroll: true });
  }

  window.VeltriqUI = { openDrawer, closeDrawer };

  document.addEventListener('click', (e) => {
    const openBtn = e.target.closest('[data-vq-drawer-open]');
    if (openBtn) {
      e.preventDefault();
      openDrawer(openBtn.dataset.vqDrawerOpen, openBtn);
      return;
    }

    if (e.target.closest('[data-vq-drawer-close]')) {
      closeDrawer();
      return;
    }

    const scrollBtn = e.target.closest('[data-vq-scroll-top]');
    if (scrollBtn) {
      window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      return;
    }

    const quickAdd = e.target.closest('[data-vq-quick-add]');
    if (quickAdd && window.VeltriqCart) {
      e.preventDefault();
      const variantId = Number(quickAdd.dataset.vqQuickAdd);
      quickAdd.disabled = true;
      quickAdd.classList.add('is-loading');
      window.VeltriqCart.add([{ id: variantId, quantity: 1 }], { openDrawer: true, trigger: quickAdd })
        .catch(() => { })
        .finally(() => {
          quickAdd.disabled = false;
          quickAdd.classList.remove('is-loading');
        });
    }

    // Close open header dropdowns when clicking outside
    document.querySelectorAll('[data-vq-header-dropdown][open]').forEach((details) => {
      if (!details.contains(e.target)) details.removeAttribute('open');
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (activeDrawer) closeDrawer();
      document.querySelectorAll('[data-vq-header-dropdown][open]').forEach((d) => d.removeAttribute('open'));
    } else if (e.key === 'Tab') {
      trapFocus(e);
    }
  });

  // Light / Dark color mode controller
  const COLOR_MODE_KEY = 'poise-color-mode';
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  const defaultThemeColor = themeColorMeta ? themeColorMeta.getAttribute('content') : '#F5F0E8';

  function applyColorMode(mode, persist) {
    const isDark = mode === 'dark';
    const nextMode = isDark ? 'dark' : 'light';
    document.documentElement.dataset.colorMode = nextMode;
    document.querySelectorAll('[data-vq-color-mode-toggle]').forEach((input) => {
      input.checked = isDark;
      input.setAttribute('aria-checked', String(isDark));
    });
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', isDark ? '#11100F' : defaultThemeColor);
    }
    if (persist) {
      try {
        localStorage.setItem(COLOR_MODE_KEY, nextMode);
      } catch (e) { }
    }
  }

  const initialColorMode = document.documentElement.dataset.colorMode === 'dark' ? 'dark' : 'light';
  applyColorMode(initialColorMode, false);

  document.addEventListener('change', (e) => {
    const modeToggle = e.target.closest('[data-vq-color-mode-toggle]');
    if (modeToggle) {
      applyColorMode(modeToggle.checked ? 'dark' : 'light', true);
      return;
    }

    const locSelect = e.target.closest('[data-vq-localization-select]');
    if (locSelect && locSelect.form) {
      locSelect.form.submit();
    }
  });

  // Sync sticky header height & mega-menu anchor without scroll layout thrashing
  let hdrRaf = 0;
  const updateHeaderHeight = () => {
    hdrRaf = 0;
    const hdr = document.querySelector('[data-vq-header]');
    if (hdr) {
      const rect = hdr.getBoundingClientRect();
      document.documentElement.style.setProperty('--header-height', `${Math.round(rect.height)}px`);
      document.documentElement.style.setProperty('--vq-mega-top', `${Math.max(0, Math.round(rect.bottom))}px`);
    }
  };
  const scheduleHeaderSync = () => {
    if (!hdrRaf) hdrRaf = requestAnimationFrame(updateHeaderHeight);
  };
  updateHeaderHeight();
  const hdrEl = document.querySelector('[data-vq-header]');
  if (hdrEl && 'ResizeObserver' in window) {
    new ResizeObserver(scheduleHeaderSync).observe(hdrEl);
  }
  window.addEventListener('resize', scheduleHeaderSync, { passive: true });
  window.addEventListener('scroll', () => {
    if (document.querySelector('[data-vq-header-dropdown][open]')) scheduleHeaderSync();
  }, { passive: true });

  document.querySelectorAll('[data-vq-header-dropdown]').forEach((details) => {
    details.addEventListener('toggle', () => {
      if (!details.open) return;
      updateHeaderHeight();
      document.querySelectorAll('[data-vq-header-dropdown][open]').forEach((other) => {
        if (other !== details) other.removeAttribute('open');
      });
    });
  });

  // Live Swatch Image Swap + Quick-View Couture Drawer
  const qvCache = new Map();
  const escHtml = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  async function openQuickView(url, triggerEl) {
    const drawer = document.getElementById('vq-quick-view-drawer');
    const body = drawer?.querySelector('[data-vq-qv-body]');
    const panel = drawer?.querySelector('.vq-drawer__panel');
    if (!drawer || !body) {
      window.location.href = url;
      return;
    }

    openDrawer('vq-quick-view-drawer', triggerEl);
    panel?.classList.add('is-updating');

    try {
      let parsed = qvCache.get(url);
      if (!parsed) {
        const res = await fetch(url);
        if (!res.ok) throw new Error('Quick view unavailable');
        const html = await res.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const title = doc.querySelector('.vq-pdp__title')?.textContent?.trim() || '';
        const vendor = doc.querySelector('.vq-pdp__vendor')?.textContent?.trim() || '';
        const img = doc.querySelector('.vq-pdp__slide img')?.getAttribute('src') || '';
        const vJsonRaw = doc.querySelector('[data-vq-variants-json]')?.textContent || '[]';
        const variants = JSON.parse(vJsonRaw);
        if (!title || !variants.length) throw new Error('Invalid product markup');
        parsed = { title, vendor, img, variants, url };
        qvCache.set(url, parsed);
      }

      const strings = window.Veltriq?.strings || {};
      const firstAvail = parsed.variants.find((v) => v.available) || parsed.variants[0];

      body.innerHTML = `
        <div class="vq-qv">
          <div class="vq-qv__media">
            <img src="${escHtml(parsed.img)}" alt="${escHtml(parsed.title)}" width="640" height="800">
          </div>
          <div class="vq-qv__meta">
            ${parsed.vendor ? `<p class="vq-qv__vendor">${escHtml(parsed.vendor)}</p>` : ''}
            <h3 class="vq-qv__title" dir="auto">${escHtml(parsed.title)}</h3>
            <p class="vq-qv__price" data-vq-qv-price>${escHtml(firstAvail.price_formatted || '')}</p>
          </div>
          <div class="vq-qv__sizes">
            <span class="vq-qv__size-label">${escHtml(strings.sizeLabel || 'Size')}</span>
            <div class="vq-qv__size-grid">
              ${parsed.variants
          .map(
            (v) => `
                <button
                  type="button"
                  class="vq-qv__size-btn${v.id === firstAvail.id ? ' is-active' : ''}${v.available ? '' : ' is-soldout'}"
                  data-vq-qv-variant="${v.id}"
                  data-vq-qv-price-txt="${escHtml(v.price_formatted || '')}"
                  data-vq-qv-avail="${v.available ? 'true' : 'false'}"
                  aria-pressed="${v.id === firstAvail.id ? 'true' : 'false'}"
                >${escHtml(v.title)}</button>`
          )
          .join('')}
            </div>
          </div>
          <div class="vq-qv__actions">
            <button
              type="button"
              class="vq-btn vq-btn--primary vq-btn--full"
              data-vq-qv-submit
              data-variant-id="${firstAvail.id}"
              ${firstAvail.available ? '' : 'disabled'}
            >
              <span data-vq-qv-submit-txt>${escHtml(firstAvail.available ? (strings.addToCart || 'Add to bag') : (strings.soldOut || 'Sold out'))}</span>
            </button>
            <a href="${escHtml(parsed.url)}" class="vq-qv__full-link">${escHtml(strings.viewDetails || 'View full details')} &rarr;</a>
          </div>
        </div>
      `;

      const priceEl = body.querySelector('[data-vq-qv-price]');
      const submitBtn = body.querySelector('[data-vq-qv-submit]');
      const submitTxt = body.querySelector('[data-vq-qv-submit-txt]');
      const sizeBtns = Array.from(body.querySelectorAll('[data-vq-qv-variant]'));

      sizeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          sizeBtns.forEach((b) => {
            const on = b === btn;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', String(on));
          });
          const avail = btn.dataset.vqQvAvail === 'true';
          if (priceEl) priceEl.textContent = btn.dataset.vqQvPriceTxt || '';
          if (submitBtn) {
            submitBtn.dataset.variantId = btn.dataset.vqQvVariant;
            submitBtn.disabled = !avail;
          }
          if (submitTxt) {
            submitTxt.textContent = avail ? (strings.addToCart || 'Add to bag') : (strings.soldOut || 'Sold out');
          }
        });
      });

      submitBtn?.addEventListener('click', async () => {
        if (!window.VeltriqCart) return;
        const vid = Number(submitBtn.dataset.variantId);
        submitBtn.disabled = true;
        submitBtn.classList.add('is-loading');
        panel?.classList.add('is-updating');
        try {
          await window.VeltriqCart.add([{ id: vid, quantity: 1 }], { openDrawer: true });
        } catch (_) {
          submitBtn.disabled = false;
        } finally {
          submitBtn.classList.remove('is-loading');
          panel?.classList.remove('is-updating');
        }
      });
    } catch (_) {
      closeDrawer();
      window.location.href = url;
    } finally {
      panel?.classList.remove('is-updating');
    }
  }

  document.addEventListener('click', (e) => {
    const swatchBtn = e.target.closest('[data-vq-card-swatch]');
    if (swatchBtn) {
      e.preventDefault();
      const card = swatchBtn.closest('.vq-card');
      const primaryImg = card?.querySelector('.vq-card__img--primary');
      const nextSrc = swatchBtn.dataset.swatchSrc;
      card?.querySelectorAll('[data-vq-card-swatch]').forEach((b) => b.classList.toggle('is-active', b === swatchBtn));
      if (primaryImg && nextSrc) {
        primaryImg.removeAttribute('srcset');
        primaryImg.src = nextSrc;
        if (primaryImg.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          primaryImg.animate(
            [
              { opacity: 0.42, transform: 'scale(0.975)' },
              { opacity: 1, transform: 'scale(1)' }
            ],
            { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        }
      }
      return;
    }

    const qvLink = e.target.closest('[data-vq-quick-view]');
    if (qvLink && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
      e.preventDefault();
      openQuickView(qvLink.dataset.vqQuickView || qvLink.getAttribute('href'), qvLink);
    }
  });

  // Elastic sliding pill nav marker (GPU-accelerated, RTL-safe, zero layout thrashing)
  document.querySelectorAll('[data-vq-nav-track]').forEach((nav) => {
    const marker = nav.querySelector('[data-vq-nav-marker]');
    const links = Array.from(nav.querySelectorAll('.vq-header__nav-link'));
    if (!marker || !links.length) return;

    const currentLink = links.find((el) => el.getAttribute('aria-current') === 'page') || null;
    let activeTarget = currentLink;
    let resizeRaf = 0;

    const moveMarker = (link, instant) => {
      if (!link || nav.offsetParent === null) {
        marker.classList.remove('is-visible');
        return;
      }
      const item = link.closest('.vq-header__nav-item') || link;
      const navRect = nav.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      const x = Math.round((itemRect.left - navRect.left) * 10) / 10;
      const w = Math.round(itemRect.width * 10) / 10;

      const wasHidden = !marker.classList.contains('is-visible');
      if (instant || wasHidden) {
        marker.classList.add('is-instant');
        marker.style.setProperty('--vq-nav-x', `${x}px`);
        marker.style.setProperty('--vq-nav-w', `${w}px`);
        void marker.offsetWidth;
        marker.classList.remove('is-instant');
        marker.classList.add('is-visible');
      } else {
        marker.style.setProperty('--vq-nav-x', `${x}px`);
        marker.style.setProperty('--vq-nav-w', `${w}px`);
      }
    };

    const resetMarker = () => {
      activeTarget = currentLink;
      if (currentLink) {
        moveMarker(currentLink, false);
      } else {
        marker.classList.remove('is-visible');
      }
    };

    links.forEach((link) => {
      const activate = () => {
        activeTarget = link;
        moveMarker(link, false);
      };
      link.addEventListener('mouseenter', activate);
      link.addEventListener('focus', activate);
    });

    nav.addEventListener('mouseleave', resetMarker);
    nav.addEventListener('focusout', (e) => {
      if (!nav.contains(e.relatedTarget)) resetMarker();
    });

    if (currentLink) {
      requestAnimationFrame(() => moveMarker(currentLink, true));
      document.fonts?.ready?.then(() => {
        if (activeTarget === currentLink) moveMarker(currentLink, true);
      });
    }

    window.addEventListener(
      'resize',
      () => {
        if (!activeTarget || nav.offsetParent === null) return;
        cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(() => moveMarker(activeTarget, true));
      },
      { passive: true }
    );
  });

  // =========================================================================
  // Couture Motion & Sartorial Micro-Interactions (Vanilla React-Bits + Uiverse)
  // =========================================================================
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hasFinePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  // 1. Word-Segmented Masked Heading + Optical Blur-to-Crisp Reveal (RTL-safe)
  const REVEAL_SEL = '.vq-section__title, .vq-col-banner__title, .vq-footer__invitation-title, .vq-editorial__title, .vq-lookbook__title';
  let mountKineticHeadings = () => {};
  if (!prefersReducedMotion && 'IntersectionObserver' in window) {
    const pendingHeadings = new Set();
    const revealHeading = (el, io) => {
      if (!pendingHeadings.has(el)) return;
      pendingHeadings.delete(el);
      if (io) io.unobserve(el);
      el.classList.add('is-revealed');
      const count = Number(el.dataset.vqWords || 1);
      window.setTimeout(() => {
        el.classList.add('is-settled');
      }, Math.min(1100, 560 + count * 42));
    };

    const revealIO = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight) {
            revealHeading(entry.target, revealIO);
          }
        });
      },
      { threshold: 0.01, rootMargin: '0px 0px -2% 0px' }
    );

    mountKineticHeadings = (root = document) => {
      if (document.documentElement.dataset.vqKinetic === 'false') return;
      const nodes = [];
      if (root instanceof Element && root.matches(REVEAL_SEL)) nodes.push(root);
      nodes.push(...Array.from(root.querySelectorAll(REVEAL_SEL)));
      nodes.forEach((el) => {
        if (el.dataset.vqSplit === 'true' || el.children.length > 0) return;
        const raw = (el.textContent || '').trim();
        if (!raw) return;
        const words = raw.split(/\s+/);
        el.dataset.vqSplit = 'true';
        el.dataset.vqWords = String(words.length);
        el.classList.add('vq-kinetic-heading');
        el.textContent = '';
        words.forEach((w, idx) => {
          if (idx > 0) el.appendChild(document.createTextNode(' '));
          const mask = document.createElement('span');
          mask.className = 'vq-word-mask';
          const inner = document.createElement('span');
          inner.className = 'vq-word';
          inner.style.setProperty('--wi', String(idx));
          inner.textContent = w;
          mask.appendChild(inner);
          el.appendChild(mask);
        });
        pendingHeadings.add(el);
        revealIO.observe(el);
      });
    };

    mountKineticHeadings(document);

    const checkPassedHeadings = () => {
      pendingHeadings.forEach((el) => {
        if (el.getBoundingClientRect().top < window.innerHeight * 0.98) {
          revealHeading(el, revealIO);
        }
      });
    };
    window.addEventListener('scroll', checkPassedHeadings, { passive: true });
  }

  // 1b. Minimal Chic Footer Threshold Reveal (IntersectionObserver, settles crisp)
  if (!prefersReducedMotion && 'IntersectionObserver' in window) {
    document.documentElement.classList.add('vq-footer-anim');
  }
  const initFooterReveal = (root = document) => {
    const fts = [];
    if (root instanceof Element && root.matches('[data-vq-footer-reveal]')) fts.push(root);
    fts.push(...Array.from(root.querySelectorAll('[data-vq-footer-reveal]')));
    if (!fts.length) return;
    if (prefersReducedMotion || document.documentElement.dataset.vqKinetic === 'false' || !('IntersectionObserver' in window)) {
      fts.forEach((ft) => ft.setAttribute('data-vq-revealed', 'true'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight * 1.05) {
            entry.target.setAttribute('data-vq-revealed', 'true');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.01, rootMargin: '0px 0px -2% 0px' }
    );
    fts.forEach((ft) => {
      if (ft.getBoundingClientRect().top < window.innerHeight * 1.05) {
        ft.setAttribute('data-vq-revealed', 'true');
      } else {
        io.observe(ft);
      }
    });
  };
  initFooterReveal(document);

  // 1c. POISE Couture Scroll Choreography Engine (Staggered plates, curtain unveils & section rhythm)
  let mountScrollChoreography = () => {};
  if ('IntersectionObserver' in window) {
    const pendingReveal = new Set();
    const markRevealed = (el, io, instant) => {
      if (!pendingReveal.has(el) && !instant) return;
      pendingReveal.delete(el);
      if (io) io.unobserve(el);
      el.classList.add('is-inview');
      if (instant) {
        el.classList.add('is-settled');
      } else {
        const stg = Number(el.style.getPropertyValue('--vq-stagger') || 0);
        window.setTimeout(() => {
          el.classList.add('is-settled');
        }, 720 + stg * 65);
      }
    };

    const choreoIO = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight * 0.96) {
            markRevealed(entry.target, choreoIO, false);
          }
        });
      },
      { threshold: 0.05, rootMargin: '0px 0px -4% 0px' }
    );

    const GROUPS = [
      ['.vq-dept-list', '.vq-dept-row', 'card'],
      ['atelier-lookbook-accordion', '.vq-lookbook__panel', 'panel'],
      ['.vq-craft-tabs', '.vq-craft-card', 'card'],
      ['.vq-collage__grid', '.vq-collage__plate', 'plate'],
      ['.vq-care__ledger', '.vq-care__item', 'card'],
      ['.vq-product-grid', '.vq-card', 'grid'],
      ['footwear-orbit .orbit-section', '.orbit-info, .orbit, .orbit-nav, .orbit-plinth', 'card']
    ];
    const SINGLES = [
      ['.vq-dept-stage', 'stage'],
      ['.vq-craft-frame', 'stage'],
      ['.vq-care__intro', 'card'],
      ['.vq-section .vq-kicker, .vq-lookbook .vq-kicker', 'kicker']
    ];

    mountScrollChoreography = (root = document) => {
      const skipAnim = prefersReducedMotion || document.documentElement.dataset.vqKinetic === 'false';
      const register = (el, kind, staggerIdx) => {
        if (!el || el.dataset.vqChoreo === 'true' || el.closest('capsule-rail')) return;
        el.dataset.vqChoreo = 'true';
        el.classList.add('vq-reveal', `vq-reveal--${kind}`);
        el.style.setProperty('--vq-stagger', String(staggerIdx));
        const r = el.getBoundingClientRect();
        if (skipAnim || (r.top < window.innerHeight * 0.94 && r.bottom > 0)) {
          markRevealed(el, null, true);
        } else {
          pendingReveal.add(el);
          choreoIO.observe(el);
        }
      };

      GROUPS.forEach(([parentSel, itemSel, kind]) => {
        const parents = [];
        if (root instanceof Element && root.matches(parentSel)) parents.push(root);
        parents.push(...Array.from(root.querySelectorAll(parentSel)));
        parents.forEach((parent) => {
          Array.from(parent.querySelectorAll(itemSel)).forEach((item, idx) => {
            register(item, kind, kind === 'grid' ? (idx % 4) : idx);
          });
        });
      });

      SINGLES.forEach(([sel, kind]) => {
        const items = [];
        if (root instanceof Element && root.matches(sel)) items.push(root);
        items.push(...Array.from(root.querySelectorAll(sel)));
        items.forEach((item) => register(item, kind, 0));
      });
    };

    mountScrollChoreography(document);

    window.addEventListener(
      'scroll',
      () => {
        if (!pendingReveal.size) return;
        pendingReveal.forEach((el) => {
          if (el.getBoundingClientRect().top < window.innerHeight * 0.96) {
            markRevealed(el, choreoIO, false);
          }
        });
      },
      { passive: true }
    );
  }

  // 1d. Mobile Bottom Dock active section sync & home smooth-top
  const mobileDock = document.querySelector('[data-vq-mobile-dock]');
  if (mobileDock) {
    const dockHome = mobileDock.querySelector('[data-vq-dock-home]');
    const dockLooks = mobileDock.querySelector('[data-vq-dock-looks]');
    dockHome?.addEventListener('click', (e) => {
      if (window.location.pathname === '/' && window.scrollY > 80) {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
      }
    });
    if (dockHome && dockLooks && window.location.pathname === '/') {
      let dockRaf = 0;
      window.addEventListener(
        'scroll',
        () => {
          if (dockRaf) return;
          dockRaf = requestAnimationFrame(() => {
            dockRaf = 0;
            const looksEl = document.getElementById('looks');
            if (!looksEl) return;
            const r = looksEl.getBoundingClientRect();
            const inLooks = r.top < window.innerHeight * 0.55 && r.bottom > window.innerHeight * 0.25;
            dockLooks.classList.toggle('is-active', inLooks);
            dockHome.classList.toggle('is-active', !inLooks);
          });
        },
        { passive: true }
      );
    }
  }

  // 2. Sliding Segmented Plate Sync (Uiverse Glide Tabs: CM/IN, FRONT/BACK, Grid 2/3/4)
  const SEG_SEL = 'capsule-rail .view-tabs, .vq-size-dialog__units, .vq-density-bar';
  function syncSegmentedGroup(group) {
    if (!group) return;
    const btns = Array.from(group.querySelectorAll('button')).filter((b) => !b.hidden);
    if (!btns.length) return;
    const activeIdx = Math.max(
      0,
      btns.findIndex((b) => b.classList.contains('is-active') || b.getAttribute('aria-selected') === 'true')
    );
    group.classList.add('vq-glide-tabs');
    group.style.setProperty('--vq-seg-count', String(btns.length));
    group.style.setProperty('--vq-seg-idx', String(activeIdx));
  }
  document.querySelectorAll(SEG_SEL).forEach(syncSegmentedGroup);
  document.addEventListener('click', (e) => {
    const grp = e.target.closest(SEG_SEL);
    if (grp) requestAnimationFrame(() => syncSegmentedGroup(grp));
  });

  // 3. Fine-Pointer Studio Specular Glare + Subtle Magnet + Stage Tailor Reticle
  if (hasFinePointer && !prefersReducedMotion) {
    const GLARE_SEL = '.vq-card__media, .vq-dept-stage, .vq-craft-frame, .vq-lookbook__panel, .vq-mega__card, .vq-collage__plate, .vq-qv__media';
    const MAGNET_SEL = 'capsule-rail .controls button, footwear-orbit .orbit-nav button, .rw__btn, .vq-footer__top-btn, .vq-footer__contact-btn, .vq-lookbook__cta, .vq-collage__action, .vq-reel__pause';
    const STAGE_SEL = 'capsule-rail [data-rail-stage], footwear-orbit [data-orbit-stage], runway-section .rw__stage';

    const reticle = document.createElement('div');
    reticle.className = 'vq-stage-reticle';
    reticle.setAttribute('aria-hidden', 'true');
    reticle.innerHTML = '<span class="vq-stage-reticle__cross">+</span><span class="vq-stage-reticle__tag">ATELIER</span>';
    document.body.appendChild(reticle);

    let lastGlare = null;
    let lastMagnet = null;
    let ptrRaf = 0;
    let ptrX = 0;
    let ptrY = 0;
    let ptrTarget = null;

    const flushPointer = () => {
      ptrRaf = 0;
      const docDs = document.documentElement.dataset;
      const target = ptrTarget instanceof Element ? ptrTarget : null;

      // Specular Studio Glare
      const glareEl = docDs.vqGlare !== 'false' && target ? target.closest(GLARE_SEL) : null;
      if (lastGlare && lastGlare !== glareEl) {
        lastGlare.style.setProperty('--vq-go', '0');
      }
      if (glareEl) {
        const r = glareEl.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const gx = Math.max(0, Math.min(100, ((ptrX - r.left) / r.width) * 100));
          const gy = Math.max(0, Math.min(100, ((ptrY - r.top) / r.height) * 100));
          glareEl.style.setProperty('--vq-gx', `${gx.toFixed(1)}%`);
          glareEl.style.setProperty('--vq-gy', `${gy.toFixed(1)}%`);
          glareEl.style.setProperty('--vq-go', '1');
        }
      }
      lastGlare = glareEl;

      // Magnetic Stage & Elevator Controls (5px max via independent CSS translate)
      const magEl = docDs.vqMagnet !== 'false' && target ? target.closest(MAGNET_SEL) : null;
      if (lastMagnet && lastMagnet !== magEl) {
        lastMagnet.style.setProperty('--vq-mx', '0px');
        lastMagnet.style.setProperty('--vq-my', '0px');
      }
      if (magEl && !magEl.disabled) {
        const mr = magEl.getBoundingClientRect();
        const mx = Math.max(-5, Math.min(5, (ptrX - (mr.left + mr.width / 2)) * 0.2));
        const my = Math.max(-5, Math.min(5, (ptrY - (mr.top + mr.height / 2)) * 0.2));
        magEl.style.setProperty('--vq-mx', `${mx.toFixed(2)}px`);
        magEl.style.setProperty('--vq-my', `${my.toFixed(2)}px`);
      }
      lastMagnet = magEl;

      // Stage-Scoped Tailor Crosshair Follower
      const stageEl = docDs.vqReticle !== 'false' && target ? target.closest(STAGE_SEL) : null;
      const overControl = target ? target.closest('button, a, input, label, select, dialog') : null;
      if (stageEl && !overControl) {
        const tagSpan = reticle.lastElementChild;
        if (tagSpan) {
          tagSpan.textContent = stageEl.matches('.rw__stage') ? 'INSPECT' : 'DRAG';
        }
        reticle.style.transform = `translate3d(${Math.round(ptrX + 14)}px, ${Math.round(ptrY + 14)}px, 0)`;
        reticle.classList.add('is-visible');
      } else {
        reticle.classList.remove('is-visible');
      }
    };

    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerType && e.pointerType !== 'mouse') return;
        ptrX = e.clientX;
        ptrY = e.clientY;
        ptrTarget = e.target;
        if (!ptrRaf) ptrRaf = requestAnimationFrame(flushPointer);
      },
      { passive: true }
    );

    window.addEventListener(
      'scroll',
      () => {
        reticle.classList.remove('is-visible');
      },
      { passive: true }
    );
  }

  // =========================================================================
  // 4. Modular Dual-Edition & Live Studio Switcher (Atelier / Classic / Off)
  // =========================================================================
  const studioDrawer = document.querySelector('[data-vq-studio-drawer]');
  if (studioDrawer) {
    const STUDIO_STORAGE_KEY = 'vq-studio-cfg';
    const DUAL_SLOTS = ['rail', 'runway', 'orbit', 'footer'];
    const TOGGLE_SLOTS = ['marquee', 'depts', 'lookbook', 'craft', 'collage', 'care'];
    const FX_KEYS = ['kinetic', 'glare', 'magnet', 'reticle'];

    const anchors = new Map();
    const slotBank = new Map();
    const assetPromises = new Map();

    const cleanSlotHtml = (el) => {
      const clone = el.cloneNode(true);
      const stripAc = (node) => {
        if (node.hasAttribute?.('data-poise-ac')) node.removeAttribute('data-poise-ac');
      };
      stripAc(clone);
      clone.querySelectorAll('[data-poise-ac]').forEach(stripAc);

      const stripChoreo = (node) => {
        if (!node.classList) return;
        node.removeAttribute('data-vq-choreo');
        node.classList.remove(
          'vq-reveal', 'vq-reveal--card', 'vq-reveal--grid', 'vq-reveal--plate',
          'vq-reveal--panel', 'vq-reveal--stage', 'vq-reveal--kicker',
          'is-inview', 'is-settled'
        );
        node.style?.removeProperty('--vq-stagger');
      };
      stripChoreo(clone);
      clone.querySelectorAll('[data-vq-choreo], .vq-reveal').forEach(stripChoreo);

      const unwrapHeading = (node) => {
        const words = Array.from(node.querySelectorAll('.vq-word')).map((w) => w.textContent);
        if (words.length) node.textContent = words.join(' ');
        node.removeAttribute('data-vq-split');
        node.removeAttribute('data-vq-words');
        node.classList.remove('vq-kinetic-heading', 'is-revealed', 'is-settled');
      };
      if (clone.matches?.('[data-vq-split], .vq-kinetic-heading')) unwrapHeading(clone);
      clone.querySelectorAll('[data-vq-split], .vq-kinetic-heading').forEach(unwrapHeading);

      if (clone.hasAttribute?.('data-vq-revealed')) clone.removeAttribute('data-vq-revealed');
      clone.querySelectorAll('[data-vq-revealed]').forEach((n) => n.removeAttribute('data-vq-revealed'));
      if (clone.hasAttribute?.('data-rail-ready')) clone.removeAttribute('data-rail-ready');
      clone.querySelectorAll('[data-rail-ready]').forEach((n) => n.removeAttribute('data-rail-ready'));
      clone.querySelectorAll('[data-rw-clone]').forEach((n) => n.remove());

      return clone.outerHTML;
    };

    // Capture pristine SSR markup (stripped of already-applied entrance/choreography state)
    document.querySelectorAll('[data-vq-slot]').forEach((el) => {
      const slot = el.dataset.vqSlot;
      if (!slot || anchors.has(slot)) return;
      const anchor = document.createComment(`vq-slot:${slot}`);
      el.parentNode?.insertBefore(anchor, el);
      anchors.set(slot, anchor);

      if (DUAL_SLOTS.includes(slot)) {
        const initialMode = el.dataset.vqEdition === 'classic' ? 'classic' : 'atelier';
        slotBank.set(slot, {
          defaultMode: initialMode,
          html: { [initialMode]: cleanSlotHtml(el) },
          assets: {}
        });
      }
    });

    document.querySelectorAll('template[data-vq-tpl]').forEach((tpl) => {
      const slot = tpl.dataset.vqTpl;
      const ed = tpl.dataset.vqTplEdition;
      const bank = slotBank.get(slot);
      if (bank && ed) {
        bank.html[ed] = tpl.innerHTML.trim();
        bank.assets[ed] = {
          css: tpl.dataset.css || '',
          js: tpl.dataset.js || ''
        };
      }
      tpl.remove();
    });

    const loadStylesheetOnce = (href) => {
      if (!href) return Promise.resolve();
      if (assetPromises.has(href)) return assetPromises.get(href);
      const existing = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some(
        (l) => l.getAttribute('href') === href || l.href.endsWith(href.split('?')[0])
      );
      if (existing) return Promise.resolve();
      const p = new Promise((resolve) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        const done = () => resolve();
        link.addEventListener('load', done, { once: true });
        link.addEventListener('error', done, { once: true });
        window.setTimeout(done, 1500);
        document.head.appendChild(link);
      });
      assetPromises.set(href, p);
      return p;
    };

    const loadScriptOnce = (src) => {
      if (!src) return Promise.resolve();
      if (assetPromises.has(src)) return assetPromises.get(src);
      const existing = Array.from(document.querySelectorAll('script[src]')).some(
        (s) => s.getAttribute('src') === src || s.src.endsWith(src.split('?')[0])
      );
      if (existing) return Promise.resolve();
      const p = new Promise((resolve) => {
        const script = document.createElement('script');
        script.src = src;
        script.defer = true;
        const done = () => resolve();
        script.addEventListener('load', done, { once: true });
        script.addEventListener('error', done, { once: true });
        window.setTimeout(done, 1500);
        document.body.appendChild(script);
      });
      assetPromises.set(src, p);
      return p;
    };

    const makeDefaultState = () => {
      const ds = document.documentElement.dataset;
      return {
        slots: {
          rail: slotBank.get('rail')?.defaultMode || 'atelier',
          runway: slotBank.get('runway')?.defaultMode || 'atelier',
          orbit: slotBank.get('orbit')?.defaultMode || 'atelier',
          footer: slotBank.get('footer')?.defaultMode || 'atelier'
        },
        toggles: {
          marquee: 'on',
          depts: 'on',
          lookbook: 'on',
          craft: 'on',
          collage: 'on',
          care: 'on'
        },
        mods: {
          mega: ds.vqMega === 'false' ? 'off' : 'on'
        },
        fx: {
          kinetic: ds.vqKinetic === 'false' ? 'off' : 'on',
          glare: ds.vqGlare === 'false' ? 'off' : 'on',
          magnet: ds.vqMagnet === 'false' ? 'off' : 'on',
          reticle: ds.vqReticle === 'false' ? 'off' : 'on'
        }
      };
    };

    const defaultState = makeDefaultState();
    const state = JSON.parse(JSON.stringify(defaultState));

    // Hydrate from saved preference + optional URL query overrides
    try {
      const raw = localStorage.getItem(STUDIO_STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved && typeof saved === 'object') {
          DUAL_SLOTS.forEach((k) => {
            if (['atelier', 'classic', 'off'].includes(saved.slots?.[k])) state.slots[k] = saved.slots[k];
          });
          TOGGLE_SLOTS.forEach((k) => {
            if (['on', 'off'].includes(saved.toggles?.[k])) state.toggles[k] = saved.toggles[k];
          });
          if (['on', 'off'].includes(saved.mods?.mega)) state.mods.mega = saved.mods.mega;
          FX_KEYS.forEach((k) => {
            if (['on', 'off'].includes(saved.fx?.[k])) state.fx[k] = saved.fx[k];
          });
        }
      }
    } catch (_) {}

    const params = new URLSearchParams(window.location.search);
    if (params.get('preset') === 'classic') {
      DUAL_SLOTS.forEach((k) => { state.slots[k] = 'classic'; });
      TOGGLE_SLOTS.forEach((k) => { state.toggles[k] = 'off'; });
      state.mods.mega = 'off';
      FX_KEYS.forEach((k) => { state.fx[k] = 'off'; });
    } else if (params.get('preset') === 'atelier') {
      Object.assign(state, JSON.parse(JSON.stringify(defaultState)));
    }
    DUAL_SLOTS.forEach((k) => {
      const v = params.get(k);
      if (v === 'atelier' || v === 'classic' || v === 'off') state.slots[k] = v;
    });
    TOGGLE_SLOTS.forEach((k) => {
      const v = params.get(k);
      if (v === 'on' || v === 'off') state.toggles[k] = v;
    });
    if (params.get('mega') === 'on' || params.get('mega') === 'off') state.mods.mega = params.get('mega');
    FX_KEYS.forEach((k) => {
      const v = params.get(k);
      if (v === 'on' || v === 'off') state.fx[k] = v;
    });

    const isDefaultConfig = () =>
      JSON.stringify(state) === JSON.stringify(defaultState);

    const persistState = () => {
      try {
        if (isDefaultConfig()) localStorage.removeItem(STUDIO_STORAGE_KEY);
        else localStorage.setItem(STUDIO_STORAGE_KEY, JSON.stringify(state));
      } catch (_) {}
    };

    const syncDrawerButtons = () => {
      const activeDualSlots = DUAL_SLOTS.filter((slot) => slotBank.has(slot));
      const activeToggleSlots = TOGGLE_SLOTS.filter((slot) => !!document.querySelector(`[data-vq-slot="${slot}"]`));

      DUAL_SLOTS.forEach((slot) => {
        const row = studioDrawer.querySelector(`[data-vq-studio-slot-row="${slot}"]`);
        if (row) row.hidden = !slotBank.has(slot);
        const cur = state.slots[slot];
        studioDrawer.querySelectorAll(`[data-vq-slot-set="${slot}"]`).forEach((btn) => {
          const active = btn.dataset.vqMode === cur;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', String(active));
        });
      });

      TOGGLE_SLOTS.forEach((slot) => {
        const exists = activeToggleSlots.includes(slot);
        const row = studioDrawer.querySelector(`[data-vq-studio-toggle-row="${slot}"]`);
        if (row) row.hidden = !exists;
        const cur = state.toggles[slot];
        studioDrawer.querySelectorAll(`[data-vq-slot-toggle="${slot}"]`).forEach((btn) => {
          const active = btn.dataset.vqVal === cur;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', String(active));
        });
      });

      studioDrawer.querySelectorAll('[data-vq-mod-set="mega"]').forEach((btn) => {
        const active = btn.dataset.vqVal === state.mods.mega;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });

      FX_KEYS.forEach((fx) => {
        const cur = state.fx[fx];
        studioDrawer.querySelectorAll(`[data-vq-fx-set="${fx}"]`).forEach((btn) => {
          const active = btn.dataset.vqVal === cur;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', String(active));
        });
      });

      const isAllAtelier =
        activeDualSlots.every((k) => state.slots[k] === 'atelier') &&
        activeToggleSlots.every((k) => state.toggles[k] === 'on') &&
        state.mods.mega === 'on' &&
        FX_KEYS.every((k) => state.fx[k] === 'on');

      const isAllClassic =
        activeDualSlots.length > 0 &&
        activeDualSlots.every((k) => state.slots[k] === 'classic');

      studioDrawer.querySelectorAll('[data-vq-studio-preset]').forEach((btn) => {
        const p = btn.dataset.vqStudioPreset;
        const active = (p === 'atelier' && isAllAtelier) || (p === 'classic' && isAllClassic && !isAllAtelier);
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    };

    const applyFxAndMods = () => {
      const ds = document.documentElement.dataset;
      ds.vqMega = state.mods.mega === 'off' ? 'false' : 'true';
      ds.vqKinetic = state.fx.kinetic === 'off' ? 'false' : 'true';
      ds.vqGlare = state.fx.glare === 'off' ? 'false' : 'true';
      ds.vqMagnet = state.fx.magnet === 'off' ? 'false' : 'true';
      ds.vqReticle = state.fx.reticle === 'off' ? 'false' : 'true';
      if (state.fx.reticle === 'off') {
        document.querySelector('.vq-stage-reticle')?.classList.remove('is-visible');
      }
      updateHeaderHeight();
    };

    const applyToggleSlot = (slot) => {
      const el = document.querySelector(`[data-vq-slot="${slot}"]`);
      if (!el) return;
      const off = state.toggles[slot] === 'off';
      const wrapper = el.closest('.shopify-section');
      const wasHidden = el.hidden || Boolean(wrapper?.hidden);
      el.hidden = off;
      if (wrapper) wrapper.hidden = off;
      if (!off && wasHidden) {
        el.querySelectorAll('[data-poise-ac="waiting"]').forEach((n) => { n.dataset.poiseAc = 'done'; });
        el.querySelectorAll('.vq-reveal:not(.is-inview)').forEach((n) => {
          n.classList.add('is-inview', 'is-settled');
        });
        el.querySelectorAll('.vq-kinetic-heading:not(.is-revealed)').forEach((n) => {
          n.classList.add('is-revealed', 'is-settled');
        });
      }
    };

    let swapChain = Promise.resolve();
    const applyDualSlot = (slot, { scrollIntoView = false } = {}) => {
      swapChain = swapChain.then(async () => {
        const bank = slotBank.get(slot);
        const anchor = anchors.get(slot);
        if (!bank || !anchor || !anchor.parentNode) return;

        const targetMode = state.slots[slot];
        const currentEl = document.querySelector(`[data-vq-slot="${slot}"]`);
        const wrapper = anchor.parentElement?.classList?.contains('shopify-section') ? anchor.parentElement : null;

        if (targetMode === 'off') {
          if (currentEl) currentEl.remove();
          if (wrapper) wrapper.hidden = true;
          return;
        }

        if (currentEl && currentEl.dataset.vqEdition === targetMode) {
          if (wrapper) wrapper.hidden = false;
          if (scrollIntoView) {
            const r = currentEl.getBoundingClientRect();
            if (r.bottom < 40 || r.top > window.innerHeight - 40) {
              currentEl.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' });
            }
          }
          return;
        }

        const htmlStr = bank.html[targetMode];
        if (!htmlStr) return;

        const assets = bank.assets[targetMode];
        if (assets) {
          await Promise.all([loadStylesheetOnce(assets.css), loadScriptOnce(assets.js)]);
        }

        if (wrapper) wrapper.hidden = false;
        if (currentEl) currentEl.remove();

        const tmp = document.createElement('template');
        tmp.innerHTML = htmlStr;
        const nextEl = tmp.content.firstElementChild;
        if (!nextEl) return;
        if (nextEl.hasAttribute('data-poise-ac')) nextEl.removeAttribute('data-poise-ac');
        nextEl.querySelectorAll('[data-poise-ac]').forEach((n) => n.removeAttribute('data-poise-ac'));

        anchor.after(nextEl);
        if (targetMode === 'atelier') {
          mountKineticHeadings(nextEl);
          initFooterReveal(nextEl);
          mountScrollChoreography(nextEl);
          nextEl.querySelectorAll(SEG_SEL).forEach(syncSegmentedGroup);
        }

        if (scrollIntoView) {
          requestAnimationFrame(() => {
            const r = nextEl.getBoundingClientRect();
            if (r.bottom < 40 || r.top > window.innerHeight - 40) {
              nextEl.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' });
            }
          });
        }
      });
      return swapChain;
    };

    const applyAllStudioState = () => {
      applyFxAndMods();
      TOGGLE_SLOTS.forEach(applyToggleSlot);
      DUAL_SLOTS.forEach((slot) => applyDualSlot(slot, { scrollIntoView: false }));
      syncDrawerButtons();
    };

    applyAllStudioState();

    studioDrawer.addEventListener('click', (e) => {
      const presetBtn = e.target.closest('[data-vq-studio-preset]');
      if (presetBtn) {
        const preset = presetBtn.dataset.vqStudioPreset;
        if (preset === 'classic') {
          DUAL_SLOTS.forEach((k) => { state.slots[k] = 'classic'; });
          TOGGLE_SLOTS.forEach((k) => { state.toggles[k] = 'off'; });
          state.mods.mega = 'off';
          FX_KEYS.forEach((k) => { state.fx[k] = 'off'; });
        } else {
          DUAL_SLOTS.forEach((k) => { state.slots[k] = 'atelier'; });
          TOGGLE_SLOTS.forEach((k) => { state.toggles[k] = 'on'; });
          state.mods.mega = 'on';
          FX_KEYS.forEach((k) => { state.fx[k] = 'on'; });
        }
        persistState();
        applyAllStudioState();
        return;
      }

      const slotBtn = e.target.closest('[data-vq-slot-set]');
      if (slotBtn) {
        const slot = slotBtn.dataset.vqSlotSet;
        const mode = slotBtn.dataset.vqMode;
        if (DUAL_SLOTS.includes(slot) && ['atelier', 'classic', 'off'].includes(mode)) {
          state.slots[slot] = mode;
          persistState();
          syncDrawerButtons();
          applyDualSlot(slot, { scrollIntoView: mode !== 'off' });
        }
        return;
      }

      const toggleBtn = e.target.closest('[data-vq-slot-toggle]');
      if (toggleBtn) {
        const slot = toggleBtn.dataset.vqSlotToggle;
        const val = toggleBtn.dataset.vqVal;
        if (TOGGLE_SLOTS.includes(slot) && ['on', 'off'].includes(val)) {
          state.toggles[slot] = val;
          persistState();
          syncDrawerButtons();
          applyToggleSlot(slot);
        }
        return;
      }

      const modBtn = e.target.closest('[data-vq-mod-set]');
      if (modBtn) {
        const val = modBtn.dataset.vqVal;
        if (val === 'on' || val === 'off') {
          state.mods.mega = val;
          persistState();
          syncDrawerButtons();
          applyFxAndMods();
        }
        return;
      }

      const fxBtn = e.target.closest('[data-vq-fx-set]');
      if (fxBtn) {
        const fx = fxBtn.dataset.vqFxSet;
        const val = fxBtn.dataset.vqVal;
        if (FX_KEYS.includes(fx) && ['on', 'off'].includes(val)) {
          state.fx[fx] = val;
          persistState();
          syncDrawerButtons();
          applyFxAndMods();
        }
      }
    });

    // Sync with official Shopify Theme Editor sidebar updates (owner/staff Customize)
    document.addEventListener('shopify:section:load', (e) => {
      const root = e.target;
      if (!(root instanceof Element)) return;
      const slotEl = root.querySelector('[data-vq-slot]');
      const slot = slotEl?.dataset.vqSlot;
      if (slot && DUAL_SLOTS.includes(slot)) {
        const anchor = document.createComment(`vq-slot:${slot}`);
        slotEl.parentNode?.insertBefore(anchor, slotEl);
        anchors.set(slot, anchor);
        const mode = slotEl.dataset.vqEdition === 'classic' ? 'classic' : 'atelier';
        const bank = { defaultMode: mode, html: { [mode]: cleanSlotHtml(slotEl) }, assets: {} };
        root.querySelectorAll('template[data-vq-tpl]').forEach((tpl) => {
          const ed = tpl.dataset.vqTplEdition;
          if (ed) {
            bank.html[ed] = tpl.innerHTML.trim();
            bank.assets[ed] = { css: tpl.dataset.css || '', js: tpl.dataset.js || '' };
          }
          tpl.remove();
        });
        slotBank.set(slot, bank);
        state.slots[slot] = mode;
        persistState();
        syncDrawerButtons();
      } else if (slot && TOGGLE_SLOTS.includes(slot)) {
        syncDrawerButtons();
      }
    });
  }

  // Re-hydrate headings, footer reveal & dynamic scripts on Shopify Theme Editor reload
  document.addEventListener('shopify:section:load', (e) => {
    const root = e.target;
    if (!(root instanceof Element)) return;
    mountKineticHeadings(root);
    initFooterReveal(root);
    mountScrollChoreography(root);
    root.querySelectorAll(SEG_SEL).forEach(syncSegmentedGroup);
    updateHeaderHeight();
    root.querySelectorAll('script[src]').forEach((scr) => {
      const src = scr.getAttribute('src');
      if (!src) return;
      const already = Array.from(document.querySelectorAll('script[src]')).filter((s) => s !== scr).some(
        (s) => s.getAttribute('src') === src || s.src.endsWith(src.split('?')[0])
      );
      if (!already) {
        const next = document.createElement('script');
        next.src = src;
        next.defer = true;
        document.body.appendChild(next);
      }
    });
  });

  // POISE Couture Split-Shutter Brand Curtain & Page-to-Page Atelier Veil
  function initPageCurtain() {
    const curtain = document.querySelector('[data-vq-curtain]');
    if (!curtain) {
      document.documentElement.classList.remove('vq-curtain-boot');
      return;
    }

    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || document.documentElement.classList.contains('vq-reduced-motion')) {
      clearTimeout(window.__vqCurtainFailsafe);
      document.documentElement.classList.remove('vq-curtain-boot');
      curtain.dataset.state = 'idle';
      return;
    }

    const pctEl = curtain.querySelector('[data-vq-curtain-pct]');
    const barEl = curtain.querySelector('[data-vq-curtain-bar]');
    let lifted = false;
    let navTimer = 0;
    let progRaf = 0;
    let shownPct = 0;
    let assetRatio = 0.25;

    const setProgressVisual = (val) => {
      const clamped = Math.max(0, Math.min(100, Math.round(val)));
      if (pctEl) pctEl.textContent = String(clamped).padStart(2, '0');
      if (barEl) barEl.style.setProperty('--vq-curtain-p', (clamped / 100).toFixed(3));
    };

    const replayStageAnimations = () => {
      curtain.querySelectorAll('.vq-curtain__crest, .vq-curtain__crest-ring, .vq-curtain__crest-diamond, .vq-curtain__crest-needle, .vq-curtain__crest-core, .vq-curtain__char, .vq-curtain__frame, .vq-curtain__meta').forEach((el) => {
        el.style.animation = 'none';
        void el.offsetWidth;
        el.style.animation = '';
      });
    };

    const liftCurtain = () => {
      if (lifted) return;
      lifted = true;
      cancelAnimationFrame(progRaf);
      clearTimeout(window.__vqCurtainFailsafe);
      setProgressVisual(100);
      curtain.dataset.state = 'active';
      requestAnimationFrame(() => {
        document.documentElement.classList.remove('vq-curtain-boot');
        curtain.dataset.state = 'lifting';
        setTimeout(() => {
          if (curtain.dataset.state === 'lifting') {
            curtain.dataset.state = 'idle';
          }
        }, 720);
      });
    };

    const bootStarted = typeof window.__vqCurtainStart === 'number' ? window.__vqCurtainStart : performance.now();
    let fromNav = false;
    try {
      const stamp = Number(sessionStorage.getItem('poise-nav-tr') || 0);
      sessionStorage.removeItem('poise-nav-tr');
      fromNav = stamp > 0 && (Date.now() - stamp) < 6000;
    } catch (_) {}

    const minBeat = fromNav ? 340 : 720;
    const hasRail = Boolean(document.querySelector('capsule-rail, capsule-rail-classic'));
    const maxCap = hasRail ? 1850 : 900;
    let contentReady = !hasRail || Boolean(document.querySelector('capsule-rail[data-rail-ready="true"], capsule-rail-classic[data-rail-ready="true"]'));
    if (contentReady) assetRatio = 1;

    window.addEventListener('poise:rail-progress', (ev) => {
      const r = ev?.detail?.ratio;
      if (typeof r === 'number') assetRatio = Math.max(assetRatio, r);
    });

    const tickProgress = () => {
      if (lifted) return;
      const elapsed = performance.now() - bootStarted;
      const timeRatio = Math.min(1, elapsed / minBeat);
      const target = (contentReady ? timeRatio : Math.min(0.92, timeRatio * 0.55 + assetRatio * 0.45)) * 100;
      shownPct += (target - shownPct) * 0.34;
      setProgressVisual(shownPct);
      if (contentReady && elapsed >= minBeat && shownPct >= 96) {
        liftCurtain();
        return;
      }
      progRaf = requestAnimationFrame(tickProgress);
    };

    if (curtain.dataset.state === 'boot' || document.documentElement.classList.contains('vq-curtain-boot')) {
      if (!contentReady) {
        window.addEventListener('poise:rail-ready', () => {
          contentReady = true;
          assetRatio = 1;
        }, { once: true });
      }
      progRaf = requestAnimationFrame(tickProgress);
      setTimeout(liftCurtain, Math.max(320, maxCap - (performance.now() - bootStarted)));
    }

    // Intercept internal storefront links for a crisp split-shutter bridge between pages
    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target.closest('a[href]');
      if (!link) return;
      if (link.target === '_blank' || link.hasAttribute('download') || link.hasAttribute('data-vq-drawer-open') || link.hasAttribute('data-vq-no-transition')) return;

      const rawHref = link.getAttribute('href') || '';
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:') || rawHref.startsWith('javascript:')) return;

      let url;
      try {
        url = new URL(link.href, window.location.href);
      } catch (_) {
        return;
      }

      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (/^\/(checkout|admin|cart\/(add|change|update|clear)|account\/logout)/i.test(url.pathname)) return;

      e.preventDefault();
      clearTimeout(navTimer);
      try { sessionStorage.setItem('poise-nav-tr', String(Date.now())); } catch (_) {}

      setProgressVisual(42);
      replayStageAnimations();
      curtain.dataset.state = 'entering';

      navTimer = setTimeout(() => {
        setProgressVisual(88);
        window.location.assign(url.href);
      }, 260);

      setTimeout(() => {
        if (curtain.dataset.state === 'entering') {
          curtain.dataset.state = 'idle';
        }
      }, 3500);
    });

    window.addEventListener('pageshow', (e) => {
      if (e.persisted) {
        cancelAnimationFrame(progRaf);
        clearTimeout(navTimer);
        clearTimeout(window.__vqCurtainFailsafe);
        document.documentElement.classList.remove('vq-curtain-boot');
        curtain.dataset.state = 'idle';
        lifted = true;
      }
    });
  }

  initPageCurtain();
})();

/* POISE scroll parallax + fade-up reveals (Nov 2026) */
(function () {
  if (document.documentElement.classList.contains('vq-reduced-motion')) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var items = [];
  document.querySelectorAll('[data-vq-parallax]').forEach(function (el) {
    items.push({ el: el, speed: parseFloat(el.getAttribute('data-vq-parallax')) || 0.08 });
  });
  var ticking = false;
  function update() {
    ticking = false;
    var vh = window.innerHeight || 800;
    items.forEach(function (it) {
      var r = it.el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh) return;
      var offset = (r.top + r.height / 2 - vh / 2) * it.speed;
      it.el.style.transform = 'translate3d(0,' + offset.toFixed(1) + 'px,0)';
    });
  }
  function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(update); } }
  if (items.length) {
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    update();
  }
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('is-inview'); io.unobserve(en.target); }
      });
    }, { threshold: 0.15 });
    document.querySelectorAll('.vq-section__kicker, .vq-section__subheading').forEach(function (el) {
      el.classList.add('vq-fade-up');
      io.observe(el);
    });
  }
})();
