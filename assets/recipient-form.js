(() => {
  if (customElements.get('recipient-form')) return;

  class RecipientForm extends HTMLElement {
    connectedCallback() {
      this.checkbox = this.querySelector('[data-vq-recipient-checkbox]');
      this.fieldsWrap = this.querySelector('[data-vq-recipient-fields]');
      this.inputs = Array.from(this.querySelectorAll('[data-vq-recipient-input]'));
      this.offsetInput = this.querySelector('[data-vq-recipient-offset]');
      this.emailInput = this.querySelector('input[type="email"]');
      if (!this.checkbox || !this.fieldsWrap) return;

      this.checkbox.disabled = false;
      if (this.offsetInput) {
        this.offsetInput.value = String(new Date().getTimezoneOffset());
      }

      this.checkbox.addEventListener('change', () => this.syncState());
      this.syncState();
    }

    syncState() {
      const enabled = this.checkbox.checked;
      this.fieldsWrap.hidden = !enabled;
      this.inputs.forEach((el) => {
        el.disabled = !enabled;
      });
      if (this.offsetInput) this.offsetInput.disabled = !enabled;
      if (this.emailInput) this.emailInput.required = enabled;
    }
  }

  customElements.define('recipient-form', RecipientForm);
})();
