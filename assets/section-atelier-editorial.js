(() => {
  if (!customElements.get('atelier-departments')) {
    class AtelierDepartments extends HTMLElement {
      connectedCallback() {
        const rows = Array.from(this.querySelectorAll('[data-dept-row]'));
        const plates = Array.from(this.querySelectorAll('[data-dept-plate]'));
        const triggers = Array.from(this.querySelectorAll('[data-dept-trigger]'));
        const stageCta = this.querySelector('[data-dept-stage-cta]');
        if (!rows.length || !plates.length) return;

        let activeIdx = 0;
        const activate = (idx) => {
          activeIdx = idx;
          rows.forEach((r, i) => r.classList.toggle('is-active', i === idx));
          plates.forEach((p, i) => p.classList.toggle('is-active', i === idx));
          const activeLink = triggers[idx];
          if (stageCta && activeLink) {
            const href = activeLink.getAttribute('href');
            if (href) stageCta.setAttribute('href', href);
          }
        };

        let lastPointerDown = 0;
        triggers.forEach((link) => {
          const idx = Number(link.dataset.deptTrigger || 0);
          link.addEventListener('pointerdown', () => {
            lastPointerDown = performance.now();
          });
          link.addEventListener('pointerenter', (e) => {
            if (e.pointerType === 'mouse' && window.innerWidth > 989) activate(idx);
          });
          link.addEventListener('focus', () => {
            if (performance.now() - lastPointerDown > 450) activate(idx);
          });
          link.addEventListener('click', (e) => {
            const isTouchOrMobile = window.innerWidth <= 989 || !window.matchMedia('(hover: hover) and (pointer: fine)').matches;
            if (isTouchOrMobile && activeIdx !== idx) {
              e.preventDefault();
              activate(idx);
            }
          });
        });
      }
    }
    customElements.define('atelier-departments', AtelierDepartments);
  }

  if (!customElements.get('atelier-craft')) {
    class AtelierCraft extends HTMLElement {
      connectedCallback() {
        const cards = Array.from(this.querySelectorAll('[data-craft-card]'));
        const tabs = Array.from(this.querySelectorAll('[data-craft-tab]'));
        const pins = Array.from(this.querySelectorAll('[data-craft-pin]'));

        const selectSpec = (idx) => {
          cards.forEach((c, i) => {
            const active = i === idx;
            c.classList.toggle('is-active', active);
            const body = c.querySelector('.vq-craft-card__body');
            if (body) body.hidden = !active;
          });
          tabs.forEach((t, i) => t.setAttribute('aria-selected', String(i === idx)));
          pins.forEach((p, i) => {
            p.classList.toggle('is-active', i === idx);
            p.setAttribute('aria-pressed', String(i === idx));
          });
        };

        tabs.forEach((btn) => {
          btn.addEventListener('click', () => selectSpec(Number(btn.dataset.craftTab || 0)));
        });
        pins.forEach((pin) => {
          pin.addEventListener('click', () => selectSpec(Number(pin.dataset.craftPin || 0)));
        });
      }
    }
    customElements.define('atelier-craft', AtelierCraft);
  }

  if (!customElements.get('atelier-marquee')) {
    class AtelierMarquee extends HTMLElement {
      connectedCallback() {
        const btn = this.querySelector('[data-marquee-toggle]');
        if (!btn) return;
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        let playing = !reduced;
        let rate = 1;
        let targetBoost = 0;
        let rafId = 0;
        let lastY = window.scrollY;

        const getTrackAnims = () => {
          const tracks = Array.from(this.querySelectorAll('.vq-marquee__track'));
          return tracks.flatMap((t) => (typeof t.getAnimations === 'function' ? t.getAnimations() : []));
        };

        const sync = () => {
          this.classList.toggle('is-paused', !playing);
          btn.setAttribute('aria-pressed', String(playing));
          btn.setAttribute('aria-label', playing ? (btn.dataset.pauseLabel || 'Pause autoplay') : (btn.dataset.resumeLabel || 'Resume autoplay'));
          btn.textContent = playing ? 'Ⅱ' : '▶';
          if (!playing) {
            rate = 1;
            targetBoost = 0;
            this.dataset.velocityActive = 'false';
          }
        };
        sync();

        btn.addEventListener('click', () => {
          playing = !playing;
          sync();
        });

        // React Bits Scroll-Velocity spring modulation (Web Animations playbackRate)
        if (!reduced) {
          const tickVelocity = () => {
            rafId = 0;
            if (!playing) return;
            targetBoost *= 0.86;
            const desired = 1 + targetBoost;
            rate += (desired - rate) * 0.16;
            if (Math.abs(rate - 1) < 0.015 && targetBoost < 0.015) {
              rate = 1;
              targetBoost = 0;
              this.dataset.velocityActive = 'false';
            } else {
              this.dataset.velocityActive = 'true';
              rafId = requestAnimationFrame(tickVelocity);
            }
            this.style.setProperty('--marquee-rate', rate.toFixed(3));
            getTrackAnims().forEach((a) => {
              try { a.playbackRate = rate; } catch (e) { }
            });
          };

          this._onScroll = () => {
            const nowY = window.scrollY;
            const dy = Math.abs(nowY - lastY);
            lastY = nowY;
            if (!playing || dy < 2) return;
            targetBoost = Math.min(2.6, targetBoost + dy * 0.032);
            if (!rafId) rafId = requestAnimationFrame(tickVelocity);
          };
          window.addEventListener('scroll', this._onScroll, { passive: true });
        }
      }

      disconnectedCallback() {
        if (this._onScroll) window.removeEventListener('scroll', this._onScroll);
      }
    }
    customElements.define('atelier-marquee', AtelierMarquee);
  }

  if (!customElements.get('atelier-lookbook-accordion')) {
    class AtelierLookbookAccordion extends HTMLElement {
      connectedCallback() {
        const panels = Array.from(this.querySelectorAll('[data-acc-panel]'));
        const triggers = Array.from(this.querySelectorAll('[data-acc-trigger]'));
        if (!panels.length) return;

        let activeIndex = 0;
        const activate = (idx) => {
          const clamped = Math.max(0, Math.min(panels.length - 1, idx));
          activeIndex = clamped;
          this.style.setProperty('--acc-active', String(clamped));
          panels.forEach((panel, i) => {
            const isOn = i === clamped;
            panel.classList.toggle('is-active', isOn);
          });
          triggers.forEach((btn, i) => {
            btn.setAttribute('aria-expanded', String(i === clamped));
          });
        };

        triggers.forEach((btn, i) => {
          btn.addEventListener('click', () => activate(i));
        });

        panels.forEach((panel, i) => {
          panel.addEventListener('pointerenter', (e) => {
            if (e.pointerType === 'mouse' && window.innerWidth > 960) activate(i);
          });
        });

        this.addEventListener('keydown', (e) => {
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          const isRtl = document.documentElement.dir === 'rtl';
          const step = (e.key === 'ArrowRight' ? 1 : -1) * (isRtl ? -1 : 1);
          const next = (activeIndex + step + panels.length) % panels.length;
          e.preventDefault();
          activate(next);
          triggers[next]?.focus({ preventScroll: true });
        });

        activate(0);
      }
    }
    customElements.define('atelier-lookbook-accordion', AtelierLookbookAccordion);
  }

  if (!customElements.get('atelier-film-reel')) {
    class AtelierFilmReel extends HTMLElement {
      connectedCallback() {
        const btn = this.querySelector('[data-reel-toggle]');
        const video = this.querySelector('video');
        if (!btn) return;
        let playing = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const sync = () => {
          this.classList.toggle('is-paused', !playing);
          btn.setAttribute('aria-pressed', String(playing));
          btn.setAttribute('aria-label', playing ? (btn.dataset.pauseLabel || 'Pause autoplay') : (btn.dataset.resumeLabel || 'Resume autoplay'));
          btn.textContent = playing ? 'Ⅱ' : '▶';
          if (video) {
            if (playing) video.play().catch(() => { });
            else video.pause();
          }
        };
        sync();
        btn.addEventListener('click', () => {
          playing = !playing;
          sync();
        });
      }
    }
    customElements.define('atelier-film-reel', AtelierFilmReel);
  }
})();
