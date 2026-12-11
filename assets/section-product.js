(() => {
  if (!customElements.get('product-form-controller')) {
    class ProductFormController extends HTMLElement {
      connectedCallback() {
        const jsonEl = this.querySelector('[data-vq-variants-json]');
        this.variants = jsonEl ? JSON.parse(jsonEl.textContent || '[]') : [];
        this.strings = window.Veltriq?.strings || {};

        this.querySelectorAll('[data-vq-thumb]').forEach((btn) => {
          btn.addEventListener('click', () => this.showMedia(btn.dataset.vqThumb));
        });

        this.querySelectorAll('input[data-option-position]').forEach((inp) => {
          inp.addEventListener('change', () => this.onVariantChange());
        });

        this.querySelectorAll('[data-vq-pdp-qty]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const input = this.querySelector('[data-vq-pdp-qty-input]');
            if (!input) return;
            const delta = parseInt(btn.dataset.vqPdpQty, 10) || 0;
            input.value = String(Math.max(1, Math.min(99, (parseInt(input.value, 10) || 1) + delta)));
          });
        });

        const form = this.querySelector('[data-vq-product-form]');
        if (form) {
          form.addEventListener('submit', (e) => this.onSubmit(e, form));
        }

        this.initZoomLightbox();
        this.initSizeGuide();
        this.initStickyBar(form);

        const shareBtn = this.querySelector('[data-vq-share]');
        if (shareBtn) {
          shareBtn.addEventListener('click', async () => {
            const url = shareBtn.dataset.shareUrl || window.location.href;
            const title = shareBtn.dataset.shareTitle || document.title;
            const label = shareBtn.querySelector('[data-vq-share-label]');
            try {
              if (navigator.share) {
                await navigator.share({ title, url });
              } else if (navigator.clipboard) {
                await navigator.clipboard.writeText(url);
                if (label) {
                  const orig = label.textContent;
                  label.textContent = shareBtn.dataset.copiedLabel || 'Link copied';
                  setTimeout(() => { label.textContent = orig; }, 2200);
                }
              }
            } catch (_) { }
          });
        }
      }

      initZoomLightbox() {
        const dialog = this.querySelector('[data-vq-zoom-dialog]');
        const imgEl = this.querySelector('[data-vq-zoom-img]');
        const counterEl = this.querySelector('[data-vq-zoom-counter]');
        const triggers = Array.from(this.querySelectorAll('[data-vq-zoom-open]'));
        if (!dialog || !imgEl || !triggers.length) return;

        const urls = triggers.map((t) => t.dataset.vqZoomOpen);
        let idx = 0;

        const renderZoom = (nextIdx) => {
          idx = ((nextIdx % urls.length) + urls.length) % urls.length;
          imgEl.src = urls[idx];
          if (counterEl) {
            counterEl.textContent = `${String(idx + 1).padStart(2, '0')} / ${String(urls.length).padStart(2, '0')}`;
          }
        };

        triggers.forEach((btn, i) => {
          btn.addEventListener('click', () => {
            renderZoom(i);
            dialog.showModal();
          });
        });

        this.querySelector('[data-vq-zoom-prev]')?.addEventListener('click', () => renderZoom(idx - 1));
        this.querySelector('[data-vq-zoom-next]')?.addEventListener('click', () => renderZoom(idx + 1));
        this.querySelector('[data-vq-zoom-close]')?.addEventListener('click', () => dialog.close());
        dialog.addEventListener('keydown', (e) => {
          if (e.key === 'ArrowRight') renderZoom(idx + 1);
          if (e.key === 'ArrowLeft') renderZoom(idx - 1);
        });
      }

      initSizeGuide() {
        const dialog = this.querySelector('[data-vq-size-dialog]');
        if (!dialog) return;

        this.addEventListener('click', (e) => {
          const trigger = e.target.closest('[data-vq-size-guide-open]');
          if (trigger && !dialog.open) {
            e.preventDefault();
            dialog.showModal();
          }
        });
        this.querySelector('[data-vq-size-close]')?.addEventListener('click', () => dialog.close());
        dialog.addEventListener('click', (e) => {
          if (e.target === dialog) dialog.close();
        });

        dialog.querySelectorAll('[data-vq-unit]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const unit = btn.dataset.vqUnit;
            dialog.querySelectorAll('[data-vq-unit]').forEach((b) => {
              const active = b === btn;
              b.classList.toggle('is-active', active);
              b.setAttribute('aria-pressed', String(active));
            });
            dialog.querySelectorAll('[data-cm][data-in]').forEach((cell) => {
              cell.textContent = unit === 'in' ? cell.dataset.in : cell.dataset.cm;
            });
          });
        });
      }

      initStickyBar(form) {
        const bar = this.querySelector('[data-vq-sticky-bar]');
        const buyZone = this.querySelector('[data-vq-pdp-buy]');
        const stickyBtn = this.querySelector('[data-vq-sticky-add]');
        if (!bar || !buyZone || !stickyBtn || !form) return;

        const io = new IntersectionObserver((entries) => {
          bar.hidden = entries[0].isIntersecting;
        }, { threshold: 0.1 });
        io.observe(buyZone);

        stickyBtn.addEventListener('click', () => {
          this.drawerTrigger = stickyBtn;
          try { form.requestSubmit(); } finally { this.drawerTrigger = null; }
        });
      }

      showMedia(mediaId) {
        if (!mediaId) return;
        this.querySelectorAll('[data-media-id]').forEach((slide) => {
          slide.classList.toggle('is-active', String(slide.dataset.mediaId) === String(mediaId));
        });
        this.querySelectorAll('[data-vq-thumb]').forEach((btn) => {
          const active = String(btn.dataset.vqThumb) === String(mediaId);
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-current', String(active));
        });
      }

      onVariantChange() {
        const selected = [];
        this.querySelectorAll('fieldset.vq-variant-group').forEach((fs, idx) => {
          const checked = fs.querySelector('input:checked');
          if (checked) {
            selected[idx] = checked.value;
            const labelEl = fs.querySelector(`[data-vq-selected-option="${idx}"]`);
            if (labelEl) labelEl.textContent = checked.value;
          }
        });

        const match = this.variants.find((v) => v.options.every((opt, i) => opt === selected[i]));

        this.querySelectorAll('input[data-option-position]').forEach((inp) => {
          const pos = parseInt(inp.dataset.optionPosition, 10);
          const avail = this.variants.some((v) => v.available && v.options[pos] === inp.value && v.options.every((o, i) => i === pos || o === selected[i]));
          inp.closest('.vq-variant-pill')?.classList.toggle('is-soldout', !avail);
        });

        const submitBtn = this.querySelector('[data-vq-pdp-submit]');
        const submitText = this.querySelector('[data-vq-pdp-submit-text]');
        const stickyBtn = this.querySelector('[data-vq-sticky-add]');
        const stickyText = this.querySelector('[data-vq-sticky-text]');
        const stickyPrice = this.querySelector('[data-vq-sticky-price]');
        const errEl = this.querySelector('[data-vq-pdp-error]');
        if (errEl) errEl.textContent = '';

        if (!match) {
          if (submitBtn) submitBtn.disabled = true;
          if (stickyBtn) stickyBtn.disabled = true;
          if (submitText) submitText.textContent = this.strings.unavailable || 'Unavailable';
          if (stickyText) stickyText.textContent = this.strings.unavailable || 'Unavailable';
          return;
        }

        this.querySelectorAll('[data-vq-variant-input]').forEach((inp) => {
          inp.value = String(match.id);
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        });

        if (this.dataset.updateUrl === 'true' && window.history.replaceState) {
          const url = new URL(window.location.href);
          url.searchParams.set('variant', String(match.id));
          window.history.replaceState({}, '', url.toString());
        }

        if (match.media_id) this.showMedia(match.media_id);

        const skuWrap = this.querySelector('[data-vq-sku]');
        const skuVal = this.querySelector('[data-vq-sku-val]');
        if (skuWrap && skuVal) {
          skuWrap.hidden = !match.sku;
          skuVal.textContent = match.sku || '';
        }

        const priceWrap = this.querySelector('[data-vq-pdp-price]');
        if (priceWrap) {
          const cur = priceWrap.querySelector('.vq-price__current');
          if (cur) cur.textContent = match.price_formatted;
          const cmp = priceWrap.querySelector('.vq-price__compare');
          if (cmp) {
            if (match.compare_formatted) { cmp.textContent = match.compare_formatted; cmp.hidden = false; }
            else cmp.hidden = true;
          }
        }
        if (stickyPrice) stickyPrice.textContent = match.price_formatted;

        const ctaLabel = match.available
          ? (this.strings.addToCart || 'Add to bag')
          : (this.strings.soldOut || 'Sold out');
        if (submitBtn) submitBtn.disabled = !match.available;
        if (submitText) submitText.textContent = ctaLabel;
        if (stickyBtn) stickyBtn.disabled = !match.available;
        if (stickyText) stickyText.textContent = ctaLabel;

        const invBox = this.querySelector('[data-vq-inventory]');
        if (invBox) {
          const thresh = parseInt(invBox.dataset.threshold || '10', 10);
          const qty = Number(match.inventory_quantity || 0);
          const managed = Boolean(match.inventory_managed);
          const invTxt = invBox.querySelector('[data-vq-inventory-text]');
          const invFill = invBox.querySelector('[data-vq-inventory-fill]');
          let state = 'in';
          let pct = 100;
          let label = invBox.dataset.inLabel || 'In stock';
          if (!match.available) {
            state = 'out';
            pct = 0;
            label = invBox.dataset.outLabel || 'Out of stock';
          } else if (managed && qty > 0 && qty <= thresh) {
            state = 'low';
            pct = Math.max(15, Math.round((qty / thresh) * 100));
            label = (invBox.dataset.lowTemplate || 'Low stock: [count] left').replace('[count]', String(qty));
          }
          invBox.classList.remove('is-in', 'is-low', 'is-out');
          invBox.classList.add(`is-${state}`);
          if (invTxt) invTxt.textContent = label;
          if (invFill) invFill.style.width = `${pct}%`;
        }

        const pickup = this.querySelector('pickup-availability');
        if (pickup && typeof pickup.fetchAvailability === 'function') {
          pickup.fetchAvailability(match.id);
        }
      }

      async onSubmit(e, form) {
        if (!window.VeltriqCart || window.Veltriq?.cartType !== 'drawer') return;
        if (!form.reportValidity()) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        const submitBtn = this.querySelector('[data-vq-pdp-submit]');
        const errEl = this.querySelector('[data-vq-pdp-error]');
        if (errEl) errEl.textContent = '';
        if (submitBtn) submitBtn.disabled = true;

        const returnTrigger = this.drawerTrigger || e.submitter || submitBtn;
        const formData = new FormData(form);
        const id = Number(formData.get('id'));
        const quantity = Number(formData.get('quantity') || 1);
        const sellingPlan = formData.get('selling_plan');
        const payload = { id, quantity };
        if (sellingPlan) payload.selling_plan = Number(sellingPlan);

        const properties = {};
        for (const [k, v] of formData.entries()) {
          const m = /^properties\[(.+)\]$/.exec(k);
          if (m && String(v).trim() !== '') {
            properties[m[1]] = String(v);
          }
        }
        if (Object.keys(properties).length > 0) {
          payload.properties = properties;
        }

        try {
          await window.VeltriqCart.add([payload], { openDrawer: true, trigger: returnTrigger });
        } catch (err) {
          if (errEl) errEl.textContent = err?.message || this.strings.cartError || 'Unable to add item.';
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      }
    }
    customElements.define('product-form-controller', ProductFormController);
  }

  if (!customElements.get('pickup-availability')) {
    class PickupAvailability extends HTMLElement {
      connectedCallback() {
        const id = this.dataset.variantId;
        if (id) this.fetchAvailability(id);
      }

      async fetchAvailability(variantId) {
        const base = (this.dataset.baseUrl || '/').replace(/\/$/, '');
        try {
          const res = await fetch(`${base}/variants/${variantId}/?section_id=pickup-availability`);
          if (!res.ok) return;
          const html = await res.text();
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const content = doc.querySelector('.vq-pickup');
          this.replaceChildren();
          if (content) this.appendChild(content);
        } catch (_) { }
      }
    }
    customElements.define('pickup-availability', PickupAvailability);
  }

  if (!customElements.get('product-recommendations')) {
    class ProductRecommendations extends HTMLElement {
      connectedCallback() {
        if (!this.dataset.url) return;
        const isComp = this.hasAttribute('data-vq-complementary');
        const io = new IntersectionObserver(async (entries) => {
          if (!entries[0].isIntersecting) return;
          io.disconnect();
          try {
            const res = await fetch(this.dataset.url);
            if (!res.ok) return;
            const html = await res.text();
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const sel = isComp ? 'product-recommendations[data-vq-complementary]' : 'product-recommendations:not([data-vq-complementary])';
            const recs = doc.querySelector(sel) || doc.querySelector('product-recommendations');
            if (recs && recs.innerHTML.trim().length) {
              this.innerHTML = recs.innerHTML;
            }
          } catch (_) { }
        }, { rootMargin: '0px 0px 300px 0px' });
        io.observe(this);
      }
    }
    customElements.define('product-recommendations', ProductRecommendations);
  }
})();
