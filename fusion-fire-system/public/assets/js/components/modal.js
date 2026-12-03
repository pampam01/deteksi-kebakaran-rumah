export function openModal({ title, bodyNode, footerButtons = [] }) {
  const root = document.getElementById('modal-root');
  if (!root) return { close: () => {} };

  root.replaceChildren();

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');

  const card = document.createElement('div');
  card.className = 'modal-card';

  const header = document.createElement('div');
  header.className = 'modal-header';

  const h2 = document.createElement('h2');
  h2.className = 'modal-title';
  h2.textContent = title;

  const closeIconBtn = document.createElement('button');
  closeIconBtn.type = 'button';
  closeIconBtn.className = 'btn btn-ghost btn-sm';
  closeIconBtn.textContent = 'Tutup';

  header.append(h2, closeIconBtn);

  const body = document.createElement('div');
  if (typeof bodyNode === 'string') {
    body.textContent = bodyNode;
  } else if (bodyNode instanceof Node) {
    body.appendChild(bodyNode);
  }

  const footer = document.createElement('div');
  footer.className = 'modal-footer';

  const close = () => {
    document.removeEventListener('keydown', onKeyDown);
    if (backdrop.isConnected) backdrop.remove();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') close();
  };

  closeIconBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  document.addEventListener('keydown', onKeyDown);

  for (const btnSpec of footerButtons) {
    const btn = document.createElement('button');
    btn.type = btnSpec.type || 'button';
    btn.className = btnSpec.className || 'btn';
    btn.textContent = btnSpec.label;
    btn.addEventListener('click', async () => {
      if (typeof btnSpec.onClick === 'function') {
        await btnSpec.onClick({ close, button: btn });
      } else {
        close();
      }
    });
    footer.appendChild(btn);
  }

  card.append(header, body);
  if (footerButtons.length > 0) {
    card.appendChild(footer);
  }
  backdrop.appendChild(card);
  root.appendChild(backdrop);

  return { close, backdrop, card };
}

export function confirmAction({ title, message, confirmLabel = 'Konfirmasi', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val, close) => {
      if (settled) return;
      settled = true;
      close();
      resolve(val);
    };

    const body = document.createElement('p');
    body.style.margin = '0';
    body.style.color = 'var(--text-secondary)';
    body.textContent = message;

    const modal = openModal({
      title,
      bodyNode: body,
      footerButtons: [
        {
          label: 'Batal',
          className: 'btn btn-ghost',
          onClick: ({ close }) => finish(false, close)
        },
        {
          label: confirmLabel,
          className: danger ? 'btn btn-danger' : 'btn btn-primary',
          onClick: ({ close }) => finish(true, close)
        }
      ]
    });

    modal.backdrop.addEventListener('click', (e) => {
      if (e.target === modal.backdrop && !settled) {
        settled = true;
        resolve(false);
      }
    });
  });
}
