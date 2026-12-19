// Fills in the app name, logo, tagline and favicon from branding.json on every page.
//   <span data-brand-name></span>         the app name
//   <span data-brand-tagline></span>      the tagline (hidden when empty)
//   <img data-brand-logo hidden alt="">   the logo (stays hidden when there is no logo or the file is missing)
// Other scripts can wait for it with: await window.brandReady  (gives the branding object, or null on failure)
window.brandReady = fetch('/api/branding', { cache: 'no-cache' })
  .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`branding ${res.status}`))))
  .then((b) => {
    window.BRAND = b;
    document.querySelectorAll('[data-brand-name]').forEach((el) => { el.textContent = b.appName; });
    document.querySelectorAll('[data-brand-tagline]').forEach((el) => {
      el.textContent = b.tagline;
      el.hidden = !b.tagline;
    });
    document.querySelectorAll('img[data-brand-logo]').forEach((img) => {
      if (!b.logo) return;
      img.addEventListener('load', () => { img.hidden = false; }, { once: true });
      img.src = b.logo;
    });
    if (b.favicon) {
      const link = document.querySelector('link[rel~="icon"]') || document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'icon' }));
      link.href = b.favicon;
    }
    const pageTitle = document.title;
    if (pageTitle && !pageTitle.includes(b.appName)) document.title = `${pageTitle} · ${b.appName}`;
    return b;
  })
  .catch(() => null);
