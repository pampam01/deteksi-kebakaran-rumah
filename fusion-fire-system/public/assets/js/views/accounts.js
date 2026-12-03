import { store } from '../core/store.js';
import { confirmAction, openModal } from '../components/modal.js';
import { createEmptyRow } from '../components/table.js';
import { showToast } from '../components/toast.js';
import {
  adminResetPassword,
  createAccount,
  deleteAccount,
  executeCleanup,
  listAccounts,
  previewCleanup,
  updateAccount
} from '../services/accounts.service.js';
import { formatWibDateTime } from '../utils/date.js';
import { escapeHtml } from '../utils/security.js';
import { validatePasswordStrength, validateUsernameInput } from '../utils/validation.js';

export async function renderAccountsView({ container, lifecycle }) {
  let accountsList = [];
  let searchFilter = '';
  let roleFilter = 'ALL';

  container.innerHTML = `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title">Manajemen Akun Pengguna</h2>
        <button type="button" id="btn-add-account" class="btn btn-primary btn-sm">Tambah Akun</button>
      </div>

      <div class="toolbar panel-well">
        <div class="field" style="flex:1; min-width:200px;">
          <label for="acc-search">Cari Username / Nama</label>
          <input id="acc-search" class="input" type="search" placeholder="Cari akun...">
        </div>
        <div class="field">
          <label for="acc-role-filter">Filter Role</label>
          <select id="acc-role-filter" class="select">
            <option value="ALL">Semua Role</option>
            <option value="ADMIN">ADMIN</option>
            <option value="USER">USER</option>
          </select>
        </div>
        <button type="button" id="btn-refresh-accounts" class="btn btn-ghost btn-sm">Muat Ulang</button>
      </div>

      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Username</th>
              <th>Nama</th>
              <th>Role</th>
              <th>Status</th>
              <th>Dibuat</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody id="accounts-tbody"></tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title">Retensi &amp; Cleanup Data Operasional</h2>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" id="btn-cleanup-dry" class="btn btn-ghost btn-sm">Simulasi Cleanup (Dry-Run)</button>
          <button type="button" id="btn-cleanup-run" class="btn btn-danger btn-sm">Jalankan Cleanup</button>
        </div>
      </div>
      <div id="cleanup-preview-box" class="panel-well" style="font-size:12.5px; color:var(--text-secondary);">
        Cleanup hanya menghapus partisi history operasional dan audit log kedaluwarsa. Dataset penelitian tidak tersentuh.
      </div>
    </section>
  `;

  const tbody = container.querySelector('#accounts-tbody');
  const cleanupBox = container.querySelector('#cleanup-preview-box');

  function renderTable() {
    tbody.replaceChildren();
    if (accountsList.length === 0) {
      tbody.appendChild(createEmptyRow(6, 'Tidak ada akun ditemukan.'));
      return;
    }

    const currentUid = store.getState().user?.uid;
    for (const acc of accountsList) {
      const tr = document.createElement('tr');
      const isSelf = acc.uid === currentUid;
      tr.innerHTML = `
        <td class="mono">${escapeHtml(acc.username)}</td>
        <td>${escapeHtml(acc.displayName)}</td>
        <td><span class="badge ${acc.role === 'ADMIN' ? 'badge-info' : 'badge-offline'}">${escapeHtml(acc.role)}</span></td>
        <td><span class="badge ${acc.active ? 'badge-normal' : 'badge-alarm'}">${acc.active ? 'AKTIF' : 'NONAKTIF'}</span></td>
        <td class="tabular">${escapeHtml(formatWibDateTime(acc.createdAt))}</td>
        <td>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn btn-ghost btn-sm" data-action="edit" data-uid="${escapeHtml(acc.uid)}">Edit</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="toggle" data-uid="${escapeHtml(acc.uid)}">${acc.active ? 'Nonaktifkan' : 'Aktifkan'}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="reset-pw" data-uid="${escapeHtml(acc.uid)}">Reset Password</button>
            ${
              !isSelf
                ? `<button type="button" class="btn btn-danger btn-sm" data-action="delete" data-uid="${escapeHtml(acc.uid)}">Hapus</button>`
                : ''
            }
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    }
  }

  async function refreshAccounts() {
    tbody.replaceChildren(createEmptyRow(6, 'Memuat daftar akun...'));
    try {
      accountsList = await listAccounts({ search: searchFilter, role: roleFilter });
      renderTable();
    } catch (err) {
      tbody.replaceChildren(createEmptyRow(6, `Gagal memuat akun: ${err.message}`));
      showToast(err.message, 'error');
    }
  }

  // Add Account Modal
  container.querySelector('#btn-add-account').addEventListener('click', () => {
    const form = document.createElement('form');
    form.style.display = 'grid';
    form.style.gap = '12px';
    form.innerHTML = `
      <div class="field">
        <label for="new-username">Username</label>
        <input id="new-username" class="input" type="text" placeholder="contoh: operator1" required>
      </div>
      <div class="field">
        <label for="new-name">Nama Lengkap</label>
        <input id="new-name" class="input" type="text" placeholder="Nama lengkap pengguna" required>
      </div>
      <div class="field">
        <label for="new-role">Role</label>
        <select id="new-role" class="select">
          <option value="USER">USER</option>
          <option value="ADMIN">ADMIN</option>
        </select>
      </div>
      <div class="field">
        <label for="new-pw">Password Sementara (min 8 karakter, huruf besar, kecil, angka)</label>
        <input id="new-pw" class="input" type="password" required>
      </div>
      <div class="field">
        <label for="new-pw-confirm">Konfirmasi Password</label>
        <input id="new-pw-confirm" class="input" type="password" required>
      </div>
      <div id="add-acc-err" class="form-error hidden"></div>
    `;

    openModal({
      title: 'Tambah Akun Baru',
      bodyNode: form,
      footerButtons: [
        { label: 'Batal', className: 'btn btn-ghost' },
        {
          label: 'Buat Akun',
          className: 'btn btn-primary',
          onClick: async ({ close }) => {
            const errEl = form.querySelector('#add-acc-err');
            errEl.classList.add('hidden');
            const username = form.querySelector('#new-username').value;
            const displayName = form.querySelector('#new-name').value;
            const role = form.querySelector('#new-role').value;
            const password = form.querySelector('#new-pw').value;
            const confirmPassword = form.querySelector('#new-pw-confirm').value;

            const uCheck = validateUsernameInput(username);
            if (!uCheck.valid) {
              errEl.textContent = uCheck.message;
              errEl.classList.remove('hidden');
              return;
            }
            const pCheck = validatePasswordStrength(password);
            if (!pCheck.valid) {
              errEl.textContent = pCheck.message;
              errEl.classList.remove('hidden');
              return;
            }
            if (password !== confirmPassword) {
              errEl.textContent = 'Konfirmasi password tidak cocok.';
              errEl.classList.remove('hidden');
              return;
            }

            try {
              await createAccount({
                username: uCheck.value,
                displayName,
                role,
                password,
                confirmPassword
              });
              close();
              showToast(`Akun "${uCheck.value}" berhasil dibuat.`, 'success');
              await refreshAccounts();
            } catch (err) {
              errEl.textContent = err.message;
              errEl.classList.remove('hidden');
            }
          }
        }
      ]
    });
  });

  // Table Row Actions
  tbody.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const uid = btn.dataset.uid;
    const acc = accountsList.find((a) => a.uid === uid);
    if (!acc) return;

    if (action === 'edit') {
      const form = document.createElement('form');
      form.style.display = 'grid';
      form.style.gap = '12px';
      form.innerHTML = `
        <div class="field">
          <label>Username</label>
          <input class="input mono" value="${escapeHtml(acc.username)}" disabled>
        </div>
        <div class="field">
          <label for="edit-name">Nama Lengkap</label>
          <input id="edit-name" class="input" value="${escapeHtml(acc.displayName)}" required>
        </div>
        <div class="field">
          <label for="edit-role">Role</label>
          <select id="edit-role" class="select">
            <option value="USER" ${acc.role === 'USER' ? 'selected' : ''}>USER</option>
            <option value="ADMIN" ${acc.role === 'ADMIN' ? 'selected' : ''}>ADMIN</option>
          </select>
        </div>
      `;

      openModal({
        title: `Edit Akun — ${acc.username}`,
        bodyNode: form,
        footerButtons: [
          { label: 'Batal', className: 'btn btn-ghost' },
          {
            label: 'Simpan Perubahan',
            className: 'btn btn-primary',
            onClick: async ({ close }) => {
              try {
                await updateAccount({
                  uid: acc.uid,
                  displayName: form.querySelector('#edit-name').value,
                  role: form.querySelector('#edit-role').value
                });
                close();
                showToast(`Akun "${acc.username}" diperbarui.`, 'success');
                await refreshAccounts();
              } catch (err) {
                showToast(err.message, 'error');
              }
            }
          }
        ]
      });
      return;
    }

    if (action === 'toggle') {
      const nextActive = !acc.active;
      const ok = await confirmAction({
        title: nextActive ? 'Aktifkan Akun' : 'Nonaktifkan Akun',
        message: `${nextActive ? 'Aktifkan' : 'Nonaktifkan'} akun "${acc.username}" (${acc.role})?`,
        confirmLabel: nextActive ? 'Aktifkan' : 'Nonaktifkan',
        danger: !nextActive
      });
      if (!ok) return;
      try {
        await updateAccount({ uid: acc.uid, active: nextActive });
        showToast(`Status "${acc.username}" diubah ke ${nextActive ? 'AKTIF' : 'NONAKTIF'}.`, 'success');
        await refreshAccounts();
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    if (action === 'reset-pw') {
      const form = document.createElement('form');
      form.style.display = 'grid';
      form.style.gap = '12px';
      form.innerHTML = `
        <div class="field">
          <label for="reset-pw-input">Password Baru untuk ${escapeHtml(acc.username)}</label>
          <input id="reset-pw-input" class="input" type="password" placeholder="Min 8 karakter, huruf besar, kecil, angka" required>
        </div>
        <div id="reset-pw-err" class="form-error hidden"></div>
      `;
      openModal({
        title: 'Reset Password Pengguna',
        bodyNode: form,
        footerButtons: [
          { label: 'Batal', className: 'btn btn-ghost' },
          {
            label: 'Reset Password',
            className: 'btn btn-danger',
            onClick: async ({ close }) => {
              const errEl = form.querySelector('#reset-pw-err');
              errEl.classList.add('hidden');
              const newPw = form.querySelector('#reset-pw-input').value;
              const check = validatePasswordStrength(newPw);
              if (!check.valid) {
                errEl.textContent = check.message;
                errEl.classList.remove('hidden');
                return;
              }
              try {
                await adminResetPassword(acc.uid, newPw);
                close();
                showToast(`Password "${acc.username}" berhasil direset.`, 'success');
              } catch (err) {
                errEl.textContent = err.message;
                errEl.classList.remove('hidden');
              }
            }
          }
        ]
      });
      return;
    }

    if (action === 'delete') {
      const ok = await confirmAction({
        title: 'Hapus Akun Permanen',
        message: `Hapus akun "${acc.username}" (${acc.role}) secara permanen? Tindakan ini dicatat di audit log.`,
        confirmLabel: 'Hapus Akun',
        danger: true
      });
      if (!ok) return;
      try {
        await deleteAccount(acc.uid);
        showToast(`Akun "${acc.username}" dihapus.`, 'success');
        await refreshAccounts();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  // Search & Role Filters
  let searchDebounce = null;
  container.querySelector('#acc-search').addEventListener('input', (e) => {
    searchFilter = e.target.value;
    window.clearTimeout(searchDebounce);
    searchDebounce = window.setTimeout(refreshAccounts, 250);
  });
  lifecycle.addCleanup(() => window.clearTimeout(searchDebounce));

  container.querySelector('#acc-role-filter').addEventListener('change', (e) => {
    roleFilter = e.target.value;
    refreshAccounts();
  });

  container.querySelector('#btn-refresh-accounts').addEventListener('click', refreshAccounts);

  // Cleanup Controls
  container.querySelector('#btn-cleanup-dry').addEventListener('click', async () => {
    try {
      const res = await previewCleanup();
      cleanupBox.textContent =
        `Dry-Run: History kedaluwarsa (< ${res.cutoffs.operationalHistoryBefore}) = ${res.deletedCounts.historyPartitions} partisi, ` +
        `Event = ${res.deletedCounts.eventPartitions} partisi, Audit (< ${res.cutoffs.auditLogsBefore}) = ${res.deletedCounts.auditPartitions} partisi. Eksperimen dilindungi.`;
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  container.querySelector('#btn-cleanup-run').addEventListener('click', async () => {
    const ok = await confirmAction({
      title: 'Jalankan Cleanup Data Operasional',
      message: 'Hapus partisi history operasional dan audit log yang melewati masa retensi? Dataset eksperimen tidak akan dihapus.',
      confirmLabel: 'Jalankan Cleanup',
      danger: true
    });
    if (!ok) return;
    try {
      const res = await executeCleanup();
      cleanupBox.textContent =
        `Cleanup Selesai: Terhapus history=${res.deletedCounts.historyPartitions}, events=${res.deletedCounts.eventPartitions}, audit=${res.deletedCounts.auditPartitions}. Dataset eksperimen tetap aman.`;
      showToast('Cleanup data operasional selesai.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  await refreshAccounts();
}
