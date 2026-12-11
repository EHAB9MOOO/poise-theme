(() => {
  if (customElements.get('capsule-rail')) return;

  const mod = (x, n) => ((x % n) + n) % n;

  // Keep rail thumbnails responsive. Detail and flight images keep their original URL.
  function setRailThumbnail(img, source) {
    try {
      const u = new URL(source, location.href);
      const originalWidth = Number(u.searchParams.get('width'));
      if (u.origin === location.origin && u.pathname.startsWith('/cdn/shop/files/') && [900, 1100].includes(originalWidth)) {
        const widths = [320, 480, 640, 800, originalWidth];
        img.sizes = '(max-width: 749px) 230px, clamp(300px, 38vh, 380px)';
        img.srcset = widths.map(width => {
          const candidate = new URL(u.href);
          candidate.searchParams.set('width', String(width));
          return candidate.href + ' ' + width + 'w';
        }).join(', ');
      }
    } catch (_) { /* Keep the configured source for non-CDN assets. */ }
    img.src = source;
  }

  class CapsuleRail extends HTMLElement {
    connectedCallback() {
      if (this._ready) return;
      this._ready = true;

      const designs = this.querySelector('template[data-rail-designs]')?.content.children;
      this.hasDesigns = Boolean(designs);
      this.pendingDetail = null;
      if (designs) {
        this.catalog = Array.from(designs, button => button.dataset.pieceRecord
          ? JSON.parse(button.dataset.pieceRecord)
          : { name: button.textContent.trim() });
      } else {
        const dataEl = this.querySelector('[data-rail-catalog]');
        if (!dataEl) return;
        try {
          this.catalog = JSON.parse(dataEl.textContent || '[]');
        } catch (_) {
          this.catalog = [];
        }
      }
      if (!this.catalog.length) return;

      this.stage = this.querySelector('[data-rail-stage]');
      this.layer = this.querySelector('[data-rail-items]');
      this.progress = this.querySelector('[data-rail-progress]');
      this.reticle = this.querySelector('[data-rail-reticle]');
      this.dockIdx = this.querySelector('[data-rail-dock-idx]');
      this.dockName = this.querySelector('[data-rail-dock-name]');
      this.dockPrice = this.querySelector('[data-rail-dock-price]');
      this.selectedDetails = this.querySelector('[data-rail-selected-cta]');
      this.detail = this.querySelector('[data-rail-detail]');
      this.sheetPanel = this.querySelector('[data-rail-sheet-panel]');
      this.detailImage = this.querySelector('[data-rail-detail-image]');
      this.frontTab = this.querySelector('[data-rail-front-tab]');
      this.backTab = this.querySelector('[data-rail-back-tab]');
      this.sizeRow = this.querySelector('[data-rail-sizes]');
      this.addBtn = this.querySelector('[data-rail-add]');
      this.errorEl = this.querySelector('[data-rail-error]');
      this.motionBtn = this.querySelector('[data-rail-motion]');
      this.prevBtn = this.querySelector('[data-rail-prev]');
      this.nextBtn = this.querySelector('[data-rail-next]');
      this.detailCloseBtn = this.querySelector('[data-rail-detail-close]');

      this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.canHover = window.matchMedia('(hover: hover) and (pointer: fine)');
      this.strings = window.Veltriq?.strings || {};

      this.states = [];
      this.base = this.catalog.map((_, idx) => idx);
      const repeatCount = Math.max(12, Math.ceil(12 / this.base.length) * this.base.length);

      this.width = 0;
      this.itemW = 180;
      this.spacing = 0;
      this.position = 0;
      this.desired = 0;
      this._hasBase = false;
      this.railVelocity = 0;
      this.releaseVelocity = 0;
      this.last = 0;
      this.raf = 0;
      this.drag = null;
      this.suppressClick = false;
      this.lastActivity = performance.now();
      this.active = null;
      this.spotlightState = null;
      this.visible = true;
      this.playing = this.dataset.autoplay !== 'false' && !this.reduced.matches;
      this.selectedProduct = 0;
      this.selectedVariantId = null;
      this.lastProductButton = null;
      this.openedByKeyboard = false;
      this.view = 'front';
      this.flightCleanup = null;
      this.isReturning = false;

      // Extra copies let each garment wrap seamlessly beyond the viewport edges.
      this.layer.replaceChildren();
      for (let i = 0; i < repeatCount; i++) {
        const id = this.base[i % this.base.length];
        const product = this.catalog[id];
        const item = document.createElement('div');
        item.className = 'rail-item';

        const swing = document.createElement('div');
        swing.className = 'swing';

        const button = designs ? designs[id].cloneNode(true) : this.createProductButton(product, i);
        if (designs) {
          button.removeAttribute('data-piece-record');
          if (i >= this.base.length) button.removeAttribute('data-shopify-editor-block');
        }
        swing.append(button);
        item.append(swing);
        this.layer.append(item);

        const isHeavyJersey = !product.isTee;
        const variation = 1 + ((i % 3) - 1) * 0.04;
        const state = {
          item, swing, button, i, id,
          theta: 0, omega: 0,
          hemTheta: 0, hemOmega: 0,
          armLen: (isHeavyJersey ? 0.45 : 0.34) * variation,
          clothMass: (isHeavyJersey ? 1.38 : 0.78) * variation,
          aeroDrag: isHeavyJersey ? 1.95 : 2.55,
          hemStiff: isHeavyJersey ? 24 : 32,
          hemDamp: isHeavyJersey ? 6.6 : 7.4,
          offset: 0, offVel: 0, spread: 0, spreadV: 0, baseX: 0, x: 0,
          _vis: true, _spot: false
        };
        this.states.push(state);

        button.addEventListener('pointermove', (e) => {
          if (e.pointerType === 'mouse' && this.canHover.matches && !this.reduced.matches && !this.drag) {
            const rawMove = Math.max(-28, Math.min(28, e.movementX || 0));
            const impulse = rawMove * (0.0018 / state.clothMass);
            state.omega = Math.max(-0.28, Math.min(0.28, state.omega + impulse));
            state.hemOmega = Math.max(-0.36, Math.min(0.36, state.hemOmega + impulse * 1.32));
            const n = this.states.length;
            const prevS = this.states[(i - 1 + n) % n];
            const nextS = this.states[(i + 1) % n];
            const ripple = impulse * 0.28;
            if (prevS) prevS.omega = Math.max(-0.22, Math.min(0.22, prevS.omega + ripple));
            if (nextS) nextS.omega = Math.max(-0.22, Math.min(0.22, nextS.omega + ripple));
            this.kick();
          }
        });

        button.addEventListener('click', (e) => {
          if (this.suppressClick) {
            e.preventDefault();
            return;
          }
          const byKeyboard = e.detail === 0;
          if (designs) {
            if (this.detail?.open || this.isReturning) return;
            this.selectItem(state);
            if (this.detail) {
              this.pendingDetail = { state, byKeyboard, after: performance.now() + (this.reduced.matches ? 0 : 300) };
            }
          } else if (!this.detail.open && !this.isReturning) {
            this.openProduct(id, button, byKeyboard);
          }
        });
      }

      this.bindEvents();
      this.refreshMotion();
      this.measure();
      if (!this.reduced.matches) {
        for (const s of this.states) {
          if (s === this.spotlightState) continue;
          s.omega = (s.x < this.width / 2 ? -0.22 : 0.22);
        }
      }
      this.awaitInitialGarments();
      this.kick();
    }

    createProductButton(product, index) {
      const button = document.createElement('button');
      button.className = 'piece';
      if (product.isTee) button.classList.add('tee-piece');
      button.type = 'button';
      button.setAttribute('aria-label', `${product.name}: ${this.strings.viewDetails || 'Open product details'}`);
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-expanded', 'false');

      const side = new Image();
      side.className = 'garment side';
      side.alt = '';
      side.width = 640;
      side.height = 800;
      side.decoding = 'async';
      side.loading = index < Math.min(3, this.base.length) ? 'eager' : 'lazy';
      if (index === 0) side.fetchPriority = 'high';
      side.draggable = false;
      setRailThumbnail(side, product.side);

      const front = new Image();
      front.className = 'garment front';
      front.alt = '';
      front.width = 640;
      front.height = 800;
      front.decoding = 'async';
      front.loading = index === 0 ? 'eager' : 'lazy';
      front.draggable = false;
      setRailThumbnail(front, product.front);

      button.append(side, front);
      return button;
    }

    awaitInitialGarments() {
      const n = this.states.length;
      const priorityIndices = [0, 1, n - 1, 2, n - 2, 3, n - 3];
      const imgs = [];
      const seen = new Set();
      for (const rawIdx of priorityIndices) {
        const idx = ((rawIdx % n) + n) % n;
        const st = this.states[idx];
        if (!st) continue;
        const pair = idx === 0
          ? [st.button.querySelector('.front'), st.button.querySelector('.side')]
          : [st.button.querySelector('.side')];
        for (const img of pair) {
          if (img && img.src && !seen.has(img.src)) {
            seen.add(img.src);
            imgs.push(img);
          }
        }
      }

      let done = false;
      const markReady = () => {
        if (done) return;
        done = true;
        this.setAttribute('data-rail-ready', 'true');
        window.dispatchEvent(new CustomEvent('poise:rail-progress', { detail: { ratio: 1 } }));
        window.dispatchEvent(new CustomEvent('poise:rail-ready'));
      };

      if (!imgs.length) {
        markReady();
        return;
      }

      let settled = 0;
      const step = () => {
        settled += 1;
        const ratio = Math.min(1, settled / imgs.length);
        window.dispatchEvent(new CustomEvent('poise:rail-progress', { detail: { ratio } }));
        if (settled >= imgs.length) markReady();
      };

      for (const img of imgs) {
        if (img.complete && img.naturalWidth > 0) {
          step();
        } else if (typeof img.decode === 'function') {
          img.decode().then(step, step);
        } else {
          img.addEventListener('load', step, { once: true });
          img.addEventListener('error', step, { once: true });
        }
      }

      setTimeout(markReady, 1500);
    }

    disconnectedCallback() {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.ro?.disconnect();
      this.io?.disconnect();
      if (this._onVis) document.removeEventListener('visibilitychange', this._onVis);
      this._ready = false;
    }

    bindProductEvents() {
      this.selectedDetails?.addEventListener('click', (e) => {
        const targetState = this.active || this.spotlightState;
        if (targetState) this.openProduct(targetState.id, targetState.button, e.detail === 0);
      });

      this.frontTab.addEventListener('click', () => this.changeView('front'));
      this.backTab.addEventListener('click', () => this.changeView('back'));
      this.frontTab.parentElement?.addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const isRtl = document.documentElement.dir === 'rtl';
        let next = this.view === 'front' ? 'back' : 'front';
        if (e.key === 'Home') next = 'front';
        else if (e.key === 'End') next = 'back';
        else if ((e.key === 'ArrowLeft' && !isRtl) || (e.key === 'ArrowRight' && isRtl)) next = 'front';
        else if ((e.key === 'ArrowRight' && !isRtl) || (e.key === 'ArrowLeft' && isRtl)) next = 'back';
        this.changeView(next);
        (next === 'front' ? this.frontTab : this.backTab).focus({ preventScroll: true });
      });
      this.detailCloseBtn.addEventListener('click', () => this.closeProduct());

      this.detail.addEventListener('click', (e) => {
        if (e.target === this.detail) this.closeProduct();
      });

      this.detail.addEventListener('cancel', (e) => {
        if (!this.reduced.matches) {
          e.preventDefault();
          this.closeProduct();
        }
      });

      this.detail.addEventListener('close', () => {
        if (this.flightCleanup) this.flightCleanup();
        if (this.hasDesigns) this.lastProductButton?.setAttribute('aria-expanded', 'false');
        this.lastActivity = performance.now();
        if (this.openedByKeyboard && this.lastProductButton) {
          this.lastProductButton.focus({ preventScroll: true });
        }
        this.openedByKeyboard = false;
        this.kick();
      });

      this.addBtn.addEventListener('click', () => this.handleAddToCart());
    }

    bindEvents() {
      if (this.detail) this.bindProductEvents();
      this.stage.addEventListener('click', (e) => {
        if (!e.target.closest('.piece') && !this.suppressClick) this.clearSelection();
      });

      this.stage.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        this.drag = {
          id: e.pointerId, startX: e.clientX, startY: e.clientY,
          lastX: e.clientX, lastT: performance.now(), vx: 0, active: false,
          pointerType: e.pointerType
        };
        this.releaseVelocity = 0;
        this.snapPending = false;
        this.lastActivity = performance.now();
      });

      this.stage.addEventListener('pointermove', (e) => {
        if (!this.drag || e.pointerId !== this.drag.id) return;
        const dx = e.clientX - this.drag.startX;
        const dy = e.clientY - this.drag.startY;
        if (!this.drag.active) {
          if (Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)) {
            this.drag = null;
            return;
          }
          if (Math.abs(dx) > 4 && Math.abs(dx) >= Math.abs(dy)) {
            this.drag.active = true;
            this.stage.classList.add('is-dragging');
            try { this.stage.setPointerCapture(e.pointerId); } catch (_) {}
            this.clearSelection();
          }
        }
        if (!this.drag.active) return;
        if (e.cancelable) e.preventDefault();
        const now = performance.now();
        const rawStep = e.clientX - this.drag.lastX;
        const gain = this.drag.pointerType === 'touch' ? 1.18 : 1.05;
        const step = rawStep * gain;
        const delta = Math.max(6, now - this.drag.lastT);
        this.desired += step;
        this.drag.vx = this.drag.vx * 0.55 + (step / delta * 1000) * 0.45;
        if (!this.reduced.matches && this.width > 0) {
          const mid = this.width / 2;
          for (const s of this.states) {
            const prox = Math.max(0, 1 - Math.abs(s.x - mid) / (this.spacing * 2.2));
            if (prox > 0) {
              s.omega = Math.max(-0.28, Math.min(0.28, s.omega - (step * 0.0018 * (0.4 + prox * 0.8))));
            }
          }
        }
        this.drag.lastX = e.clientX;
        this.drag.lastT = now;
        this.kick();
      });

      const endDrag = (e) => {
        if (!this.drag || this.drag.id !== e.pointerId) return;
        if (this.drag.active) {
          const stale = performance.now() - this.drag.lastT > 90;
          const v = stale ? 0 : this.drag.vx;
          this.releaseVelocity = this.reduced.matches ? 0 : Math.max(-1350, Math.min(1350, v));
          this.suppressClick = true;
          setTimeout(() => { this.suppressClick = false; }, 110);
          this.snapPending = true;
        }
        this.drag = null;
        this.stage.classList.remove('is-dragging');
        this.lastActivity = performance.now();
        this.kick();
      };

      this.stage.addEventListener('pointerup', endDrag);
      this.stage.addEventListener('pointercancel', endDrag);

      this.stage.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || Math.abs(e.deltaX) < 1.5) return;
        e.preventDefault();
        this.clearSelection();
        this.releaseVelocity = 0;
        this.desired -= e.deltaX * 0.95;
        this.lastActivity = performance.now();
        this.kick();
      }, { passive: false });

      this.motionBtn.addEventListener('click', () => {
        this.playing = !this.playing;
        this.releaseVelocity = 0;
        this.desired = this.position;
        this.lastActivity = performance.now();
        this.refreshMotion();
        this.kick();
      });

      this.prevBtn.addEventListener('click', () => this.nudge(-1));
      this.nextBtn.addEventListener('click', () => this.nudge(1));

      this.stage.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          this.clearSelection();
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          this.nudge(e.key === 'ArrowRight' ? 1 : -1);
        }
      });

      this.ro = new ResizeObserver(() => this.measure());
      this.ro.observe(this.stage);

      this.io = new IntersectionObserver((entries) => {
        this.visible = entries[0].isIntersecting;
        if (!this.visible) {
          cancelAnimationFrame(this.raf);
          this.raf = 0;
        } else {
          this.kick();
        }
      });
      this.io.observe(this.stage);

      this._onVis = () => {
        if (document.hidden) {
          cancelAnimationFrame(this.raf);
          this.raf = 0;
        } else {
          this.kick();
        }
      };
      document.addEventListener('visibilitychange', this._onVis);
    }

    syncFocusDock(state) {
      if (!state) return;
      const product = this.catalog[state.id];
      if (!product) return;
      const idxStr = `${String(state.id + 1).padStart(2, '0')} / ${String(this.catalog.length).padStart(2, '0')}`;
      if (this.dockIdx) this.dockIdx.textContent = idxStr;
      if (this.dockName) this.dockName.textContent = product.name;
      if (this.dockPrice && product.variants?.[0]) {
        this.dockPrice.textContent = product.variants[0].priceFormatted;
      }
      if (this.reticle) {
        this.reticle.textContent = `ATELIER ${String(state.id + 1).padStart(2, '0')}`;
      }
      if (this.selectedDetails) {
        this.selectedDetails.hidden = false;
        this.selectedDetails.setAttribute('aria-label', `${this.strings.viewDetails || 'Details'}: ${product.name}`);
      }
    }

    selectItem(state) {
      this.pendingDetail = null;
      this.states.forEach((s) => {
        s.item.classList.toggle('is-open', s === state);
        if (this.detail && !this.hasDesigns) s.button.setAttribute('aria-expanded', String(s === state));
      });
      this.active = state;
      this.releaseVelocity = 0;
      this.snapPending = false;
      this.desired = this.position + (this.width / 2 - state.baseX);
      if (!this.reduced.matches) {
        state.omega = (state.baseX < this.width / 2 ? -0.16 : 0.16);
        state.hemOmega = state.omega * 1.25;
      }
      this.lastActivity = performance.now();
      this.syncFocusDock(state);
      this.kick();
    }

    clearSelection() {
      this.pendingDetail = null;
      if (!this.active) return;
      this.states.forEach((s) => {
        s.item.classList.remove('is-open');
        if (this.detail) s.button.setAttribute('aria-expanded', 'false');
      });
      this.active = null;
      this.lastActivity = performance.now();
      this.kick();
    }

    switchView(which) {
      this.view = which;
      const product = this.catalog[this.selectedProduct];
      this.detailImage.src = product[which] || product.front;
      this.detailImage.alt = `${product.name} (${which})`;
      const isFront = which === 'front';
      this.frontTab.setAttribute('aria-selected', String(isFront));
      this.backTab.setAttribute('aria-selected', String(!isFront));
      this.frontTab.setAttribute('tabindex', isFront ? '0' : '-1');
      this.backTab.setAttribute('tabindex', isFront ? '-1' : '0');
      const panel = this.querySelector('[data-rail-tabpanel]');
      const activeTabId = (isFront ? this.frontTab : this.backTab).id;
      if (panel && activeTabId) panel.setAttribute('aria-labelledby', activeTabId);
    }

    changeView(which) {
      if (which === this.view) return;
      this.switchView(which);
      if (!this.reduced.matches) {
        this.detailImage.animate(
          [{ opacity: 0.35, transform: 'scale(.985)' }, { opacity: 1, transform: 'scale(1)' }],
          { duration: 360, easing: 'cubic-bezier(.22,1,.36,1)' }
        );
      }
    }

    renderVariants(product) {
      this.sizeRow.replaceChildren();
      const variants = product.variants || [];
      const firstAvail = variants.find((v) => v.available) || variants[0];
      this.selectedVariantId = firstAvail ? firstAvail.id : null;

      variants.forEach((v) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = v.title === 'Default Title' ? (this.dataset.oneSize || 'OS') : v.title;
        btn.disabled = !v.available;
        btn.setAttribute('aria-pressed', String(v.id === this.selectedVariantId));
        btn.addEventListener('click', () => {
          this.selectedVariantId = v.id;
          this.sizeRow.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
          this.updateVariantUI(v);
          // Tactile confirmation sway on the detail garment image
          if (!this.reduced.matches && this.detailImage) {
            this.detailImage.animate(
              [{ transform: 'rotate(0deg)' }, { transform: 'rotate(-1.8deg) scale(1.015)' }, { transform: 'rotate(0.9deg)' }, { transform: 'rotate(0deg)' }],
              { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' }
            );
          }
        });
        this.sizeRow.append(btn);
      });

      this.updateVariantUI(firstAvail);
    }

    updateVariantUI(variant) {
      const priceEl = this.querySelector('[data-rail-detail-price]');
      const compareEl = this.querySelector('[data-rail-detail-compare]');
      if (variant) {
        priceEl.textContent = variant.priceFormatted;
        if (variant.compareAtFormatted) {
          compareEl.textContent = variant.compareAtFormatted;
          compareEl.hidden = false;
        } else {
          compareEl.hidden = true;
        }
        this.addBtn.disabled = !variant.available;
        this.addBtn.textContent = variant.available
          ? (this.strings.addToCart || 'Add to bag')
          : (this.strings.soldOut || 'Sold out');
      } else {
        priceEl.textContent = this.catalog[this.selectedProduct].previewPrice || this.dataset.noPrice || '';
        compareEl.hidden = true;
        this.addBtn.disabled = true;
        this.addBtn.textContent = this.strings.unavailable || 'Unavailable';
      }
    }

    openProduct(id, button, byKeyboard = false) {
      this.selectedProduct = id;
      this.lastProductButton = button;
      this.openedByKeyboard = Boolean(byKeyboard);
      const product = this.catalog[id];
      this.errorEl.textContent = '';

      this.querySelector('[data-rail-detail-type]').textContent = product.type || '';
      this.querySelector('[data-rail-detail-title]').textContent = product.name;
      this.querySelector('[data-rail-detail-number]').textContent =
        `${String(id + 1).padStart(2, '0')} / ${String(this.catalog.length).padStart(2, '0')}`;

      const linkEl = this.querySelector('[data-rail-product-link]');
      if (linkEl) {
        linkEl.href = product.url || '#';
        linkEl.hidden = !product.url;
      }

      this.renderVariants(product);
      if (this.hasDesigns) {
        const hasVariants = Boolean(product.variants?.length);
        this.sizeRow.hidden = !hasVariants;
        this.detail.querySelector('.size-label').hidden = !hasVariants;
        this.addBtn.hidden = !hasVariants;
        this.frontTab.parentElement.hidden = !product.back;
        this.detail.querySelector('.detail-meta').hidden = !product.type && !product.url;
        button.setAttribute('aria-expanded', 'true');
      }
      this.backTab.hidden = !product.back;
      this.switchView('front');

      this.releaseVelocity = 0;
      this.desired = this.position;
      this.lastActivity = performance.now();

      const start = button.getBoundingClientRect();
      const source = button.closest('.rail-item');
      const front = button.querySelector('.front, .kord-editorial-front');
      const side = button.querySelector('.side, .kord-editorial-side');
      const frontOpacity = Number(getComputedStyle(front).opacity);
      const sideOpacity = Number(getComputedStyle(side).opacity);

      if (!this.reduced.matches) this.detail.classList.add('is-entering');
      this.detail.showModal();
      this.detailCloseBtn.focus({ preventScroll: true });
      if (this.reduced.matches) return;

      const dest = this.detailImage.getBoundingClientRect();
      const aspect = (front.naturalWidth && front.naturalHeight) ? front.naturalWidth / front.naturalHeight : 0.8;
      const initialH = start.height;
      const initialW = initialH * aspect;
      const endH = Math.min(dest.height, dest.width / aspect);
      const endW = endH * aspect;
      const x0 = start.left + start.width / 2 - initialW / 2;
      const y0 = start.top;
      const x1 = dest.left + (dest.width - endW) / 2;
      const y1 = dest.top + (dest.height - endH) / 2;

      const flyer = document.createElement('div');
      flyer.className = 'flight-garment';
      flyer.setAttribute('aria-hidden', 'true');
      const sideCopy = new Image();
      const frontCopy = new Image();
      sideCopy.src = product.side;
      frontCopy.src = product.front;
      sideCopy.alt = '';
      frontCopy.alt = '';
      sideCopy.style.opacity = String(sideOpacity);
      frontCopy.style.opacity = String(frontOpacity);
      flyer.append(sideCopy, frontCopy);
      this.detail.append(flyer);
      source.classList.add('is-flying');

      const duration = 660;
      const ease = 'cubic-bezier(.42,0,.2,1)';
      const travel = flyer.animate([
        { left: `${x0}px`, top: `${y0}px`, width: `${initialW}px`, height: `${initialH}px`, transform: 'rotate(-2deg)' },
        {
          offset: 0.58,
          left: `${x0 + (x1 - x0) * 0.65}px`,
          top: `${y0 + (y1 - y0) * 0.65 - 14}px`,
          width: `${initialW + (endW - initialW) * 0.65}px`,
          height: `${initialH + (endH - initialH) * 0.65}px`,
          transform: 'rotate(1deg)'
        },
        { left: `${x1}px`, top: `${y1}px`, width: `${endW}px`, height: `${endH}px`, transform: 'rotate(0deg)' }
      ], { duration, easing: ease, fill: 'forwards' });

      const flipSide = sideCopy.animate([{ opacity: sideOpacity }, { opacity: 0 }], { duration: 420, easing: 'ease', fill: 'forwards' });
      const flipFront = frontCopy.animate([{ opacity: frontOpacity }, { opacity: 1 }], { duration: 420, easing: 'ease', fill: 'forwards' });

      const cleanup = () => {
        source.classList.remove('is-flying');
        this.detail.classList.remove('is-entering');
        flyer.remove();
        flipSide.cancel();
        flipFront.cancel();
        this.flightCleanup = null;
      };
      this.flightCleanup = cleanup;
      travel.finished.then(() => { if (this.flightCleanup === cleanup) cleanup(); }).catch(() => {});
    }

    closeProduct() {
      if (this.isReturning) return;
      if (this.reduced.matches || this.flightCleanup || !this.lastProductButton) {
        if (this.flightCleanup) this.flightCleanup();
        this.detail.close();
        return;
      }
      const target = this.lastProductButton.getBoundingClientRect();
      const source = this.lastProductButton.closest('.rail-item');
      const imageBox = this.detailImage.getBoundingClientRect();
      if (target.right < 0 || target.left > window.innerWidth || target.bottom < 0 || target.top > window.innerHeight) {
        this.detail.close();
        return;
      }

      this.isReturning = true;
      this.detail.classList.add('is-leaving');
      source.classList.add('is-flying');

      const aspect = this.detailImage.naturalWidth && this.detailImage.naturalHeight
        ? this.detailImage.naturalWidth / this.detailImage.naturalHeight : 0.8;
      const startH = Math.min(imageBox.height, imageBox.width / aspect);
      const startW = startH * aspect;
      const endH = target.height;
      const endW = endH * aspect;
      const x0 = imageBox.left + (imageBox.width - startW) / 2;
      const y0 = imageBox.top + (imageBox.height - startH) / 2;
      const x1 = target.left + target.width / 2 - endW / 2;
      const y1 = target.top;

      const product = this.catalog[this.selectedProduct];
      const flyer = document.createElement('div');
      flyer.className = 'flight-garment';
      flyer.setAttribute('aria-hidden', 'true');
      const front = new Image();
      const side = new Image();
      front.src = product[this.view] || product.front;
      side.src = product.side;
      front.alt = '';
      side.alt = '';
      side.style.opacity = '0';
      flyer.append(front, side);
      this.detail.append(flyer);

      const duration = 800;
      const ease = 'cubic-bezier(.65,0,.35,1)';
      const travel = flyer.animate([
        { left: `${x0}px`, top: `${y0}px`, width: `${startW}px`, height: `${startH}px`, transform: 'rotate(0deg)' },
        { left: `${x1}px`, top: `${y1}px`, width: `${endW}px`, height: `${endH}px`, transform: 'rotate(-2deg)' }
      ], { duration, easing: ease, fill: 'forwards' });

      const turnA = front.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, delay: 490, fill: 'forwards' });
      const turnB = side.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: 490, fill: 'forwards' });

      const cleanup = () => {
        flyer.remove();
        this.detail.classList.remove('is-leaving');
        source.classList.remove('is-flying');
        turnA.cancel();
        turnB.cancel();
        this.isReturning = false;
        this.flightCleanup = null;
      };
      this.flightCleanup = cleanup;
      travel.finished.then(() => {
        if (this.flightCleanup !== cleanup) return;
        this.detail.close();
        cleanup();
      }).catch(() => {});
    }

    async handleAddToCart() {
      if (!this.selectedVariantId) return;
      this.addBtn.disabled = true;
      this.errorEl.textContent = '';
      try {
        if (window.VeltriqCart) {
          await window.VeltriqCart.add([{ id: Number(this.selectedVariantId), quantity: 1 }], { openDrawer: true });
        }
        this.detail.close();
      } catch (err) {
        this.errorEl.textContent = err?.message || this.strings.cartError || 'Unable to add item to bag.';
      } finally {
        this.addBtn.disabled = false;
      }
    }

    measure() {
      this.width = this.stage.clientWidth;
      this.itemW = this.states[0]?.item.offsetWidth || (this.width < 750 ? 136 : 185);
      if (this.width < 750) {
        this.spacing = Math.max(100, this.width * 0.265);
      } else {
        // Keep the cyclic wrap seam strictly offscreen on standard and ultrawide monitors.
        const minForWrap = (this.width + this.itemW * 1.8) / this.states.length;
        this.spacing = Math.max(155, Math.min(220, this.width * 0.118), minForWrap);
      }
      this._hasBase = false;
      this.syncBasePositions();
      if (this.active) {
        const shift = this.width / 2 - this.active.baseX;
        this.position += shift;
        this.desired = this.position;
        this.syncBasePositions();
      }
      this.render();
    }

    syncBasePositions() {
      const n = this.states.length;
      const total = n * this.spacing;
      if (!total) return;
      const halfTotal = total * 0.5;
      const mid = this.width * 0.5;
      for (let i = 0; i < n; i++) {
        const s = this.states[i];
        const nextBaseX = mod(i * this.spacing + this.position + halfTotal, total) - halfTotal + mid;
        if (this._hasBase && Math.abs(nextBaseX - s.baseX) > halfTotal) {
          s.spread = 0;
          s.spreadV = 0;
          s.offset = 0;
          s.offVel = 0;
        }
        s.baseX = nextBaseX;
      }
      this._hasBase = true;
    }

    render() {
      this.syncBasePositions();
      const mid = this.width / 2;
      const itemW = this.itemW;
      const halfW = itemW * 0.5;
      const y = this.width < 750 ? 31 : 44;
      let closest = null;
      let closestDist = Infinity;

      for (let i = 0; i < this.states.length; i++) {
        const s = this.states[i];
        const baseX = s.baseX;
        const x = baseX + s.offset + s.spread;
        s.x = x;
        const dMid = Math.abs(baseX - mid);
        if (dMid < closestDist) {
          closestDist = dMid;
          closest = s;
        }
        const vis = !(x < -itemW || x > this.width + itemW);
        if (s._vis !== vis) {
          s._vis = vis;
          s.item.style.visibility = vis ? 'visible' : 'hidden';
        }
        if (vis) {
          s.item.style.transform = `translate3d(${(x - halfW).toFixed(1)}px,${y}px,0)`;
          s.swing.style.transform = `rotate(${(s.theta * 180 / Math.PI).toFixed(2)}deg)`;
          const drapeLag = s.hemTheta - s.theta;
          s.button.style.transform = Math.abs(drapeLag) > 0.0008
            ? `rotate(${(drapeLag * 92 / Math.PI).toFixed(2)}deg) skewX(${(drapeLag * -44 / Math.PI).toFixed(2)}deg)`
            : '';
        }
      }

      const slowEnough = Math.abs(this.railVelocity) < 120 && !(this.drag && this.drag.active);
      for (let i = 0; i < this.states.length; i++) {
        const s = this.states[i];
        const isSpot = !this.active && slowEnough && s === closest && closestDist < this.spacing * 0.52;
        if (s._spot !== isSpot) {
          s._spot = isSpot;
          s.item.classList.toggle('is-spotlight', isSpot);
        }
        if (this.hasDesigns) {
          const facingFront = s === this.active || isSpot;
          if (s.facingFront !== facingFront) {
            s.facingFront = facingFront;
            s.button.setAttribute('aria-pressed', String(facingFront));
          }
        }
      }

      const dockTarget = this.active || closest;
      if (dockTarget && dockTarget !== this.spotlightState) {
        this.spotlightState = dockTarget;
        this.syncFocusDock(dockTarget);
      }

      const cycle = this.spacing * this.base.length;
      if (cycle > 0) {
        this.progress.style.transform =
          `translate3d(${(mod(-this.position, cycle) / cycle * 300).toFixed(2)}%,0,0)`;
      }
    }

    frame(t) {
      this.raf = 0;
      const dt = Math.min(0.032, (t - (this.last || t)) / 1000);
      this.last = t;
      if (!dt) {
        this.raf = requestAnimationFrame((ts) => this.frame(ts));
        return;
      }
      if (this.detail?.open) {
        this.railVelocity = 0;
        this.desired = this.position;
        return;
      }
      const oldVelocity = this.railVelocity;
      const isDragging = Boolean(this.drag && this.drag.active);
      const mid = this.width / 2;

      if (!isDragging && !this.reduced.matches) {
        if (Math.abs(this.releaseVelocity) > 4) {
          this.desired += this.releaseVelocity * dt;
          this.releaseVelocity *= Math.exp(-3.0 * dt);
        } else {
          this.releaseVelocity = 0;
          if (this.snapPending && this.spotlightState) {
            this.snapPending = false;
            this.desired = this.position + (mid - this.spotlightState.baseX);
          } else if (this.playing && !this.active && t - this.lastActivity > 1500) {
            this.desired -= 14 * dt;
          }
        }
      }

      const nStates = this.states.length;
      const total = nStates * this.spacing;
      const halfTotal = total * 0.5;
      const focusRef = this.active || (this.spotlightState && this.spotlightState._spot ? this.spotlightState : null);
      const distanceFor = (s) => {
        if (!focusRef || s === focusRef || !total) return 0;
        const dx = s.baseX - focusRef.baseX;
        if (Math.abs(dx) < 0.5) return 0;
        const mag = this.active
          ? (this.width < 750 ? 48 : 66)
          : (this.width < 750 ? 34 : 48);
        const seamDist = Math.max(0, halfTotal - Math.abs(s.baseX - mid));
        const seamFade = Math.min(1, seamDist / (this.spacing * 1.45));
        return Math.sign(dx) * mag * seamFade;
      };

      let anyPieceMoving = false;
      if (this.reduced.matches) {
        this.position = this.desired;
        this.railVelocity = 0;
        this.syncBasePositions();
        for (const s of this.states) {
          s.theta = 0; s.omega = 0; s.hemTheta = 0; s.hemOmega = 0;
          s.offset = 0; s.offVel = 0;
          s.spread = distanceFor(s); s.spreadV = 0;
          s.button.style.transform = '';
        }
      } else {
        if (isDragging) {
          const prevPos = this.position;
          const alpha = 1 - Math.exp(-32 * dt);
          this.position += (this.desired - this.position) * alpha;
          this.railVelocity = (this.position - prevPos) / dt;
        } else {
          const a = (this.desired - this.position) * 86 - this.railVelocity * 18.6;
          this.railVelocity += a * dt;
          this.position += this.railVelocity * dt;
        }
        this.syncBasePositions();

        const rodAccel = Math.max(-960, Math.min(960, (this.railVelocity - oldVelocity) / dt));
        const breezeLean = Math.max(-0.042, Math.min(0.042, -this.railVelocity * 0.00022));
        const subDt = dt * 0.5;
        const minGap = this.spacing * 0.84;
        const maxSlip = this.spacing * 0.09;

        for (let stepIdx = 0; stepIdx < 2; stepIdx++) {
          for (let idx = 0; idx < nStates; idx++) {
            const s = this.states[idx];
            const prevS = this.states[(idx - 1 + nStates) % nStates];
            const nextS = this.states[(idx + 1) % nStates];

            const rawPrev = s.baseX - prevS.baseX;
            const rawNext = nextS.baseX - s.baseX;
            const gapPrev = rawPrev > 0 ? rawPrev + (s.offset + s.spread) - (prevS.offset + prevS.spread) : this.spacing;
            const gapNext = rawNext > 0 ? rawNext + (nextS.offset + nextS.spread) - (s.offset + s.spread) : this.spacing;
            let shoulderPush = 0;
            if (gapPrev < minGap) shoulderPush += (minGap - gapPrev) * 20;
            if (gapNext < minGap) shoulderPush -= (minGap - gapNext) * 20;

            const dest = distanceFor(s);
            s.spreadV += (64 * (dest - s.spread) - 16 * s.spreadV) * subDt;
            s.spread += s.spreadV * subDt;

            const prevOffVel = s.offVel;
            const collarRestore = -42 * s.offset - 13 * s.offVel;
            const inertiaSlip = -rodAccel * 0.24 * s.clothMass;
            s.offVel += (collarRestore + inertiaSlip + shoulderPush) * subDt;
            s.offset = Math.max(-maxSlip, Math.min(maxSlip, s.offset + s.offVel * subDt));
            const pivotAccel = rodAccel + (s.offVel - prevOffVel) / subDt;

            // 2-DOF Compound Articulated Hanger + Lower Garment Drape (Symplectic Velocity-Verlet)
            const calcUpperTorque = (th, om, hTh) => (
              -(9.81 / s.armLen) * Math.sin(th - breezeLean)
              - (pivotAccel / 1780) * Math.cos(th) * (0.64 + 0.36 * s.clothMass)
              - 4.6 * om
              - s.aeroDrag * om * Math.abs(om)
              + (hTh - th) * 3.2
            );
            const calcHemTorque = (th, om, hTh, hOm) => (
              -s.hemStiff * (hTh - th)
              - s.hemDamp * (hOm - om)
              - (pivotAccel / 2250) * s.clothMass
            );

            const a1 = calcUpperTorque(s.theta, s.omega, s.hemTheta);
            const ah1 = calcHemTorque(s.theta, s.omega, s.hemTheta, s.hemOmega);
            const nextTheta = Math.max(-0.135, Math.min(0.135, s.theta + s.omega * subDt + 0.5 * a1 * subDt * subDt));
            const nextHem = Math.max(-0.18, Math.min(0.18, s.hemTheta + s.hemOmega * subDt + 0.5 * ah1 * subDt * subDt));
            const a2 = calcUpperTorque(nextTheta, s.omega + a1 * subDt, nextHem);
            const ah2 = calcHemTorque(nextTheta, s.omega + a1 * subDt, nextHem, s.hemOmega + ah1 * subDt);

            s.theta = nextTheta;
            s.hemTheta = nextHem;
            s.omega = Math.max(-0.9, Math.min(0.9, s.omega + 0.5 * (a1 + a2) * subDt));
            s.hemOmega = Math.max(-1.1, Math.min(1.1, s.hemOmega + 0.5 * (ah1 + ah2) * subDt));
          }
        }

        for (const s of this.states) {
          const dest = distanceFor(s);
          if (
            Math.abs(s.theta) > 0.0014
            || Math.abs(s.omega) > 0.002
            || Math.abs(s.hemTheta - s.theta) > 0.0014
            || Math.abs(dest - s.spread) > 0.25
            || Math.abs(s.offset) > 0.25
          ) {
            anyPieceMoving = true;
          }
        }
      }

      this.render();

      const pending = this.pendingDetail;
      if (pending && t >= pending.after && Math.abs(this.position - this.desired) < 1.5) {
        this.pendingDetail = null;
        this.openProduct(pending.state.id, pending.state.button, pending.byKeyboard);
        return;
      }
      const railMoving = isDragging
        || this.pendingDetail
        || this.playing
        || this.snapPending
        || Math.abs(this.desired - this.position) > 0.12
        || Math.abs(this.railVelocity) > 0.4
        || Math.abs(this.releaseVelocity) > 0.4
        || anyPieceMoving;

      if (railMoving && this.visible && !document.hidden) {
        this.raf = requestAnimationFrame((ts) => this.frame(ts));
      }
    }

    kick() {
      if (!this.raf && this.visible && !document.hidden) {
        this.last = 0;
        this.raf = requestAnimationFrame((ts) => this.frame(ts));
      }
    }

    refreshMotion() {
      this.motionBtn.textContent = this.playing ? 'Ⅱ' : '▶';
      this.motionBtn.setAttribute('aria-pressed', String(this.playing));
      const label = this.playing
        ? (this.strings.pauseAutoplay || 'Pause autoplay')
        : (this.strings.resumeAutoplay || 'Resume autoplay');
      this.motionBtn.setAttribute('aria-label', label);
      this.motionBtn.title = label;
    }

    nudge(direction) {
      this.clearSelection();
      const curBase = this.spotlightState ? this.spotlightState.baseX : this.width / 2;
      this.desired = this.position + (this.width / 2 - curBase) - direction * this.spacing;
      this.lastActivity = performance.now();
      this.releaseVelocity = 0;
      this.snapPending = false;
      this.kick();
    }
  }

  customElements.define('capsule-rail', CapsuleRail);
})();
