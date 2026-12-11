(() => {
  if (customElements.get('footwear-orbit')) return;

  const wrap = (v, m) => ((v % m) + m) % m;
  const shortDist = (v, m) => wrap(v + m / 2, m) - m / 2;

  class FootwearOrbit extends HTMLElement {
    connectedCallback() {
      if (this._ready) return;
      this._ready = true;

      const dataEl = this.querySelector('[data-orbit-catalog]');
      if (!dataEl) return;
      try {
        this.catalog = JSON.parse(dataEl.textContent || '[]');
      } catch (_) {
        this.catalog = [];
      }
      if (!this.catalog.length) return;

      this.n = this.catalog.length;
      this.orbit = this.querySelector('[data-orbit-stage]');
      this.items = this.querySelector('[data-orbit-items]');
      this.detail = this.querySelector('[data-orbit-detail]');
      this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.strings = window.Veltriq?.strings || {};

      this.buttons = [];
      this.current = 0;
      this.target = 0;
      this.velocity = 0;
      this.index = 0;
      this.selectedVariantId = null;
      this.drag = null;
      this.suppress = false;
      this.lastFrame = 0;
      this.frameId = 0;
      this.settleTimer = 0;
      this.pendingSettle = false;
      this.visible = true;
      this.playing = this.dataset.autoplay !== 'false' && !this.reduced.matches;
      this.autoTimer = 0;
      this.lastFocus = null;
      this.hovering = false;

      this.items.replaceChildren();
      for (let i = 0; i < this.n; i++) {
        const b = document.createElement('button');
        b.className = 'orbit-shoe';
        b.type = 'button';
        b.setAttribute('aria-label', this.catalog[i].name);

        const img = new Image();
        img.src = this.catalog[i].image;
        img.alt = '';
        img.width = 1000;
        img.height = 570;
        img.decoding = 'async';
        img.loading = i < 3 ? 'eager' : 'lazy';
        if (i === 0) img.fetchPriority = 'high';
        img.draggable = false;

        b.append(img);
        this.items.append(b);
        this.buttons.push(b);

        b.addEventListener('pointermove', (e) => {
          if (e.pointerType !== 'mouse' || this.drag || this.reduced.matches) return;
          const rect = b.getBoundingClientRect();
          const x = Math.max(-1, Math.min(1, (e.clientX - rect.left) / rect.width * 2 - 1));
          const y = Math.max(-1, Math.min(1, (e.clientY - rect.top) / rect.height * 2 - 1));
          b.style.setProperty('--hover-x', (x * 3).toFixed(1) + 'px');
          b.style.setProperty('--hover-y', (y * 2).toFixed(1) + 'px');
          b.style.setProperty('--hover-rotate', (-2 + x * 2).toFixed(1) + 'deg');
        });

        b.addEventListener('pointerleave', () => {
          b.style.removeProperty('--hover-x');
          b.style.removeProperty('--hover-y');
          b.style.removeProperty('--hover-rotate');
        });

        b.addEventListener('click', (e) => {
          if (this.suppress) { e.preventDefault(); return; }
          if (i !== this.index) this.go(i);
          else this.openDetail();
        });
      }

      this.bindEvents();
      this.updateIndex(0, false);
      this.render();
      this.restartAuto();
    }

    disconnectedCallback() {
      cancelAnimationFrame(this.frameId);
      this.frameId = 0;
      clearTimeout(this.autoTimer);
      clearTimeout(this.settleTimer);
      this.ro?.disconnect();
      this.io?.disconnect();
      if (this._onVis) document.removeEventListener('visibilitychange', this._onVis);
      this._ready = false;
    }

    triggerSettleWave() {
      if (this.reduced.matches) return;
      clearTimeout(this.settleTimer);
      this.buttons.forEach((btn, idx) => {
        btn.classList.remove('is-settling', 'is-neighbor-recoil');
        void btn.offsetWidth;
        const dist = Math.abs(shortDist(idx - this.index, this.n));
        if (idx === this.index) {
          btn.classList.add('is-settling');
        } else if (dist === 1) {
          btn.classList.add('is-neighbor-recoil');
        }
      });
      this.orbit.classList.remove('is-floor-pulse');
      void this.orbit.offsetWidth;
      this.orbit.classList.add('is-floor-pulse');
      this.settleTimer = setTimeout(() => {
        this.buttons.forEach((btn) => btn.classList.remove('is-settling', 'is-neighbor-recoil'));
        this.orbit.classList.remove('is-floor-pulse');
      }, 680);
    }

    bindEvents() {
      this.orbit.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') { this.hovering = true; clearTimeout(this.autoTimer); }
      });
      this.orbit.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse') { this.hovering = false; this.restartAuto(); }
      });

      this.orbit.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        this.drag = {
          id: e.pointerId, x: e.clientX, y: e.clientY,
          lastX: e.clientX, lastT: performance.now(), start: this.target, vx: 0, active: false
        };
        this.velocity = 0;
        clearTimeout(this.autoTimer);
      });

      this.orbit.addEventListener('pointermove', (e) => {
        if (!this.drag || e.pointerId !== this.drag.id) return;
        const dx = e.clientX - this.drag.x;
        const dy = e.clientY - this.drag.y;
        if (!this.drag.active) {
          if (Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)) {
            this.drag = null;
            this.restartAuto();
            return;
          }
          if (Math.abs(dx) > 4 && Math.abs(dx) >= Math.abs(dy)) {
            this.drag.active = true;
            this.orbit.classList.add('dragging');
            try { this.orbit.setPointerCapture(e.pointerId); } catch (_) {}
          }
        }
        if (!this.drag.active) return;
        e.preventDefault();
        const time = performance.now();
        const elapsed = Math.max(8, time - this.drag.lastT);
        this.drag.vx = this.drag.vx * 0.65 + ((e.clientX - this.drag.lastX) / elapsed) * 0.35;
        this.drag.lastX = e.clientX;
        this.drag.lastT = time;
        const unit = Math.max(115, Math.min(240, this.orbit.clientWidth * 0.22));
        const dirSign = this.isRtl() ? -1 : 1;
        this.target = this.drag.start - dirSign * (dx / unit);
        this.kick();
      });

      const endDrag = (e) => {
        if (!this.drag || e.pointerId !== this.drag.id) return;
        const d = this.drag;
        this.drag = null;
        this.orbit.classList.remove('dragging');
        if (d.active) {
          const unit = Math.max(115, Math.min(240, this.orbit.clientWidth * 0.22));
          const dirSign = this.isRtl() ? -1 : 1;
          const momentum = Math.max(-1.2, Math.min(1.2, -dirSign * d.vx * 140 / unit));
          let landing = Math.round(this.target + momentum);
          const base = Math.round(d.start);
          landing = Math.max(base - 2, Math.min(base + 2, landing));
          this.suppress = true;
          setTimeout(() => { this.suppress = false; }, 120);
          this.pendingSettle = true;
          this.moveTo(landing);
        } else {
          this.restartAuto();
        }
      };

      this.orbit.addEventListener('pointerup', endDrag);
      this.orbit.addEventListener('pointercancel', endDrag);

      this.orbit.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          e.key === 'ArrowRight' ? this.next() : this.prev();
        }
      });

      this.querySelector('[data-orbit-prev]')?.addEventListener('click', () => this.prev());
      this.querySelector('[data-orbit-next]')?.addEventListener('click', () => this.next());
      this.querySelector('[data-orbit-open-details]')?.addEventListener('click', () => this.openDetail());
      this.querySelector('[data-orbit-close-detail]')?.addEventListener('click', () => this.detail.close());
      this.querySelector('[data-orbit-detail-prev]')?.addEventListener('click', () => this.prev());
      this.querySelector('[data-orbit-detail-next]')?.addEventListener('click', () => this.next());

      this.detail.addEventListener('close', () => {
        if (this.lastFocus) this.lastFocus.focus({ preventScroll: true });
        this.restartAuto();
      });

      const playBtn = this.querySelector('[data-orbit-play]');
      const syncPlay = () => {
        if (!playBtn) return;
        playBtn.setAttribute('aria-pressed', String(this.playing));
        playBtn.setAttribute('aria-label', this.playing ? (this.strings.pauseAutoplay || 'Pause autoplay') : (this.strings.resumeAutoplay || 'Resume autoplay'));
        playBtn.textContent = this.playing ? 'Ⅱ' : '▶';
      };
      syncPlay();
      playBtn?.addEventListener('click', () => {
        this.playing = !this.playing;
        syncPlay();
        this.restartAuto();
      });

      this.querySelector('[data-orbit-add]')?.addEventListener('click', () => this.handleAddToCart(true));
      this.querySelector('[data-orbit-quick-add]')?.addEventListener('click', () => this.handleAddToCart(false));

      this.ro = new ResizeObserver(() => { this.render(); this.kick(); });
      this.ro.observe(this.orbit);

      this.io = new IntersectionObserver((entries) => {
        this.visible = entries[0].isIntersecting;
        if (this.visible) { this.render(); this.kick(); this.restartAuto(); }
        else { cancelAnimationFrame(this.frameId); this.frameId = 0; clearTimeout(this.autoTimer); }
      });
      this.io.observe(this.orbit);

      this._onVis = () => {
        if (document.hidden) { cancelAnimationFrame(this.frameId); this.frameId = 0; clearTimeout(this.autoTimer); }
        else { this.kick(); this.restartAuto(); }
      };
      document.addEventListener('visibilitychange', this._onVis);
    }

    isRtl() {
      return getComputedStyle(this).direction === 'rtl';
    }

    render() {
      const w = this.orbit.clientWidth;
      const h = this.orbit.clientHeight;
      const stacked = w < 1024;
      const compact = w < 750;
      const rtl = this.isRtl();
      const cx = stacked ? w * 0.5 : w * (rtl ? 0.37 : 0.63);
      const cy = h * (compact ? 0.46 : (stacked ? 0.43 : 0.45));
      const rx = w * (compact ? 0.30 : (stacked ? 0.32 : 0.25));
      const ry = h * (compact ? 0.085 : (stacked ? 0.11 : 0.14));

      const frontY = cy + ry;
      this.orbit.style.setProperty('--pedestal-x', `${cx.toFixed(1)}px`);
      this.orbit.style.setProperty('--pedestal-y', `${(frontY + (compact ? 30 : 58)).toFixed(1)}px`);

      this.buttons.forEach((b, i) => {
        const r = shortDist(i - this.current, this.n);
        const a = (r / this.n) * Math.PI * 2;
        const depth = (Math.cos(a) + 1) * 0.5;
        const x = cx + (rtl ? -rx : rx) * Math.sin(a);
        const y = cy + ry * Math.cos(a);
        const sc = compact
          ? (0.5 + 0.54 * depth)
          : (stacked ? (0.48 + 0.58 * depth) : (0.48 + 0.64 * depth));
        const opacity = compact
          ? (0.38 + 0.62 * Math.pow(depth, 0.8))
          : (0.38 + 0.62 * Math.pow(depth, 0.75));
        const z = 20 + Math.round(depth * 80);
        b.classList.toggle('is-active', i === this.index);
        b.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0) translate(-50%,-50%) rotate(${((rtl ? a : -a) * 2.2).toFixed(2)}deg) scale(${sc.toFixed(3)})`;
        b.style.opacity = opacity.toFixed(3);
        b.style.zIndex = z;
        b.style.visibility = opacity < 0.02 ? 'hidden' : 'visible';
        b.tabIndex = depth > 0.35 ? 0 : -1;
      });
    }

    animate(t) {
      this.frameId = 0;
      const dt = Math.min(0.034, (t - (this.lastFrame || t)) / 1000);
      this.lastFrame = t;
      if (this.reduced.matches) {
        this.current = this.target;
        this.velocity = 0;
      } else {
        for (let j = 0; j < 3; j++) {
          const h = dt / 3;
          const a = -85 * (this.current - this.target) - 2 * Math.sqrt(85) * this.velocity;
          this.velocity += a * h;
          this.current += this.velocity * h;
        }
      }
      if (Math.abs(this.current - this.target) < 0.004 && Math.abs(this.velocity) < 0.04 && !this.drag) {
        if (this.pendingSettle) {
          this.pendingSettle = false;
          this.triggerSettleWave();
        }
      }
      if (Math.abs(this.current - this.target) < 0.0004 && Math.abs(this.velocity) < 0.001 && !this.drag) {
        this.current = this.target;
        this.velocity = 0;
      }
      this.render();
      if (this.visible && !document.hidden && (this.drag || this.velocity || Math.abs(this.current - this.target) > 0.0004)) {
        this.frameId = requestAnimationFrame((ts) => this.animate(ts));
      }
    }

    kick() {
      if (!this.frameId && this.visible && !document.hidden) {
        this.lastFrame = 0;
        this.frameId = requestAnimationFrame((ts) => this.animate(ts));
      }
    }

    refreshSizes() {
      const product = this.catalog[this.index];
      const variants = product.variants || [];
      const oneSizeLabel = this.dataset.oneSize || 'OS';
      if (variants.length === 1 && variants[0].available && this.selectedVariantId === null) {
        const onlyTitle = variants[0].title;
        if (onlyTitle === 'Default Title' || onlyTitle === oneSizeLabel || onlyTitle === 'One Size') {
          this.selectedVariantId = variants[0].id;
        }
      }

      for (const sel of ['[data-orbit-sizes]', '[data-orbit-detail-sizes]']) {
        const root = this.querySelector(sel);
        if (!root) continue;
        root.replaceChildren();
        variants.forEach((v) => {
          const b = document.createElement('button');
          b.type = 'button';
          const displayTitle = v.title === 'Default Title' ? oneSizeLabel : v.title;
          b.textContent = displayTitle;
          b.disabled = !v.available;
          b.setAttribute('aria-label', `${this.dataset.sizePrefix || 'Size'} ${displayTitle}`);
          b.setAttribute('aria-pressed', String(this.selectedVariantId === v.id));
          b.addEventListener('click', () => {
            this.selectedVariantId = v.id;
            this.refreshSizes();
            this.syncVariantPrice(v);
            this.triggerSettleWave();
          });
          root.append(b);
        });
      }

      const selectedVariant = variants.find((v) => v.id === this.selectedVariantId);
      const selectedBadge = this.querySelector('[data-orbit-selected-val]');
      if (selectedBadge) {
        selectedBadge.textContent = selectedVariant
          ? (selectedVariant.title === 'Default Title' ? oneSizeLabel : selectedVariant.title)
          : '';
      }
      const canAdd = Boolean(selectedVariant && selectedVariant.available);
      for (const btnSel of ['[data-orbit-add]', '[data-orbit-quick-add]']) {
        const btn = this.querySelector(btnSel);
        if (!btn) continue;
        btn.disabled = !canAdd;
        btn.textContent = canAdd
          ? (this.strings.addToCart || 'Add to bag')
          : (this.strings.selectSize || 'Select a size');
      }
    }

    syncVariantPrice(variant) {
      if (!variant) return;
      const stagePrice = this.querySelector('[data-orbit-price]');
      const detailPrice = this.querySelector('[data-orbit-detail-price]');
      const detailCompare = this.querySelector('[data-orbit-detail-compare]');
      if (stagePrice) stagePrice.textContent = variant.priceFormatted;
      if (detailPrice) detailPrice.textContent = variant.priceFormatted;
      if (detailCompare) {
        if (variant.compareAtFormatted) {
          detailCompare.textContent = variant.compareAtFormatted;
          detailCompare.hidden = false;
        } else {
          detailCompare.hidden = true;
        }
      }
    }

    updateIndex(i, announce = true) {
      i = wrap(i, this.n);
      const changed = i !== this.index;
      this.index = i;
      if (changed) this.selectedVariantId = null;

      const p = this.catalog[i];
      const numStr = String(i + 1).padStart(2, '0');
      const totalStr = String(this.n).padStart(2, '0');
      this.querySelector('[data-orbit-index-label]').textContent = `${numStr} / ${totalStr}`;
      this.querySelector('[data-orbit-nav-number]').textContent = numStr;
      this.querySelector('[data-orbit-nav-total]').textContent = totalStr;
      this.querySelector('[data-orbit-track-fill]').style.transform = `scaleX(${(i + 1) / this.n})`;
      this.querySelector('[data-orbit-name]').textContent = p.name;
      this.querySelector('[data-orbit-price]').textContent = p.priceFormatted;
      const catEl = this.querySelector('[data-orbit-category]');
      if (catEl) catEl.textContent = p.category || this.dataset.kickerPrefix || '';

      if (changed && announce) {
        const live = this.querySelector('[data-orbit-live]');
        if (live) live.textContent = `${p.name} ${p.priceFormatted}`;
      }
      this.refreshSizes();
      if (this.detail.open) this.updateDetail();
    }

    restartAuto() {
      clearTimeout(this.autoTimer);
      if (this.playing && !this.reduced.matches && !this.hovering) {
        this.autoTimer = setTimeout(() => {
          if (!this.drag && !this.detail.open && !document.hidden) this.moveTo(Math.round(this.target) + 1);
          else this.restartAuto();
        }, 6500);
      }
    }

    moveTo(t) {
      const nextIdx = wrap(Math.round(t), this.n);
      if (nextIdx !== this.index) this.pendingSettle = true;
      this.target = t;
      this.updateIndex(Math.round(t));
      this.kick();
      this.restartAuto();
    }
    go(i) { const delta = shortDist(i - this.index, this.n); this.moveTo(Math.round(this.target) + delta); }
    prev() { this.moveTo(Math.round(this.target) - 1); }
    next() { this.moveTo(Math.round(this.target) + 1); }

    openDetail() {
      this.lastFocus = document.activeElement;
      this.updateDetail();
      this.detail.showModal();
      this.querySelector('[data-orbit-close-detail]')?.focus();
      this.restartAuto();
    }

    updateDetail() {
      const p = this.catalog[this.index];
      const numStr = String(this.index + 1).padStart(2, '0');
      const totalStr = String(this.n).padStart(2, '0');
      this.querySelector('[data-orbit-detail-title]').textContent = p.name;
      this.querySelector('[data-orbit-detail-price]').textContent = p.priceFormatted;
      const cmp = this.querySelector('[data-orbit-detail-compare]');
      if (cmp) {
        if (p.compareAtFormatted) { cmp.textContent = p.compareAtFormatted; cmp.hidden = false; }
        else cmp.hidden = true;
      }
      const img = this.querySelector('[data-orbit-detail-image]');
      img.src = p.image;
      img.alt = p.name;
      const kickerBase = p.category || this.dataset.kickerPrefix || 'ATELIER OBJECTS';
      this.querySelector('[data-orbit-detail-kicker]').textContent = `${kickerBase} / ${numStr}`;
      this.querySelector('[data-orbit-detail-index]').textContent = `${numStr} / ${totalStr}`;
      const link = this.querySelector('[data-orbit-product-link]');
      if (link) { link.href = p.url || '#'; link.hidden = !p.url; }
      const err = this.querySelector('[data-orbit-error]');
      if (err) err.textContent = '';
    }

    async handleAddToCart(closeDialog) {
      if (!this.selectedVariantId) return;
      const errEl = this.querySelector('[data-orbit-error]');
      if (errEl) errEl.textContent = '';
      try {
        if (window.VeltriqCart) {
          await window.VeltriqCart.add([{ id: Number(this.selectedVariantId), quantity: 1 }], { openDrawer: true });
        }
        if (closeDialog && this.detail.open) this.detail.close();
      } catch (err) {
        if (errEl) errEl.textContent = err?.message || this.strings.cartError || 'Unable to add item.';
      }
    }
  }

  customElements.define('footwear-orbit', FootwearOrbit);
})();
