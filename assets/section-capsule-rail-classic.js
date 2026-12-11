(() => {
  if (customElements.get('capsule-rail-classic')) return;

  const mod = (x, n) => ((x % n) + n) % n;

  class CapsuleRailClassic extends HTMLElement {
    connectedCallback() {
      if (this._ready) return;
      this._ready = true;

      const dataEl = this.querySelector('[data-rail-catalog]');
      if (!dataEl) return;
      try {
        this.catalog = JSON.parse(dataEl.textContent || '[]');
      } catch (_) {
        this.catalog = [];
      }
      if (!this.catalog.length) return;

      this.stage = this.querySelector('[data-rail-stage]');
      this.layer = this.querySelector('[data-rail-items]');
      this.progress = this.querySelector('[data-rail-progress]');
      this.selectedDetails = this.querySelector('[data-rail-selected-cta]');
      this.detail = this.querySelector('[data-rail-detail]');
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
      this.visible = true;
      this.playing = this.dataset.autoplay !== 'false' && !this.reduced.matches;
      this.selectedProduct = 0;
      this.selectedVariantId = null;
      this.lastProductButton = null;
      this.view = 'front';
      this.flightCleanup = null;
      this.isReturning = false;

      this.layer.replaceChildren();
      for (let i = 0; i < repeatCount; i++) {
        const id = this.base[i % this.base.length];
        const product = this.catalog[id];
        const item = document.createElement('div');
        item.className = 'rail-item';

        const swing = document.createElement('div');
        swing.className = 'swing';

        const button = document.createElement('button');
        button.className = 'piece';
        if (product.isTee) button.classList.add('tee-piece');
        button.type = 'button';
        button.setAttribute('aria-label', `${product.name}: ${this.strings.viewDetails || 'Open product details'}`);
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-expanded', 'false');

        const side = new Image();
        side.className = 'garment side';
        side.src = product.side;
        side.alt = '';
        side.width = 640;
        side.height = 800;
        side.decoding = 'async';
        side.loading = i < 8 ? 'eager' : 'lazy';
        if (i === 0) side.fetchPriority = 'high';
        side.draggable = false;

        const front = new Image();
        front.className = 'garment front';
        front.src = product.front;
        front.alt = '';
        front.width = 640;
        front.height = 800;
        front.decoding = 'async';
        front.loading = i < 6 ? 'eager' : 'lazy';
        front.draggable = false;

        button.append(side, front);
        swing.append(button);
        item.append(swing);
        this.layer.append(item);

        const state = {
          item, swing, button, i, id,
          theta: 0, omega: 0, phase: i * 0.29,
          offset: 0, offVel: 0, spread: 0, spreadV: 0, baseX: 0, x: 0,
          _vis: true
        };
        this.states.push(state);

        button.addEventListener('pointermove', (e) => {
          if (e.pointerType === 'mouse' && this.canHover.matches && !this.reduced.matches && !this.drag && this.active === state) {
            state.omega = Math.max(-0.25, Math.min(0.25, state.omega + (e.movementX || 0) * 0.0012));
            this.kick();
          }
        });

        button.addEventListener('click', (e) => {
          if (this.suppressClick) {
            e.preventDefault();
            return;
          }
          if (this.active === state) {
            this.openProduct(id, button);
          } else {
            this.selectItem(state);
          }
        });
      }

      this.bindEvents();
      this.refreshMotion();
      this.measure();
      this.setAttribute('data-rail-ready', 'true');
      window.dispatchEvent(new CustomEvent('poise:rail-ready'));
      this.kick();
    }

    disconnectedCallback() {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.ro?.disconnect();
      this.io?.disconnect();
      if (this._onVis) document.removeEventListener('visibilitychange', this._onVis);
      this._ready = false;
    }

    bindEvents() {
      this.selectedDetails.addEventListener('click', () => {
        if (this.active) this.openProduct(this.active.id, this.active.button);
      });

      this.stage.addEventListener('click', (e) => {
        if (!e.target.closest('.piece') && !this.suppressClick) this.clearSelection();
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

      this.detail.addEventListener('cancel', (e) => {
        if (!this.reduced.matches) {
          e.preventDefault();
          this.closeProduct();
        }
      });

      this.detail.addEventListener('close', () => {
        if (this.flightCleanup) this.flightCleanup();
        this.lastActivity = performance.now();
        if (this.lastProductButton) this.lastProductButton.focus({ preventScroll: true });
      });

      this.addBtn.addEventListener('click', () => this.handleAddToCart());

      this.stage.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        this.drag = {
          id: e.pointerId, startX: e.clientX, startY: e.clientY,
          lastX: e.clientX, lastT: performance.now(), vx: 0, active: false,
          pointerType: e.pointerType
        };
        this.releaseVelocity = 0;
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
        const gain = this.drag.pointerType === 'touch' ? 1.18 : 1.05;
        const step = (e.clientX - this.drag.lastX) * gain;
        const delta = Math.max(6, now - this.drag.lastT);
        this.desired += step;
        this.drag.vx = this.drag.vx * 0.55 + (step / delta * 1000) * 0.45;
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
        }
        this.drag = null;
        this.stage.classList.remove('is-dragging');
        this.lastActivity = performance.now();
        this.kick();
      };

      this.stage.addEventListener('pointerup', endDrag);
      this.stage.addEventListener('pointercancel', endDrag);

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

    selectItem(state) {
      this.states.forEach((s) => {
        s.item.classList.toggle('is-open', s === state);
        s.button.setAttribute('aria-expanded', String(s === state));
      });
      this.active = state;
      this.releaseVelocity = 0;
      this.desired = this.position;
      if (this.width < 750) {
        this.desired += Math.max(-160, Math.min(160, this.width / 2 - state.x));
      } else {
        this.desired += Math.max(-160, Math.min(160, Math.max(150, Math.min(this.width - 150, state.x)) - state.x));
      }
      this.lastActivity = performance.now();
      this.selectedDetails.hidden = false;
      this.selectedDetails.setAttribute('aria-label', `${this.strings.viewDetails || 'Details'}: ${this.catalog[state.id].name}`);
      this.kick();
    }

    clearSelection() {
      if (!this.active) return;
      this.states.forEach((s) => {
        s.item.classList.remove('is-open');
        s.button.setAttribute('aria-expanded', 'false');
      });
      this.active = null;
      this.selectedDetails.hidden = true;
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
        this.addBtn.disabled = true;
        this.addBtn.textContent = this.strings.unavailable || 'Unavailable';
      }
    }

    openProduct(id, button) {
      this.selectedProduct = id;
      this.lastProductButton = button;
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
      this.backTab.hidden = !product.back;
      this.switchView('front');

      this.releaseVelocity = 0;
      this.desired = this.position;
      this.lastActivity = performance.now();

      const start = button.getBoundingClientRect();
      const source = button.closest('.rail-item');
      const front = button.querySelector('.front');
      const side = button.querySelector('.side');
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

      const duration = 1080;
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

      const bgRgb = document.documentElement.dataset.colorMode === 'dark' ? '23,22,20' : '248,247,244';
      const bg = this.detail.animate(
        [{ backgroundColor: `rgba(${bgRgb},0)` }, { backgroundColor: `rgba(${bgRgb},1)` }],
        { duration: 760, easing: 'ease-in-out', fill: 'forwards' }
      );
      const flipSide = sideCopy.animate([{ opacity: sideOpacity }, { opacity: 0 }], { duration: 420, easing: 'ease', fill: 'forwards' });
      const flipFront = frontCopy.animate([{ opacity: frontOpacity }, { opacity: 1 }], { duration: 420, easing: 'ease', fill: 'forwards' });

      const cleanup = () => {
        source.classList.remove('is-flying');
        this.detail.classList.remove('is-entering');
        flyer.remove();
        bg.cancel();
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

      const bgRgb = document.documentElement.dataset.colorMode === 'dark' ? '23,22,20' : '248,247,244';
      const bg = this.detail.animate(
        [{ backgroundColor: `rgba(${bgRgb},1)` }, { backgroundColor: `rgba(${bgRgb},0)` }],
        { duration, easing: 'ease-in-out', fill: 'forwards' }
      );
      const fade = this.detail.querySelector('.detail-info').animate(
        [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(10px)' }],
        { duration: 260, fill: 'forwards', easing: 'ease-in' }
      );
      const closeFade = this.detailCloseBtn.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' });
      const turnA = front.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, delay: 490, fill: 'forwards' });
      const turnB = side.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: 490, fill: 'forwards' });

      const cleanup = () => {
        flyer.remove();
        this.detail.classList.remove('is-leaving');
        source.classList.remove('is-flying');
        bg.cancel();
        fade.cancel();
        closeFade.cancel();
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
      this.itemW = this.states[0]?.item.offsetWidth || (this.width < 750 ? 148 : 180);
      if (this.width < 750) {
        this.spacing = Math.max(104, this.width * 0.28);
      } else {
        const minForWrap = (this.width + this.itemW * 1.8) / this.states.length;
        this.spacing = Math.max(140, Math.min(185, this.width * 0.105), minForWrap);
      }
      this._hasBase = false;
      this.syncBasePositions();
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
      const itemW = this.itemW;
      const halfW = itemW * 0.5;
      const y = this.width < 750 ? 27.5 : 36;
      for (let i = 0; i < this.states.length; i++) {
        const s = this.states[i];
        const x = s.baseX + s.offset + s.spread;
        s.x = x;
        const vis = !(x < -itemW || x > this.width + itemW);
        if (s._vis !== vis) {
          s._vis = vis;
          s.item.style.visibility = vis ? 'visible' : 'hidden';
        }
        if (vis) {
          s.item.style.transform = `translate3d(${(x - halfW).toFixed(1)}px,${y}px,0)`;
          s.swing.style.transform = `rotate(${(s.theta * 180 / Math.PI).toFixed(2)}deg)`;
        }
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
      if (this.detail.open) {
        this.railVelocity = 0;
        this.desired = this.position;
        return;
      }
      const oldVelocity = this.railVelocity;
      const isDragging = Boolean(this.drag && this.drag.active);

      if (!isDragging && !this.reduced.matches) {
        if (Math.abs(this.releaseVelocity) > 4) {
          this.desired += this.releaseVelocity * dt;
          this.releaseVelocity *= Math.exp(-2.6 * dt);
        } else {
          this.releaseVelocity = 0;
          if (this.playing && !this.active && t - this.lastActivity > 1500) {
            this.desired -= 11 * dt;
          }
        }
      }

      const total = this.states.length * this.spacing;
      const halfTotal = total * 0.5;
      const mid = this.width * 0.5;
      const distanceFor = (s) => {
        if (!this.active || s === this.active || !total) return 0;
        const dx = s.baseX - this.active.baseX;
        if (Math.abs(dx) < 0.5) return 0;
        const mag = this.width < 750 ? 48 : 66;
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
          s.theta = 0; s.omega = 0; s.offset = 0; s.offVel = 0;
          s.spread = distanceFor(s); s.spreadV = 0;
        }
      } else {
        if (isDragging) {
          const prevPos = this.position;
          const alpha = 1 - Math.exp(-38 * dt);
          this.position += (this.desired - this.position) * alpha;
          this.railVelocity = (this.position - prevPos) / dt;
        } else {
          const a = (this.desired - this.position) * 92 - this.railVelocity * 19;
          this.railVelocity += a * dt;
          this.position += this.railVelocity * dt;
        }
        this.syncBasePositions();

        const horizontalAcceleration = Math.max(-1100, Math.min(1100, (this.railVelocity - oldVelocity) / dt));
        for (const s of this.states) {
          const destination = distanceFor(s);
          s.spreadV += (64 * (destination - s.spread) - 16 * s.spreadV) * dt;
          s.spread += s.spreadV * dt;

          const mass = 0.35 + 1.45 * (0.5 + 0.5 * Math.sin(s.phase * 1.7));
          s.offVel += (-36 * s.offset - 9 * s.offVel - horizontalAcceleration * 0.65 * mass) * dt;
          s.offset = Math.max(-this.spacing * 0.32, Math.min(this.spacing * 0.32, s.offset + s.offVel * dt));

          const gravity = -(14 + 2 * mass) * Math.sin(s.theta);
          const drive = -horizontalAcceleration / 2600 * (0.5 + mass * 0.6);
          const damping = -5.2 * s.omega;
          s.omega += (gravity + drive + damping) * dt;
          s.theta = Math.max(-0.12, Math.min(0.12, s.theta + s.omega * dt));

          if (Math.abs(s.theta) > 0.0015 || Math.abs(s.omega) > 0.002 || Math.abs(destination - s.spread) > 0.25 || Math.abs(s.offset) > 0.25) {
            anyPieceMoving = true;
          }
        }
      }

      this.render();

      const railMoving = isDragging
        || this.playing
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
      this.desired -= direction * this.spacing;
      this.lastActivity = performance.now();
      this.releaseVelocity = 0;
      this.kick();
    }
  }

  customElements.define('capsule-rail-classic', CapsuleRailClassic);
})();
