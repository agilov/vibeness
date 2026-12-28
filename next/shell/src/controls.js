// Run by the shell with the place of the window's own buttons, or null. The names are those of the desktop.
((area) => {
  const root = document.documentElement;
  if (!root) return;
  if (area) {
    root.style.setProperty('--window-controls-inset-left', `${area.left + area.width}px`);
    root.dataset.windowControls = 'left';
  } else {
    root.style.removeProperty('--window-controls-inset-left');
    delete root.dataset.windowControls;
  }
})
