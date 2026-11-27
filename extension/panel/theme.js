// Подключается синхронно в <head>, чтобы тема применилась до отрисовки (без вспышки).
// 'auto' — по системной теме, 'light' / 'dark' — выбрано вручную.
(() => {
  let theme = 'auto';
  try {
    theme = localStorage.getItem('theme') || 'auto';
  } catch {}
  if (theme !== 'auto') document.documentElement.dataset.theme = theme;
  // палитра: 'sunset' (по умолчанию) или 'cy'
  let palette = 'sunset';
  try {
    palette = localStorage.getItem('palette') || 'sunset';
  } catch {}
  if (palette !== 'sunset') document.documentElement.dataset.palette = palette;
})();
