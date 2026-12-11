(() => {
  const routes = window.Veltriq?.routes || {
    cart_add_url: '/cart/add',
    cart_change_url: '/cart/change',
    cart_update_url: '/cart/update',
    cart_url: '/cart'
  };

  function announce(msg) {
    const live = document.getElementById('vq-live-region');
    if (live) live.textContent = msg;
  }

  function showCartError(message) {
    const box = document.querySelector('[data-vq-cart-errors]');
    if (box) box.textContent = message || '';
  }

  function applySectionUpdates(sections) {
    if (!sections) return;
    if (sections['cart-drawer']) {
      const doc = new DOMParser().parseFromString(sections['cart-drawer'], 'text/html');
      const nextInner = doc.getElementById('vq-cart-drawer-inner');
      const curInner = document.getElementById('vq-cart-drawer-inner');
      if (nextInner && curInner) {
        nextInner.querySelectorAll('.vq-cart-item').forEach((el, idx) => {
          el.style.setProperty('--item-idx', String(idx));
        });
        const preserveFocus = !curInner.closest('[hidden]') &&
          (curInner.contains(document.activeElement) || document.activeElement === document.body);
        curInner.replaceWith(nextInner);
        if (preserveFocus) nextInner.querySelector('button[data-vq-drawer-close]')?.focus({ preventScroll: true });
      }
    }
    if (sections['cart-icon-bubble']) {
      const doc = new DOMParser().parseFromString(sections['cart-icon-bubble'], 'text/html');
      const bubble = document.getElementById('vq-cart-icon-bubble');
      const nextCount = doc.querySelector('[data-vq-cart-count]');
      const curCount = bubble?.querySelector('[data-vq-cart-count]');
      if (nextCount) {
        const val = nextCount.textContent.trim();
        const nextAria = nextCount.getAttribute('data-vq-cart-aria');
        if (curCount) {
          curCount.textContent = val;
          curCount.classList.toggle('is-empty', val === '0');
        }
        if (nextAria && bubble) {
          bubble.setAttribute('aria-label', nextAria);
        }
        document.querySelectorAll('[data-vq-dock-cart-count]').forEach((badge) => {
          badge.textContent = val;
          badge.classList.toggle('is-empty', val === '0');
        });
        if (nextAria) {
          document.querySelectorAll('[data-vq-dock-bag]').forEach((bagBtn) => {
            bagBtn.setAttribute('aria-label', nextAria);
          });
        }
      }
    }
  }

  async function requestCart(endpoint, body) {
    const hasDrawer = Boolean(document.getElementById('vq-cart-drawer'));
    const drawerPanel = hasDrawer ? document.querySelector('#vq-cart-drawer .vq-drawer__panel') : null;
    drawerPanel?.classList.add('is-updating');
    try {
      const sectionList = hasDrawer ? 'cart-drawer,cart-icon-bubble' : 'cart-icon-bubble';
      const res = await fetch(`${endpoint}.js`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          ...body,
          sections: sectionList,
          sections_url: window.location.pathname
        })
      });
      const rawText = await res.text();
      let data = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch (_) {
          data = {};
        }
      }
      if (!res.ok) {
        throw new Error(data.description || data.message || window.Veltriq?.strings?.cartError || 'Cart error');
      }
      applySectionUpdates(data.sections);
      return data;
    } finally {
      drawerPanel?.classList.remove('is-updating');
    }
  }

  const VeltriqCart = {
    async add(items, options = {}) {
      showCartError('');
      try {
        const data = await requestCart(routes.cart_add_url, { items });
        announce(window.Veltriq?.strings?.addedToCart || 'Added to bag');
        if (options.openDrawer && window.Veltriq?.cartType === 'drawer' && window.VeltriqUI) {
          window.VeltriqUI.openDrawer('vq-cart-drawer', options.trigger);
        } else if (options.openDrawer && window.Veltriq?.cartType === 'page') {
          window.location.href = routes.cart_url;
        }
        return data;
      } catch (err) {
        const msg = err?.message || window.Veltriq?.strings?.cartError || 'Cart error';
        showCartError(msg);
        announce(msg);
        if (options.openDrawer && window.Veltriq?.cartType === 'drawer' && window.VeltriqUI) {
          window.VeltriqUI.openDrawer('vq-cart-drawer', options.trigger);
          showCartError(msg);
        }
        throw err;
      }
    },

    async change(line, quantity) {
      showCartError('');
      try {
        return await requestCart(routes.cart_change_url, { line: Number(line), quantity: Number(quantity) });
      } catch (err) {
        showCartError(err.message);
        throw err;
      }
    },

    async updateNote(note) {
      return requestCart(routes.cart_update_url, { note });
    }
  };

  window.VeltriqCart = VeltriqCart;

  document.addEventListener('click', (e) => {
    const qtyBtn = e.target.closest('[data-vq-qty-change]');
    if (!qtyBtn) return;
    e.preventDefault();
    const line = Number(qtyBtn.dataset.vqQtyChange);
    const qty = Math.max(0, Number(qtyBtn.dataset.qty));
    qtyBtn.disabled = true;
    VeltriqCart.change(line, qty).catch(() => {}).finally(() => { qtyBtn.disabled = false; });
  });

  let noteTimer = null;
  document.addEventListener('input', (e) => {
    const noteEl = e.target.closest('[data-vq-cart-note]');
    if (!noteEl) return;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => {
      VeltriqCart.updateNote(noteEl.value).catch(() => {});
    }, 450);
  });
})();
