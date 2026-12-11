let container: HTMLDivElement | null = null;

function ensureContainer() {
  if (!container) {
    container = document.createElement('div');
    container.style.cssText =
      'position:fixed;top:16px;right:16px;z-index:9999;display:flex;flex-direction:column;gap:8px;pointer-events:none;';
    document.body.appendChild(container);
  }
  return container;
}

export function toast(message: string, type: 'success' | 'error' = 'success') {
  const c = ensureContainer();
  const el = document.createElement('div');
  el.style.cssText = `padding:10px 16px;border-radius:8px;color:#fff;font-size:13px;max-width:360px;background:${
    type === 'error' ? '#c0392b' : '#2e7d32'
  };box-shadow:0 4px 12px rgba(0,0,0,.18);`;
  el.textContent = message;
  c.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
