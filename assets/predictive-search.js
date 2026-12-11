(() => {
  if (customElements.get('predictive-search')) return;

  class PredictiveSearch extends HTMLElement {
    connectedCallback() {
      this.input = this.querySelector('input[type="search"]');
      this.results = this.querySelector('[data-predictive-search]');
      this.resetBtn = this.querySelector('button[type="reset"]');
      this.status = this.querySelector('[data-predictive-search-status]');
      this.abortController = null;
      this.cache = new Map();
      this.timer = null;

      if (!this.input || !this.results) return;

      this.input.addEventListener('input', () => {
        const term = this.input.value.trim();
        if (this.resetBtn) this.resetBtn.hidden = !term.length;
        clearTimeout(this.timer);
        if (!term.length) {
          this.closeResults();
          return;
        }
        this.timer = setTimeout(() => this.fetchResults(term), 240);
      });

      this.resetBtn?.addEventListener('click', () => {
        this.closeResults();
        this.input.focus();
      });
    }

    async fetchResults(term) {
      if (this.cache.has(term)) {
        this.render(this.cache.get(term));
        return;
      }

      if (this.abortController) this.abortController.abort();
      this.abortController = new AbortController();

      const base = window.Veltriq?.routes?.predictive_search_url || '/search/suggest';
      const url = `${base}?q=${encodeURIComponent(term)}&resources[type]=product,collection,query&resources[options][unavailable_products]=last&resources[options][fields]=title,product_type,variants.title,tag&section_id=predictive-search`;

      try {
        this.classList.add('is-loading');
        if (this.status) this.status.textContent = this.dataset.loadingText || 'Loading...';
        const res = await fetch(url, { signal: this.abortController.signal });
        if (!res.ok) return;
        const html = await res.text();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const markup = doc.querySelector('#shopify-section-predictive-search')?.innerHTML || doc.body.innerHTML;
        this.cache.set(term, markup);
        this.render(markup);
      } catch (err) {
        if (err.name !== 'AbortError') this.closeResults();
      } finally {
        this.classList.remove('is-loading');
      }
    }

    render(markup) {
      this.results.innerHTML = markup;
      this.results.hidden = false;
      this.input.setAttribute('aria-expanded', 'true');
    }

    closeResults() {
      this.results.hidden = true;
      this.results.innerHTML = '';
      this.input.setAttribute('aria-expanded', 'false');
      if (this.resetBtn) this.resetBtn.hidden = true;
    }
  }

  customElements.define('predictive-search', PredictiveSearch);
})();
