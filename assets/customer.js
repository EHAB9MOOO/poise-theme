(() => {
  // Password recovery panel toggle on login page
  const loginRoot = document.querySelector('[data-vq-login-root]');
  if (loginRoot) {
    const loginPanel = loginRoot.querySelector('[data-vq-login-panel]');
    const recoverPanel = loginRoot.querySelector('[data-vq-recover-panel]');
    const syncHash = () => {
      const isRecover = window.location.hash === '#recover';
      if (loginPanel) loginPanel.hidden = isRecover;
      if (recoverPanel) recoverPanel.hidden = !isRecover;
      const focusEl = (isRecover ? recoverPanel : loginPanel)?.querySelector('input');
      if (focusEl && document.activeElement !== document.body) {
        focusEl.focus({ preventScroll: true });
      }
    };
    syncHash();
    window.addEventListener('hashchange', syncHash);
    loginRoot.addEventListener('click', (e) => {
      const trigger = e.target.closest('[data-vq-toggle-recover]');
      if (!trigger) return;
      e.preventDefault();
      window.location.hash = trigger.dataset.vqToggleRecover === 'show' ? '#recover' : '#login';
      syncHash();
    });
  }

  // Accessible Show / Hide Password toggle
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-vq-pw-toggle]');
    if (!btn) return;
    const input = document.getElementById(btn.dataset.vqPwToggle);
    if (!input) return;
    const revealing = input.type === 'password';
    input.type = revealing ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(revealing));
    btn.setAttribute('aria-label', revealing ? (btn.dataset.labelHide || 'Hide password') : (btn.dataset.labelShow || 'Show password'));
    const eye = btn.querySelector('.vq-pw-toggle__eye');
    const eyeOff = btn.querySelector('.vq-pw-toggle__eye-off');
    if (eye) eye.hidden = revealing;
    if (eyeOff) eyeOff.hidden = !revealing;
    input.focus({ preventScroll: true });
  });

  // Honest 5-character Shopify minimum password readiness hint
  document.querySelectorAll('[data-vq-pw-check]').forEach((input) => {
    const hint = document.getElementById(input.dataset.vqPwCheck);
    if (!hint) return;
    const label = hint.querySelector('[data-vq-pw-hint-text]');
    const update = () => {
      const ok = input.value.length >= 5;
      hint.classList.toggle('is-ready', ok);
      if (label) {
        label.textContent = ok ? (hint.dataset.hintReady || label.textContent) : (hint.dataset.hintDefault || label.textContent);
      }
    };
    input.addEventListener('input', update);
    update();
  });

  // Address book add / edit / delete & Shopify CountryProvinceSelector
  const addrRoot = document.querySelector('[data-vq-addresses]');
  if (!addrRoot) return;

  addrRoot.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('[data-vq-addr-toggle]');
    if (toggleBtn) {
      const target = document.getElementById(toggleBtn.getAttribute('aria-controls'));
      if (target) {
        const nextHidden = !target.hidden;
        target.hidden = nextHidden;
        toggleBtn.setAttribute('aria-expanded', String(!nextHidden));
      }
      return;
    }

    const delBtn = e.target.closest('[data-vq-addr-delete]');
    if (delBtn) {
      const confirmMsg = delBtn.dataset.confirmMessage || 'Delete this address?';
      if (!window.confirm(confirmMsg)) return;
      const form = document.createElement('form');
      form.method = 'post';
      form.action = delBtn.dataset.target;
      const methodInput = document.createElement('input');
      methodInput.type = 'hidden';
      methodInput.name = '_method';
      methodInput.value = 'delete';
      form.appendChild(methodInput);
      document.body.appendChild(form);
      form.submit();
    }
  });

  if (window.Shopify && typeof window.Shopify.CountryProvinceSelector === 'function') {
    addrRoot.querySelectorAll('[data-country-selector]').forEach((select) => {
      const formId = select.dataset.formId;
      const defaultCountry = select.dataset.default;
      if (defaultCountry) select.value = defaultCountry;
      new window.Shopify.CountryProvinceSelector(
        `AddressCountry_${formId}`,
        `AddressProvince_${formId}`,
        { hideElement: `AddressProvinceContainer_${formId}` }
      );
    });
  }
})();
