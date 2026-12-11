(() => {
  if (customElements.get('facet-filters-form')) return;

  class FacetFiltersForm extends HTMLElement {
    connectedCallback() {
      const sectionId = this.dataset.sectionId;
      const sortForm = this.querySelector('[data-vq-sort-form]');
      const facetForm = this.querySelector('[data-vq-facet-form]');

      const fetchAndReplace = async (searchParams) => {
        const container = document.getElementById('ProductGridContainer');
        if (!container) return;
        container.classList.add('is-loading');
        try {
          const url = `${window.location.pathname}?section_id=${sectionId}&${searchParams}`;
          const res = await fetch(url);
          if (!res.ok) return;
          const html = await res.text();
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const next = doc.getElementById('ProductGridContainer');
          if (next) {
            container.innerHTML = next.innerHTML;
            window.history.pushState({ searchParams }, '', `${window.location.pathname}?${searchParams}`);
          }
        } catch (_) {
          window.location.search = searchParams;
        } finally {
          container.classList.remove('is-loading');
        }
      };

      if (sortForm) {
        sortForm.addEventListener('change', () => {
          const fd = new FormData(facetForm || sortForm);
          const sortSelect = sortForm.querySelector('select[name="sort_by"]');
          if (sortSelect) fd.set('sort_by', sortSelect.value);
          fetchAndReplace(new URLSearchParams(fd).toString());
        });
      }

      if (facetForm) {
        facetForm.addEventListener('submit', (e) => {
          e.preventDefault();
          const fd = new FormData(facetForm);
          fetchAndReplace(new URLSearchParams(fd).toString());
        });
      }

      this.querySelectorAll('[data-vq-facet-link]').forEach((link) => {
        link.addEventListener('click', (e) => {
          e.preventDefault();
          const u = new URL(link.href, window.location.origin);
          fetchAndReplace(u.searchParams.toString());
        });
      });
    }
  }

  customElements.define('facet-filters-form', FacetFiltersForm);

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-vq-grid-cols]');
    if (!btn) return;
    const cols = btn.dataset.vqGridCols;
    const grid = document.getElementById('product-grid');
    if (!grid) return;
    grid.classList.remove('vq-product-grid--2', 'vq-product-grid--3', 'vq-product-grid--4');
    grid.classList.add(`vq-product-grid--${cols}`);
    btn.parentElement?.querySelectorAll('[data-vq-grid-cols]').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
  });
})();
