const MAX_TOASTS = 4;

export function showToast(message, type = 'info', durationMs = 4000) {
  const root = document.getElementById('toast-root');
  if (!root) return;

  while (root.children.length >= MAX_TOASTS) {
    root.removeChild(root.firstChild);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', 'status');

  const text = document.createElement('span');
  text.textContent = message;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-ghost btn-sm';
  closeBtn.textContent = 'Tutup';
  closeBtn.addEventListener('click', () => toast.remove());

  toast.append(text, closeBtn);
  root.appendChild(toast);

  if (durationMs > 0) {
    window.setTimeout(() => {
      if (toast.isConnected) toast.remove();
    }, durationMs);
  }
}
