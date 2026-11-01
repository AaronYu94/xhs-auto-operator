/** Restore navigation before the first paint, and persist the effective (possibly clamped) scroll. */
export const NAVIGATION_INIT = `
(() => {
  try {
    document.querySelectorAll('[data-nav-section]').forEach(function(group) {
      const saved = localStorage.getItem('st_nav_' + group.dataset.navSection) !== '0';
      if (document.body.classList.contains('is-rail')) {
        group.dataset.railOpen = String(saved);
        group.open = true;
      } else {
        group.open = saved;
      }
    });
    const nav = document.querySelector('.nav');
    if (!nav) return;
    nav.scrollTop = Number(sessionStorage.getItem('st_nav_scroll')) || 0;
    const save = () => {
      try { sessionStorage.setItem('st_nav_scroll', String(nav.scrollTop)); } catch {}
    };
    nav.addEventListener('scroll', save);
    nav.addEventListener('click', save, true);
    window.addEventListener('pagehide', save);
  } catch {}
})();
`;
