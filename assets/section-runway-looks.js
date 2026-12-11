(() => {
  if (customElements.get('runway-section')) return;

  window.decodeRunwayImage = (image) => {
    const reveal = () => image.decode().then(() => image.classList.add('is-decoded')).catch(() => {
      if (image.naturalWidth) image.classList.add('is-decoded');
    });
    if (image.complete && image.naturalWidth) reveal();
    else image.addEventListener('load', reveal, { once: true });
  };

  // Walk physics: [spring stiffness, follow delay per place in line (s)], critically damped.
  const FEEL = { soft: [60, 0.05], balanced: [95, 0.04], snappy: [160, 0.03] };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const TAU = Math.PI * 2;

  class RunwaySection extends HTMLElement {
    connectedCallback() {
      if (this._ready) return;
      this._ready = true;
      this.querySelectorAll('[data-rw-clone]').forEach((x) => x.remove());
      this.stage = this.querySelector('[data-rw-stage]');
      this.actorLayer = this.querySelector('[data-rw-actors]');
      this.heroes = Array.from(this.querySelectorAll('[data-rw-hero]'));
      this.base = Array.from(this.querySelectorAll('[data-rw-model]'));
      this.n = this.heroes.length;
      if (!this.n || !this.stage) return;

      this.lookVariants = this.heroes.map((h) => {
        try { return JSON.parse(h.querySelector('[data-rw-look-variants]')?.textContent || '[]'); } catch (_) { return []; }
      });
      this.activeVariants = Array(this.n).fill(0);
      this._footCache = new Map();
      this._warmed = new Set();
      this._varGen = Array(this.n).fill(0);
      this.panels = Array.from(this.querySelectorAll('[data-rw-panel]'));
      this.ticks = Array.from(this.querySelectorAll('[data-rw-tick]'));
      this.piecesEl = this.querySelector('[data-rw-pieces]');
      this.liveEl = this.querySelector('[data-rw-live]');
      this.reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.design = !!(window.Shopify && Shopify.designMode);
      if (this.design) this.classList.add('rw--design');

      this.classList.add('rw--js');
      if (this.reduce || this.design) this.classList.add('is-revealed');
      this.lb = this.querySelector('[data-rw-lb]');
      this.lbStage = this.querySelector('[data-rw-lb-stage]');

      const f = FEEL[this.dataset.feel] || FEEL.balanced;
      this.K = f[0];
      this.C = 2 * Math.sqrt(f[0]);
      this.lag = f[1];
      this.blurOn = this.dataset.blur === 'true';
      this.motionBlur = this.dataset.mblur === 'true';
      this.speed = parseInt(this.dataset.speed || '5000', 10);

      this.N = this.n * Math.ceil(8 / this.n);
      const els = [];
      for (let a = 0; a < this.N; a++) {
        let el = this.base[a % this.n];
        if (a >= this.n) {
          el = el.cloneNode(true);
          el.setAttribute('data-rw-clone', '');
          el.querySelectorAll('img').forEach((x) => x.setAttribute('loading', 'lazy'));
          this.actorLayer.appendChild(el);
        }
        els.push(el);
      }

      this.index = 0;
      this.target = 0;
      this.cur = 0;
      this.vel = 0;
      const start = this.reduce || this.design ? 0 : 0.35;
      this.sim = els.map((el, a) => ({
        el, a, look: a % this.n, hit: el.querySelector('[data-rw-go]'),
        x: a + start, v: 0, g: a + start, prev: a, trip: false, from: 0, blur: -1, w: 0
      }));
      this.cur = -start;

      this.step = this.step.bind(this);
      this.onScroll = this.onScroll.bind(this);
      this.querySelectorAll('img[data-model-image]').forEach(window.decodeRunwayImage);
      this.measure();
      this.bind();
      this.setIndex(0, { silent: true });
      this.initPickers();
      this.heroes.forEach((h, i) => this.findFeet(h, i));
      this.prewarmVariants(0);

      this.io = new IntersectionObserver((entries) => {
        this.visible = entries[0].isIntersecting;
        if (this.visible) this.kick();
      }, { threshold: 0 });
      this.io.observe(this);

      if (!this.classList.contains('is-revealed')) {
        this.revealIO = new IntersectionObserver((entries) => {
          if (!entries[0].isIntersecting) return;
          this.revealIO.disconnect();
          requestAnimationFrame(() => requestAnimationFrame(() => this.classList.add('is-revealed')));
        }, { threshold: 0, rootMargin: '0px 0px -15% 0px' });
        this.revealIO.observe(this);
      }

      if (this.dataset.autoplay === 'true' && !this.reduce && !this.design && this.mode !== 'scroll') {
        this.play(true);
      }
    }

    disconnectedCallback() {
      cancelAnimationFrame(this.raf);
      this.raf = null;
      clearTimeout(this.autoTimer);
      clearTimeout(this.snapT);
      this.ro?.disconnect();
      this.io?.disconnect();
      this.revealIO?.disconnect();
      if (this._cursor) { cancelAnimationFrame(this._cursor.raf); this._cursor.raf = null; }
      clearTimeout(this._zoomT);
      if (this._host) {
        this._host.querySelectorAll('[data-rw-picker]').forEach((pk) => { pk.hidden = true; this.dock(pk); });
        this._host.remove();
        this._host = null;
      }
      window.removeEventListener('scroll', this.onScroll);
      window.removeEventListener('resize', this._onResize);
      document.removeEventListener('shopify:block:select', this._onBlockSelect);
      document.removeEventListener('visibilitychange', this._onVis);
      this._ready = false;
    }

    findFeet(hero, look, overrideUrl) {
      const url = overrideUrl || hero.dataset.probe;
      if (!url) return;
      const applyFoot = (foot) => {
        hero.style.setProperty('--rw-foot', foot);
        this.sim.forEach((s) => { if (s.look === look) s.el.style.setProperty('--rw-foot', foot); });
        if (this.zoomed && this.index === look && this.lbModel) {
          this.lbModel.style.setProperty('--rw-foot', foot);
        }
      };
      if (this._footCache && this._footCache.has(url)) {
        applyFoot(this._footCache.get(url));
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const w = 48;
          const h = Math.max(1, Math.round((w * img.naturalHeight) / img.naturalWidth));
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, w, h);
          const d = ctx.getImageData(0, 0, w, h).data;
          let last = -1;
          for (let y = h - 1; y >= 0 && last < 0; y--) {
            for (let x = 0; x < w; x++) {
              if (d[(y * w + x) * 4 + 3] > 40) { last = y; break; }
            }
          }
          if (last < 0) return;
          const foot = clamp((h - 1 - last) / h, 0, 0.4).toFixed(4);
          if (this._footCache) this._footCache.set(url, foot);
          if (!hero.dataset.probe || hero.dataset.probe === url) applyFoot(foot);
        } catch (_) { }
      };
      img.src = url;
    }

    measure() {
      const mobile = window.matchMedia('(max-width: 749px)').matches;
      const wasScroll = this.mode === 'scroll';
      const style = mobile ? (this.dataset.mstyle || 'classic') : (this.dataset.style || 'ring');
      this.mode = style === 'line' || style === 'cinema' ? 'cinema' : (style === 'classic' ? 'classic' : 'ring');
      this.mobile = mobile;
      if (!mobile && this._host) {
        this._host.querySelectorAll('[data-rw-picker]').forEach((pk) => this.dock(pk));
        this.syncPicking();
      }
      this.classList.toggle('rw--scroll', this.mode === 'scroll');
      this.classList.toggle('rw--ring', this.mode === 'ring');
      this.classList.toggle('rw--cinema', this.mode === 'cinema');
      this.classList.toggle('rw--classic', this.mode === 'classic');
      this.morph = false;
      this.classList.remove('rw--morph');

      this.style.height = '';
      if (wasScroll) { this.target = this.cur = Math.round(this.cur); }
      const vw = window.innerWidth, ih = window.innerHeight;
      if (!(mobile && this._vh && vw === this._vw && Math.abs(ih - this._vh) < 160)) {
        this._vw = vw; this._vh = ih;
      }
      const heightMode = (mobile ? this.dataset.mheightMode : this.dataset.heightMode) || 'original';
      const heightValue = Number(mobile ? this.dataset.mheightVh : this.dataset.heightVh) || 100;
      if (heightMode === 'custom') {
        this.frameH = this._vh * clamp(heightValue, 50, 120) / 100;
      } else if (heightMode === 'fullscreen') {
        this.frameH = this._vh;
      } else {
        this.frameH = Math.max(580, this._vh - (this.dataset.fit === 'true' ? this.headerHeight() : 0));
      }
      this.style.setProperty('--rw-frame-h', Math.round(this.frameH) + 'px');

      const r = this.stage.getBoundingClientRect();
      this.W = r.width;
      this.H = r.height;
      this.fs = this.mode === 'ring' ? 1.08 : 1;
      const room = this.mode === 'ring' ? (this.H - 34 - 18) / this.fs
        : this.mode === 'classic' ? this.H - (this.mobile ? 24 : 36) - 18
          : this.H - (this.mobile ? 20 : 28) - 18;
      this.modelH = Math.max(200, Math.round(room));
      this.stage.style.setProperty('--rw-model-h', this.modelH + 'px');
      this.style.setProperty('--rw-fs', this.fs);

      if (this.mode === 'classic') {
        this.Cl = this.mobile
          ? { ax: 0.35, ay: 16, sx: 0.39, sy: 16, sr: 0.78, ex: 0.58, d: 2.15 }
          : { ax: 0.4, ay: 36, sx: 0.125, sy: 58, sr: 0.76, ex: 0.38, d: 5 };
        this.unit = Math.max(90, this.W * this.Cl.sx * 1.6);
        this.hx = this.W * this.Cl.ax; this.hy = this.Cl.ay;
      } else if (this.mode === 'ring') {
        this.cx = this.W * 0.5;
        this.R = this.W * (this.mobile ? 0.72 : 0.62);
        this.P = this.W * (this.mobile ? 1.9 : 1.65);
        this.floor = this.H - 34;
        this.horizon = this.H * 0.36;
        this.unit = Math.max(this.mobile ? 90 : 120, this.W * 0.3);
        this.hx = this.cx; this.hy = 34;
      } else {
        this.Cin = this.mobile
          ? { ax: 0.52, ay: 20 }
          : { ax: 0.56, ay: 28 };
        this.unit = Math.max(96, this.W * 0.23);
        this.hx = this.W * this.Cin.ax; this.hy = this.Cin.ay;
      }

      this.stage.style.setProperty('--rw-hx', this.hx.toFixed(1) + 'px');
      this.stage.style.setProperty('--rw-hy', this.hy + 'px');
      this.style.setProperty('--rw-ax', ((this.hx / (this.W || 1)) * 100).toFixed(2) + '%');
      this.sim.forEach((s) => { s.w = s.el.offsetWidth || s.w; s.blur = -1; });
      this.renderAll();
      if (this.zoomed) this.layoutZoom();
    }

    engage() {
      this.engaged = true;
      if (this.playing) this.play(false);
    }

    zoom(open) {
      if (!this.lb || !this.lbStage || open === !!this.zoomed) return;
      const hero = this.front || this.heroes[this.index];
      const src = hero && hero.querySelector('.rw__figure');
      if (!src) return;
      clearTimeout(this._zoomT);
      if (open) {
        this.engage();
        this.clearHot();
        const wrap = document.createElement('div');
        wrap.className = 'rw__lb-model';
        const shadow = hero.querySelector('.rw__morph > .rw__shadow');
        if (shadow) wrap.appendChild(shadow.cloneNode(true));
        const fig = src.cloneNode(true);
        fig.querySelectorAll('[data-rw-zoom]').forEach((x) => x.remove());
        fig.querySelectorAll('[data-rw-pin]').forEach((p) => { p.tabIndex = 0; p.classList.remove('is-hot'); });
        fig.querySelectorAll('img').forEach((im) => im.setAttribute('loading', 'eager'));
        fig.querySelectorAll('img[data-model-image]').forEach(window.decodeRunwayImage);
        wrap.appendChild(fig);
        wrap.style.setProperty('--rw-foot', getComputedStyle(hero).getPropertyValue('--rw-foot').trim() || '0');
        this.lbStage.replaceChildren(wrap);
        this.lbModel = wrap;
        const no = this.index + 1;
        const kicker = this.lb.querySelector('[data-rw-lb-kicker]');
        const name = this.lb.querySelector('[data-rw-lb-name]');
        if (kicker) kicker.textContent = `${this.lb.dataset.word || ''} ${no < 10 ? '0' : ''}${no}`.trim();
        if (name) name.textContent = hero.dataset.name || '';
        this.zoomed = true;
        this.layoutZoom();
        this.classList.add('rw--zoom');
        this.lb.setAttribute('aria-hidden', 'false');
        this.flip(wrap, src, true);
        const close = this.lb.querySelector('[data-rw-zoom-close]');
        close?.focus({ preventScroll: true });
      } else {
        this.zoomed = false;
        this.clearHot();
        const hadFocus = this.lb.contains(document.activeElement);
        if (this.lbModel) this.flip(this.lbModel, src, false);
        this.classList.remove('rw--zoom');
        this.lb.setAttribute('aria-hidden', 'true');
        this._zoomT = setTimeout(() => {
          if (!this.zoomed) { this.lbStage.replaceChildren(); this.lbModel = null; }
        }, 950);
        if (hadFocus) this.stage.focus({ preventScroll: true });
      }
    }

    layoutZoom() {
      const wrap = this.lbModel;
      if (!wrap) return;
      const fig = wrap.querySelector('.rw__figure');
      const ar = parseFloat(fig.style.getPropertyValue('--rw-ar')) || 0.5625;
      const r = this.lbStage.getBoundingClientRect();
      const h = Math.max(160, Math.min(r.height, r.width / ar));
      wrap.style.setProperty('--rw-model-h', Math.round(h) + 'px');
      fig.querySelectorAll('img').forEach((im) => { im.sizes = Math.round(h * ar) + 'px'; });
    }

    flip(wrap, src, opening) {
      if (this.reduce) return;
      const fig = wrap.querySelector('.rw__figure');
      const a = src.getBoundingClientRect();
      const b = fig.getBoundingClientRect();
      if (!a.height || !b.height) return;
      const at = `translate3d(${(a.left - b.left).toFixed(1)}px,${(a.bottom - b.bottom).toFixed(1)}px,0) scale(${(a.height / b.height).toFixed(4)})`;
      wrap.style.transformOrigin = '0 100%';
      if (opening) {
        wrap.style.transition = 'none';
        wrap.style.transform = at;
        void wrap.offsetWidth;
        wrap.style.transition = '';
        wrap.style.transform = '';
      } else {
        wrap.style.transform = at;
      }
    }

    pickerOf(card) { return card && (card._pk || card.querySelector('[data-rw-picker]')); }

    sheetHost() {
      if (this._host && this._host.isConnected) return this._host;
      const host = document.createElement('div');
      host.className = 'rw-sheet-host';
      const scrim = document.createElement('button');
      scrim.type = 'button';
      scrim.className = 'rw__pick-scrim';
      scrim.tabIndex = -1;
      scrim.setAttribute('aria-hidden', 'true');
      scrim.setAttribute('data-rw-pick-close', '');
      host.appendChild(scrim);
      host.addEventListener('click', (e) => this.onClick(e));
      host.addEventListener('change', (e) => {
        if (e.target.matches('[data-rw-option]')) { this.onOptionChange(e.target.closest('[data-rw-picker]')); this.engage(); }
      });
      host.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.closePickers(); });
      document.body.appendChild(host);
      this._host = host;
      return host;
    }

    themeHost(host) {
      const cs = getComputedStyle(this);
      ['--rw-panel', '--rw-text', '--rw-muted', '--rw-line', '--rw-accent', '--rw-on-accent', '--rw-btn-bg', '--rw-btn-fg', '--rw-btn-radius',
        '--rw-pill-radius', '--rw-bar-r', '--rw-thumb-radius', '--rw-pt-size', '--rw-price', '--rw-opt', '--rw-ease', '--rw-ease-sheet', '--rw-ease-spring']
        .forEach((v) => host.style.setProperty(v, cs.getPropertyValue(v)));
      host.style.fontFamily = cs.fontFamily;
      host.style.color = cs.color;
    }

    dock(pk) { if (pk && pk._card && pk.parentElement !== pk._card) pk._card.appendChild(pk); }

    openPicker(card, open) {
      const pk = this.pickerOf(card);
      if (!pk) return;
      if (open && this.mobile) {
        this.closePickers(card);
        const host = this.sheetHost();
        this.themeHost(host);
        host.appendChild(pk);
      }
      pk.hidden = !open;
      if (!open) this.dock(pk);
      card.classList.toggle('is-picking', open);
      const btn = card.querySelector('[data-rw-add]');
      btn?.setAttribute('aria-expanded', open ? 'true' : 'false');
      this.syncPicking();
    }

    closePickers(except) {
      this.querySelectorAll('[data-rw-card].is-picking').forEach((c) => { if (c !== except) this.openPicker(c, false); });
      this.syncPicking();
    }

    syncPicking() {
      const host = this._host;
      const on = !!(this.mobile && host && host.querySelector('[data-rw-picker]:not([hidden])'));
      this.classList.toggle('rw--picking', on);
      host?.classList.toggle('is-open', on);
    }

    heroReady(lookIdx) {
      const h = this.heroes[lookIdx];
      if (!h) return false;
      const img = h.querySelector('img[data-model-image]');
      return !img || img.classList.contains('is-decoded');
    }

    syncHeroReady() {
      const ok = this.heroReady(this.index);
      this.classList.toggle('rw--hero-ready', ok);
      return ok;
    }

    setStill(on) {
      if (this.still === on) return;
      this.still = on;
      this.syncHeroReady();
      this.classList.toggle('rw--still', on);
      if (!this.morph) this.renderAll();
    }

    headerHeight() {
      let h = 0;
      document.querySelectorAll('.shopify-section-group-header-group, .vq-header-section').forEach((el) => {
        if (el.contains(this)) return;
        const cs = getComputedStyle(el);
        if (cs.display !== 'none' && cs.position !== 'absolute') h += el.getBoundingClientRect().height;
      });
      return Math.round(h);
    }

    wrapN(v) { const N = this.N; return ((v % N) + N) % N; }

    put(s, x, bottom, sc, o, _blur, z) {
      const half = (s.w || 200) * sc * 0.5;
      if (x + half < -4 || x - half > this.W + 4) o = 0;
      const st = s.el.style;
      st.transform = `translate3d(${x.toFixed(2)}px,${(-bottom).toFixed(2)}px,0) translateX(-50%) scale(${sc.toFixed(4)})`;
      const opacity = o.toFixed(3);
      const layer = String(z);
      const visibility = o < 0.01 ? 'hidden' : 'visible';
      const pointerEvents = o < 0.2 ? 'none' : '';
      if (st.opacity !== opacity) st.opacity = opacity;
      if (st.zIndex !== layer) st.zIndex = layer;
      if (st.visibility !== visibility) st.visibility = visibility;
      if (st.pointerEvents !== pointerEvents) st.pointerEvents = pointerEvents;
    }

    placeRing(s) {
      const step = TAU / this.N;
      let phi = ((s.a - this.cur) * step) % TAU;
      if (phi > Math.PI) phi -= TAU;
      if (phi < -Math.PI) phi += TAU;
      const sl = Math.abs(phi) / step;
      let o = clamp((2.35 - sl) / 0.5, 0, 1) * Math.pow(0.62, sl);
      if (this.still && this.syncHeroReady() && sl < 0.02) o = 0;
      if (o < 0.01) {
        if (s.el.style.visibility !== 'hidden') {
          s.el.style.visibility = 'hidden';
          s.el.style.opacity = '0';
          s.el.style.pointerEvents = 'none';
        }
        return;
      }
      const z = this.R * (1 - Math.cos(phi));
      const p = (this.P / (this.P + z)) * (1 + (this.fs - 1) * clamp(1 - sl, 0, 1));
      const x = this.cx + this.R * Math.sin(phi) * (this.P / (this.P + z));
      const feet = this.horizon + (this.floor - this.horizon) * (this.P / (this.P + z));
      let blur = 0;
      if (this.blurOn) blur = sl > 1.5 ? 2 : sl > 0.5 ? 1 : 0;
      this.put(s, x, this.H - feet, p, o, blur, Math.round(p * 1000));
    }

    placeClassic(s) {
      const C = this.Cl;
      let k = this.wrapN(s.a - this.cur);
      if (k > this.N - 1.5) k -= this.N;
      if (k >= C.d || k <= -1) {
        if (s.el.style.visibility !== 'hidden') {
          s.el.style.visibility = 'hidden';
          s.el.style.opacity = '0';
          s.el.style.pointerEvents = 'none';
        }
        return;
      }
      const e = k < 0 ? Math.min(-k, 1.4) : -1;
      let x, b, sc, o, blur = 0, z;
      if (e >= 0) {
        x = this.W * (C.ax - C.ex * e); b = C.ay - 16 * e; sc = 1 + 0.08 * e;
        o = Math.max(0, 1 - e * 1.35); z = 1100;
      } else {
        x = this.W * (C.ax + C.sx * k); b = C.ay + C.sy * k; sc = Math.pow(C.sr, k);
        o = this.mobile
          ? Math.pow(0.56, k) * clamp((1.85 - k) / 0.55, 0, 1)
          : (k <= C.d - 1 ? Math.pow(0.58, k) : Math.max(0, Math.pow(0.58, C.d - 1) * (C.d - k)));
        if (this.still && this.syncHeroReady() && Math.abs(k) < 0.02) o = 0;
        z = 1000 - Math.round(k * 10);
      }
      this.put(s, x, b, sc, o, 0, z);
    }

    placeCinema(s) {
      const C = this.Cin || { ax: 0.56, ay: 28 };
      let k = this.wrapN(s.a - this.cur);
      if (k > this.N * 0.5) k -= this.N;
      if (k >= 2.75 || k <= -0.75) {
        if (s.el.style.visibility !== 'hidden') {
          s.el.style.visibility = 'hidden';
          s.el.style.opacity = '0';
          s.el.style.pointerEvents = 'none';
        }
        return;
      }
      const motion = clamp(Math.abs(this.vel) * 0.45, 0, 1);
      let x, b, sc, o, z;
      if (k < 0) {
        const e = -k;
        x = this.W * (C.ax + 0.44 * e);
        b = C.ay - (this.mobile ? 8 : 14) * e;
        sc = 1 + 0.07 * e;
        o = Math.pow(clamp(1 - e / 0.56, 0, 1), 1.5);
        z = 1150;
      } else {
        const geom = (1 - Math.pow(0.82, k)) / (1 - 0.82);
        x = this.W * (C.ax - (this.mobile ? 0.25 : 0.21) * geom);
        const frac = k - Math.floor(k);
        const strideLift = (this.mobile ? 2.5 : 4.5) * Math.sin(Math.PI * frac) * motion;
        b = C.ay + (this.mobile ? 12 : 20) * k + strideLift;
        sc = Math.pow(0.80, k);
        o = Math.pow(0.54, k) * clamp((2.65 - k) / 0.55, 0, 1);
        if (x < this.W * 0.12) o *= clamp((x - this.W * 0.05) / (this.W * 0.07), 0, 1);
        if (this.still && this.syncHeroReady() && Math.abs(k) < 0.02) o = 0;
        z = 1000 - Math.round(k * 10);
      }
      this.put(s, x, b, sc, o, 0, z);
    }

    renderAll() {
      if (this.mode === 'ring') this.sim.forEach((s) => this.placeRing(s));
      else if (this.mode === 'classic') this.sim.forEach((s) => this.placeClassic(s));
      else this.sim.forEach((s) => this.placeCinema(s));
    }

    kick() {
      if (this.raf || !this.visible) return;
      this.last = 0;
      this.raf = requestAnimationFrame(this.step);
    }

    step(t) {
      const dt = this.last ? Math.min(0.034, (t - this.last) / 1000) : 1 / 60;
      this.last = t;
      let busy = false;
      const K = this.K, sub = 3, h = dt / sub;

      if (this.reduce) {
        this.cur = this.target;
        this.vel = 0;
      } else {
        const c2 = 2 * Math.sqrt(K);
        for (let j = 0; j < sub; j++) {
          const acc = -K * (this.cur - this.target) - c2 * this.vel;
          this.vel += acc * h;
          this.cur += this.vel * h;
        }
      }
      if (Math.abs(this.cur - this.target) > 0.01 && Math.abs(this.vel) > 0.06) busy = true;
      else if (Math.abs(this.cur - this.target) > 0.012 || Math.abs(this.vel) > 0.08) busy = true;
      else { this.cur = this.target; this.vel = 0; }
      this.renderAll();

      const moving = busy || this.dragging;
      if (moving) this.setStill(false);
      if (moving && this.visible && !document.hidden) this.raf = requestAnimationFrame(this.step);
      else { this.raf = null; if (!moving) this.setStill(true); }
    }

    onScroll() { }
    mod(i) { const n = this.n; return ((i % n) + n) % n; }
    moveTo(T) { this.target = T; this.setStill(false); this.setIndex(this.mod(Math.round(T))); }
    go(i) {
      let d = this.mod(i - this.index);
      if (d > this.n / 2) d -= this.n;
      this.moveTo(Math.round(this.target) + d);
    }
    next() { this.moveTo(Math.round(this.target) + 1); }
    prev() { this.moveTo(Math.round(this.target) - 1); }

    rankOf(s) {
      if (this.mode === 'ring' || this.mode === 'cinema') {
        let k = this.wrapN(s.a - Math.round(this.target));
        if (k > this.N / 2) k -= this.N;
        return k;
      }
      return this.wrapN(s.a - Math.round(this.target));
    }

    replay(el, cls) {
      if (!el) return;
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
    }

    setIndex(i, opts = {}) {
      const changed = i !== this.index || opts.silent;
      const was = this.index;
      this.index = i;
      this.kick();
      this.sim.forEach((s) => {
        const k = this.rankOf(s);
        const near = k !== 0 && Math.abs(k) <= (this.mode === 'ring' ? 2 : 3);
        if (s.hit) { s.hit.tabIndex = near ? 0 : -1; s.hit.setAttribute('aria-hidden', near ? 'false' : 'true'); }
        if (near) s.el.removeAttribute('aria-hidden'); else s.el.setAttribute('aria-hidden', 'true');
      });
      if (!changed) return;
      if (this.zoomed && !opts.silent) this.zoom(false);
      if (this.mobile && !opts.silent) this.closePickers();
      this.style.setProperty('--rw-progress', ((i + 1) / this.n).toFixed(3));

      this.heroes.forEach((h, j) => {
        h.classList.toggle('is-on', j === i);
        h.classList.toggle('was', j === was && j !== i && !opts.silent);
        h.setAttribute('aria-hidden', j === i ? 'false' : 'true');
        const z = h.querySelector('[data-rw-zoom]');
        if (z) z.tabIndex = j === i ? 0 : -1;
        h.querySelectorAll('[data-rw-pin]').forEach((p) => { p.tabIndex = j === i ? 0 : -1; });
      });
      this.front = this.heroes[i];
      const heroImg = this.front?.querySelector('img[data-model-image]');
      if (heroImg && !heroImg.classList.contains('is-decoded')) {
        heroImg.loading = 'eager';
        const onReady = () => {
          heroImg.classList.add('is-decoded');
          this.syncHeroReady();
          if (this.still) this.renderAll();
        };
        if (heroImg.complete && heroImg.naturalWidth) {
          heroImg.decode().then(onReady).catch(onReady);
        } else {
          heroImg.addEventListener('load', () => heroImg.decode().then(onReady).catch(onReady), { once: true });
        }
      }
      this.syncHeroReady();
      if (!opts.silent && !this.reduce) this.replay(this.stage, 'is-sweep');

      if (this.liveEl && !opts.silent) this.liveEl.textContent = this.heroes[i].dataset.label || '';
      const numPadded = `${i + 1 < 10 ? '0' : ''}${i + 1}`;
      const totPadded = `${this.n < 10 ? '0' : ''}${this.n}`;
      const activeName = this.heroes[i]?.dataset.name || '';
      const counterEl = this.querySelector('[data-rw-counter]');
      if (counterEl) counterEl.textContent = `${numPadded} / ${totPadded}`;
      const stageCodeEl = this.querySelector('[data-rw-stage-code]');
      if (stageCodeEl) stageCodeEl.textContent = `ARCHIVE ${numPadded} // ${activeName}`;
      const activeTitleEl = this.querySelector('[data-rw-active-title]');
      if (activeTitleEl && activeName) activeTitleEl.textContent = activeName;
      const dossierIdxEl = this.querySelector('[data-rw-dossier-idx]');
      if (dossierIdxEl) {
        const baseWord = (dossierIdxEl.textContent || '').split('//')[0].trim();
        dossierIdxEl.textContent = `${baseWord} // ${numPadded}`;
      }
      this.ticks.forEach((t, j) => {
        t.setAttribute('aria-current', j === i ? 'true' : 'false');
        t.classList.toggle('is-past', j < i);
      });
      this.panels.forEach((p, j) => {
        const on = j === i;
        p.hidden = !on;
        p.classList.remove('is-in');
        if (on && !opts.silent) { void p.offsetWidth; p.classList.add('is-in'); }
      });
      const active = this.panels[i];
      if (active) this.recalcBundle(active);
      if (this.piecesEl && active) {
        const tpl = active.querySelector('[data-rw-pieces-text]');
        const rawPieces = tpl ? (tpl.content ? tpl.content.textContent : tpl.textContent) : '';
        this.piecesEl.textContent = (rawPieces || '').trim();
        if (!opts.silent) this.replay(this.piecesEl, 'is-swap');
      }
      this.clearHot();
      this.restartAutoBar();
      this.prewarmVariants(i);
    }

    prewarmVariants(lookIdx) {
      const variants = this.lookVariants && this.lookVariants[lookIdx];
      if (!variants || variants.length < 2) return;
      variants.forEach((v) => {
        if (!v || !v.src || this._warmed.has(v.src)) return;
        this._warmed.add(v.src);
        const im = new Image();
        im.src = v.src;
        if (typeof im.decode === 'function') im.decode().catch(() => { });
      });
    }

    setLookVariant(lookIdx, varIdx, opts = {}) {
      const variants = this.lookVariants && this.lookVariants[lookIdx];
      const hero = this.heroes && this.heroes[lookIdx];
      const panel = this.panels && this.panels[lookIdx];
      if (!variants || !variants.length || !hero || !panel) return;
      const v = variants.find((x) => x.idx === varIdx);
      if (!v) return;
      this.activeVariants[lookIdx] = varIdx;

      panel.querySelectorAll('[data-rw-variant]').forEach((btn) => {
        const active = parseInt(btn.dataset.rwVariant, 10) === varIdx;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      const nameEl = panel.querySelector('[data-rw-swatch-name]');
      if (nameEl) nameEl.textContent = v.label || '';

      const nextSrc = v.src;
      const gen = (this._varGen[lookIdx] = (this._varGen[lookIdx] || 0) + 1);
      const applySrc = (root) => {
        if (!root) return;
        root.querySelectorAll('img[data-model-image]').forEach((im) => {
          im.removeAttribute('srcset');
          im.src = nextSrc;
          im.classList.add('is-decoded');
        });
      };

      const applyAllImages = () => {
        if (this._varGen[lookIdx] !== gen) return;
        applySrc(hero);
        this.sim.forEach((s) => { if (s.look === lookIdx) applySrc(s.el); });
        if (this.zoomed && this.index === lookIdx && this.lbModel) applySrc(this.lbModel);
        hero.dataset.probe = v.probe || nextSrc;
        this.findFeet(hero, lookIdx, hero.dataset.probe);
      };

      if (nextSrc) {
        const pre = new Image();
        pre.src = nextSrc;
        if (pre.complete && pre.naturalWidth) {
          applyAllImages();
        } else if (typeof pre.decode === 'function') {
          pre.decode().then(applyAllImages).catch(applyAllImages);
        } else {
          pre.addEventListener('load', applyAllImages, { once: true });
        }
      }

      if (v.pieceTitle) {
        [hero, this.zoomed && this.index === lookIdx ? this.lbModel : null].forEach((root) => {
          const pin1 = root && root.querySelector('[data-rw-pin="1"]');
          if (!pin1) return;
          const hadSep = (pin1.dataset.tip || '').includes('\u00b7');
          pin1.dataset.tip = hadSep ? `01 \u00b7 ${v.pieceTitle}` : v.pieceTitle;
          pin1.setAttribute('aria-label', `1: ${v.pieceTitle}`);
        });
      }

      const tpl = panel.querySelector(`template[data-rw-card-slot="${varIdx}"]`);
      const curCard = panel.querySelector('[data-rw-card="1"]');
      if (tpl && curCard) {
        if (curCard.classList.contains('is-picking') || (curCard._pk && curCard._pk.parentElement !== curCard)) {
          this.closePickers();
        }
        const nextCard = tpl.content.firstElementChild.cloneNode(true);
        curCard.replaceWith(nextCard);
        const pk = nextCard.querySelector('[data-rw-picker]');
        if (pk) this.initPicker(pk);
        panel.classList.remove('is-complete');
        this.recalcBundle(panel);
      }

      if (this.liveEl && !opts.silent && v.label) {
        this.liveEl.textContent = v.label;
      }
      this.restartAutoBar();
    }

    hot(n, scroll) {
      this.clearHot();
      const m = this.zoomed ? this.lb : this.front;
      const panel = this.panels[this.index];
      if (!panel) return;
      const pin = m && m.querySelector(`[data-rw-pin="${n}"]`);
      const card = panel.querySelector(`[data-rw-card="${n}"], [data-rw-editorial-slot="${n}"]`);
      pin?.classList.add('is-hot');
      if (card) {
        card.classList.add('is-hot');
        if (scroll) {
          this.reveal(card);
          if (this.mobile && !this.zoomed && card.hasAttribute('data-rw-editorial-slot')) {
            card.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: this.reduce ? 'auto' : 'smooth' });
          }
        }
      }
    }

    reveal(card) {
      const list = card.parentElement;
      const behavior = this.reduce ? 'auto' : 'smooth';
      if (list.scrollWidth > list.clientWidth + 2) {
        const lr = list.getBoundingClientRect(), cr = card.getBoundingClientRect();
        list.scrollTo({ left: list.scrollLeft + (cr.left - lr.left) - 20, behavior });
      } else if (list.scrollHeight > list.clientHeight + 2) {
        list.scrollTo({ top: card.offsetTop - list.offsetTop - 12, behavior });
      }
    }

    clearHot() { this.querySelectorAll('.is-hot').forEach((el) => el.classList.remove('is-hot')); }

    play(on) {
      this.playing = on;
      this.classList.toggle('is-playing', on);
      const btn = this.querySelector('[data-rw-auto]');
      if (btn) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      this.restartAutoBar();
    }

    schedule() {
      clearTimeout(this.autoTimer);
      if (!this.playing) return;
      this.autoTimer = setTimeout(() => {
        if (this.playing && this.visible && !this.dragging && !document.hidden && !this.panelHover && !this.zoomed && !this.engaged) {
          this.next();
        } else {
          this.restartAutoBar();
        }
      }, this.speed);
    }

    restartAutoBar() {
      const t = this.ticks[this.index];
      this.ticks.forEach((x) => x.classList.remove('is-run'));
      if (this.playing && t) { void t.offsetWidth; t.classList.add('is-run'); }
      this.schedule();
    }

    initCursor() {
      const c = this.querySelector('[data-rw-cursor]');
      if (c) c.remove();
    }

    bind() {
      this._onBlockSelect = this._onBlockSelect || ((e) => {
        const h = e.target.closest && e.target.closest('[data-rw-hero]');
        if (!h || !this.contains(h)) return;
        const i = this.heroes.indexOf(h);
        if (i < 0) return;
        this.play(false);
        this.go(i);
      });
      let rt;
      this._onResize = () => { clearTimeout(rt); rt = setTimeout(() => this.measure(), 120); };
      window.addEventListener('resize', this._onResize);
      this.ro = new ResizeObserver(() => this.measure());
      this.ro.observe(this.stage);

      this._onVis = () => { if (!document.hidden) this.kick(); };
      document.addEventListener('visibilitychange', this._onVis);
      document.addEventListener('shopify:block:select', this._onBlockSelect);
      if (this._bound) return;
      this._bound = true;

      this.addEventListener('click', (e) => this.onClick(e));
      this.addEventListener('change', (e) => {
        if (e.target.matches('[data-rw-option]')) this.onOptionChange(e.target.closest('[data-rw-picker]'));
        if (e.target.matches('[data-rw-include]')) this.recalcBundle(e.target.closest('[data-rw-panel]'));
      });
      this.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (this.classList.contains('rw--picking')) {
          const c = this.querySelector('[data-rw-card].is-picking');
          this.closePickers();
          c?.querySelector('[data-rw-add]')?.focus({ preventScroll: true });
        } else if (this.zoomed) this.zoom(false);
      });

      this.addEventListener('pointerover', (e) => {
        if (e.pointerType !== 'mouse') return;
        const card = e.target.closest('[data-rw-card]');
        if (card && this.contains(card)) this.hot(card.dataset.rwCard, false);
      });
      this.addEventListener('pointerout', (e) => {
        const card = e.target.closest('[data-rw-card]');
        if (card && !card.contains(e.relatedTarget)) this.clearHot();
      });

      this.stage.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') { e.preventDefault(); this.next(); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); this.prev(); }
      });

      this.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { this.panelHover = true; clearTimeout(this.autoTimer); } });
      this.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { this.panelHover = false; this.restartAutoBar(); } });
      const panelBox = this.querySelector('.rw__panel');
      if (panelBox) {
        panelBox.addEventListener('click', (e) => { if (e.target.closest('button, a, input, select, label')) this.engage(); });
        panelBox.addEventListener('change', () => this.engage());
        panelBox.addEventListener('touchstart', () => this.engage(), { passive: true });
        panelBox.addEventListener('wheel', () => this.engage(), { passive: true });
      }

      let acc = 0, lock = 0;
      this.stage.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
        e.preventDefault();
        const now = performance.now();
        if (now < lock) return;
        acc += e.deltaX;
        if (Math.abs(acc) > 45) {
          ((acc < 0) === (this.mode === 'cinema')) ? this.next() : this.prev();
          acc = 0;
          lock = now + 520;
        }
      }, { passive: false });

      this.stage.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        this.drag = { x: e.clientX, y: e.clientY, t: this.target, id: e.pointerId, samples: [{ x: e.clientX, time: e.timeStamp }] };
      });
      this.stage.addEventListener('pointermove', (e) => {
        const d = this.drag;
        if (!d || e.pointerId !== d.id) return;
        if (e.pointerType === 'mouse' && !(e.buttons & 1)) { end(e); return; }
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (!this.dragging) {
          if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
            this.dragging = true;
            this.classList.add('is-dragging');
            try { this.stage.setPointerCapture(e.pointerId); } catch (_) { }
          } else if (Math.abs(dy) > 10) { this.drag = null; return; }
          else return;
        }
        d.samples.push({ x: e.clientX, time: e.timeStamp });
        if (d.samples.length > 6) d.samples.shift();
        d.dx = dx;
        this.target = this.mode === 'cinema' ? d.t + dx / this.unit : d.t - dx / this.unit;
        this.kick();
      });
      const end = (e) => {
        const d = this.drag;
        if (!d || (e.pointerId !== undefined && e.pointerId !== d.id)) return;
        this.drag = null;
        if (!this.dragging) return;
        this.dragging = false;
        this.classList.remove('is-dragging');
        this.suppress = true;
        setTimeout(() => { this.suppress = false; }, 300);
        const a = d.samples[0], z = d.samples[d.samples.length - 1];
        const vx = z.time > a.time ? (z.x - a.x) / (z.time - a.time) : 0;
        const sign = this.mode === 'cinema' ? 1 : -1;
        const from = Math.round(d.t);
        if (this.mobile) {
          if (Math.abs(d.dx || 0) > 30 || Math.abs(vx) > 0.3) this.moveTo(from + sign * ((d.dx || vx) > 0 ? 1 : -1));
          else this.moveTo(from);
          return;
        }
        let i = Math.round(this.target + (sign * vx * 160) / this.unit);
        if (i === from && Math.abs(vx) > 0.3) i += sign * (vx > 0 ? 1 : -1);
        i = clamp(i, from - 2, from + 2);
        this.moveTo(i);
      };
      this.stage.addEventListener('pointerup', end);
      this.stage.addEventListener('pointercancel', (e) => {
        if (!this.drag || this.drag.id !== e.pointerId) return;
        const start = Math.round(this.drag.t);
        this.drag = null; this.dragging = false;
        this.classList.remove('is-dragging');
        this.moveTo(start);
      });
      this.stage.addEventListener('click', (e) => { if (this.suppress) { e.preventDefault(); e.stopPropagation(); } }, true);

      this.initCursor();
    }

    onClick(e) {
      const t = e.target;
      let el;
      if ((el = t.closest('[data-rw-pick-close]'))) return this.closePickers();
      if ((el = t.closest('[data-rw-zoom-close]'))) return this.zoom(false);
      if (this.lb && (t === this.lb || t === this.lbStage)) return this.zoom(false);
      if ((el = t.closest('[data-rw-zoom]'))) return this.zoom(true);
      if ((el = t.closest('[data-rw-next]'))) return this.next();
      if ((el = t.closest('[data-rw-prev]'))) return this.prev();
      if ((el = t.closest('[data-rw-tick]'))) return this.go(parseInt(el.dataset.rwTick, 10));
      if ((el = t.closest('[data-rw-variant]'))) {
        this.engage();
        const p = el.closest('[data-rw-panel]');
        return this.setLookVariant(p ? parseInt(p.dataset.rwPanel, 10) : this.index, parseInt(el.dataset.rwVariant, 10));
      }
      if ((el = t.closest('[data-rw-auto]'))) { if (!this.playing) this.engaged = false; return this.play(!this.playing); }
      if ((el = t.closest('[data-rw-pin]'))) { this.engage(); return this.hot(el.dataset.rwPin, true); }
      if ((el = t.closest('[data-rw-go]'))) {
        const s = this.sim.find((x) => x.el.contains(el));
        const k = s ? this.rankOf(s) : 0;
        if (k && Math.abs(k) < this.N / 2) this.moveTo(Math.round(this.target) + k);
        else if (!k) this.zoom(true);
        return;
      }
      if ((el = t.closest('[data-rw-confirm]'))) {
        const pk = el.closest('[data-rw-picker]');
        return this.onConfirm((pk && pk._card) || el.closest('[data-rw-card]'));
      }
      if ((el = t.closest('[data-rw-size-chip]'))) return this.onAdd(el.closest('[data-rw-card]'));
      if ((el = t.closest('[data-rw-add]'))) return this.onAdd(el.closest('[data-rw-card]'));
      if ((el = t.closest('[data-rw-all]'))) return this.addFullLook(el.closest('[data-rw-panel]'), el);
    }

    initPicker(pk) {
      if (!pk) return;
      try { pk._variants = JSON.parse(pk.querySelector('[data-rw-variants]').textContent); } catch (_) { pk._variants = []; }
      pk._card = pk.closest('[data-rw-card]');
      if (pk._card) pk._card._pk = pk;
      this.onOptionChange(pk, true);
    }

    initPickers() {
      this.querySelectorAll('[data-rw-picker]').forEach((pk) => this.initPicker(pk));
      this.panels.forEach((p) => this.recalcBundle(p));
    }

    selected(pk) {
      const groups = {};
      pk.querySelectorAll('[data-rw-option]').forEach((inp) => {
        const g = inp.dataset.rwOption;
        if (inp.tagName === 'SELECT') groups[g] = inp.value;
        else if (inp.checked) groups[g] = inp.value;
      });
      return Object.keys(groups).sort().map((k) => groups[k]);
    }

    onOptionChange(pk, initial) {
      if (!pk) return;
      const card = pk._card || pk.closest('[data-rw-card]');
      const sel = this.selected(pk);
      const vs = pk._variants || [];
      const match = vs.find((v) => v.o.every((o, i) => o === sel[i]));
      pk.querySelectorAll('input[data-rw-option]').forEach((inp) => {
        const g = parseInt(inp.dataset.rwOption, 10);
        const ok = vs.some((v) => v.a && v.o[g] === inp.value && v.o.every((o, i) => i === g || o === sel[i]));
        inp.closest('.rw__pill').classList.toggle('is-unavailable', !ok);
      });
      const btn = pk.querySelector('[data-rw-confirm]');
      const label = pk.querySelector('[data-rw-confirm-label]');
      const ok = !!(match && match.a);
      if (btn) btn.disabled = !ok;
      if (label) label.textContent = ok ? label.dataset.add : (this.dataset.msgSoldout || 'Sold out');
      card.dataset.selected = ok ? match.id : '';
      if (match && typeof match.p === 'number' && card) {
        card.dataset.priceCents = String(match.p);
        const panel = card.closest('[data-rw-panel]');
        const sample = panel?.querySelector('[data-rw-bundle]')?.dataset.sampleFormatted || card.querySelector('[data-rw-item-price]')?.textContent?.trim() || '';
        const formatted = this.formatLikeSample(match.p, sample);
        const itemPriceEl = card.querySelector('[data-rw-item-price]');
        const pickerPriceEl = pk.querySelector('[data-rw-picker-price]');
        if (itemPriceEl) itemPriceEl.textContent = formatted;
        if (pickerPriceEl) pickerPriceEl.textContent = formatted;
        if (!initial && panel) this.recalcBundle(panel);
      }
      const sizeValEl = card?.querySelector('[data-rw-size-val]');
      if (sizeValEl && sel.length) sizeValEl.textContent = sel.join(' / ');
      if (!initial) card.dataset.touched = '1';
    }

    msg(panel, text) { const m = panel && panel.querySelector('[data-rw-msg]'); if (m) m.textContent = text || ''; }

    buzz() {
      if (!this.mobile || this.reduce || typeof navigator.vibrate !== 'function') return;
      try { navigator.vibrate(12); } catch (_) { }
    }

    async cartAdd(items) {
      if (!window.VeltriqCart) throw new Error(this.dataset.msgError || 'Cart unavailable');
      return window.VeltriqCart.add(items, { openDrawer: this.dataset.afterAdd === 'drawer' });
    }

    onAdd(card) {
      if (!card || card.classList.contains('is-added') || card.classList.contains('is-loading')) return;
      const id = card.dataset.variantId;
      if (id) return this.addCard(card, id);
      const pk = this.pickerOf(card);
      if (!pk) return;
      const open = pk.hidden;
      this.openPicker(card, open);
      if (open) {
        pk.querySelector('input:checked, select')?.focus({ preventScroll: true });
        if (!this.mobile) this.reveal(card);
      }
    }

    onConfirm(card) {
      if (!card || !card.dataset.selected) return;
      card.dataset.touched = '1';
      this.addCard(card, card.dataset.selected);
    }

    async addCard(card, id) {
      const panel = card.closest('[data-rw-panel]');
      card.classList.add('is-loading');
      this.msg(panel, '');
      try {
        await this.cartAdd([{ id: Number(id), quantity: 1 }]);
        this.markAdded(card);
        this.buzz();
        this.checkComplete(panel);
      } catch (err) {
        card.classList.remove('is-loading');
        this.msg(panel, err?.message || this.dataset.msgError);
      }
    }

    markAdded(card) {
      card.classList.remove('is-loading', 'is-picking');
      card.classList.add('is-added');
      const pk = this.pickerOf(card);
      if (pk) { pk.hidden = true; this.dock(pk); }
      const btn = card.querySelector('[data-rw-add]');
      if (btn) {
        btn.setAttribute('aria-label', btn.dataset.addedLabel || btn.getAttribute('aria-label'));
        btn.removeAttribute('aria-expanded');
      }
      this.syncPicking();
    }

    formatLikeSample(cents, sampleStr) {
      const numVal = (cents / 100).toFixed(2);
      if (!sampleStr) return `$${numVal}`;
      return sampleStr.replace(/\d[\d.,]*/, numVal);
    }

    recalcBundle(panel) {
      if (!panel) return;
      const bundleBox = panel.querySelector('[data-rw-bundle]');
      if (!bundleBox) return;
      const discount = Number(bundleBox.dataset.discount || 0);
      const sample = bundleBox.dataset.sampleFormatted || '$0.00';
      const cards = Array.from(panel.querySelectorAll('[data-rw-card]:not(.is-soldout)'));
      let sum = 0;
      let includedCount = 0;
      cards.forEach((c) => {
        const chk = c.querySelector('[data-rw-include]');
        const inc = chk ? chk.checked : true;
        c.classList.toggle('is-excluded', !inc);
        if (inc) {
          sum += Number(c.dataset.priceCents || 0);
          includedCount += 1;
        }
      });
      const rawSum = sum;
      if (discount > 0) sum = Math.round(sum * (100 - discount) / 100);
      const prevCents = Number(bundleBox.dataset.liveCents ?? bundleBox.dataset.baseCents ?? sum);
      bundleBox.dataset.liveCents = String(sum);
      const strikeEl = bundleBox.querySelector('.rw__bundle-price s');
      if (strikeEl) strikeEl.textContent = this.formatLikeSample(rawSum, sample);
      const totalEl = bundleBox.querySelector('[data-rw-bundle-total]');
      const mobileTotalEl = bundleBox.querySelector('[data-rw-bundle-total-m]');
      const cta = panel.querySelector('[data-rw-all]');
      if (cta) cta.disabled = includedCount === 0;

      if (this.reduce || prevCents === sum) {
        const formatted = this.formatLikeSample(sum, sample);
        if (totalEl) totalEl.textContent = formatted;
        if (mobileTotalEl) mobileTotalEl.textContent = formatted;
        return;
      }

      const startT = performance.now();
      const dur = 340;
      const tickPrice = (now) => {
        const p = Math.min(1, (now - startT) / dur);
        const eased = 1 - Math.pow(1 - p, 3);
        const cur = Math.round(prevCents + (sum - prevCents) * eased);
        const formatted = this.formatLikeSample(cur, sample);
        if (totalEl) totalEl.textContent = formatted;
        if (mobileTotalEl) mobileTotalEl.textContent = formatted;
        if (p < 1) requestAnimationFrame(tickPrice);
      };
      requestAnimationFrame(tickPrice);
    }

    async addFullLook(panel, btn) {
      if (!panel) return;
      const cta = btn || panel.querySelector('[data-rw-all]');
      if (panel.classList.contains('is-complete') || cta?.classList.contains('is-loading')) return;
      const cards = Array.from(panel.querySelectorAll('[data-rw-card]:not([data-placeholder])'))
        .filter((c) => {
          if (c.classList.contains('is-added') || c.classList.contains('is-soldout')) return false;
          const chk = c.querySelector('[data-rw-include]');
          return chk ? chk.checked : true;
        });
      const items = [], ready = [], pending = [];
      cards.forEach((c) => {
        // Use explicit variantId OR pre-resolved default available variant from picker so 1-click works immediately.
        const id = c.dataset.variantId || c.dataset.selected || '';
        if (id) { items.push({ id: Number(id), quantity: 1 }); ready.push(c); } else pending.push(c);
      });
      this.msg(panel, '');
      if (items.length) {
        cta?.classList.add('is-loading');
        // Choreographed piece-by-piece assembly pulse before opening the bag drawer
        if (!this.reduce) {
          for (let idx = 0; idx < ready.length; idx++) {
            ready[idx].classList.add('is-loading', 'is-cascading');
            const slotNum = ready[idx].dataset.rwCard;
            this.hot(slotNum, false);
            await new Promise((r) => setTimeout(r, 130));
          }
          this.clearHot();
        } else {
          ready.forEach((c) => c.classList.add('is-loading'));
        }
        try {
          await this.cartAdd(items);
          ready.forEach((c) => {
            c.classList.remove('is-cascading');
            this.markAdded(c);
          });
          this.buzz();
        } catch (err) {
          ready.forEach((c) => c.classList.remove('is-loading', 'is-cascading'));
          this.msg(panel, err?.message || this.dataset.msgError);
        }
        cta?.classList.remove('is-loading');
      }
      if (pending.length) {
        (this.mobile ? pending.slice(0, 1) : pending).forEach((c) => this.openPicker(c, true));
        this.msg(panel, (this.dataset.msgChoose || 'Choose options for: [items]').replace('[items]', pending.map((c) => c.dataset.title).join(', ')));
        this.reveal(pending[0]);
      }
      this.checkComplete(panel);
    }

    checkComplete(panel) {
      if (!panel) return;
      const cards = Array.from(panel.querySelectorAll('[data-rw-card]:not([data-placeholder])'))
        .filter((c) => !c.classList.contains('is-soldout'));
      if (cards.length < 2 || !cards.every((c) => c.classList.contains('is-added'))) return;
      panel.classList.add('is-complete');
      this.msg(panel, '');
    }
  }

  customElements.define('runway-section', RunwaySection);
})();
