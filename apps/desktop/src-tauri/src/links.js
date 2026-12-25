// Runs in every frame of the window. A link to somewhere else asks for a new window, and the shell opens the
// system's browser instead of one; see links.rs. Without this the page would replace the app.
addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0) return;
  const link = event.composedPath().find((el) => el instanceof HTMLAnchorElement && el.hasAttribute('href'));
  if (!link || link.hasAttribute('download')) return;
  let url;
  try {
    url = new URL(link.href);
  } catch {
    return;
  }
  const web = /^https?:$/.test(url.protocol);
  const own = url.origin === location.origin;
  if ((web && !own) || /^(mailto|tel):$/.test(url.protocol)) {
    event.preventDefault();
    window.open(url.href, '_blank');
  } else if (web && own && window === top && url.pathname !== location.pathname) {
    // An agent links files, such as [cart.ts](src/cart.ts). There is no such page, and the app would be gone.
    event.preventDefault();
  }
});
