import { AppRouter } from './core/router.js';
import { store } from './core/store.js';
import { openModal } from './components/modal.js';
import { showToast } from './components/toast.js';
import { changeOwnPassword, logoutCurrentUser, subscribeAuthSession } from './services/auth.service.js';
import { realtimeService } from './services/realtime.service.js';
import { formatWibDateTime } from './utils/date.js';
import { escapeHtml } from './utils/security.js';
import { validatePasswordStrength } from './utils/validation.js';
import { renderAccountsView } from './views/accounts.js';
import { renderDashboardView } from './views/dashboard.js';
import { renderHistoryView } from './views/history.js';

const authLoadingEl = document.getElementById('auth-loading');
const appShellEl = document.getElementById('app-shell');
const pageTitleEl = document.getElementById('page-title');
const viewContainerEl = document.getElementById('view-container');
const navButtons = Array.from(document.querySelectorAll('.sidebar-nav .nav-item'));
const navAccountsBtn = document.getElementById('nav-accounts');
const deviceSelector = document.getElementById('device-selector');
const simBanner = document.getElementById('simulator-banner');
const headerSimBadge = document.getElementById('header-sim-badge');

const fbConnLed = document.getElementById('fb-conn-led');
const fbConnText = document.getElementById('fb-conn-text');
const espConnLed = document.getElementById('esp-conn-led');
const espConnText = document.getElementById('esp-conn-text');
const wibClockEl = document.getElementById('wib-clock');
const profileBtn = document.getElementById('profile-btn');
const profileNameEl = document.getElementById('profile-name');
const profileRoleEl = document.getElementById('profile-role');
const logoutBtn = document.getElementById('logout-btn');

let router = null;
let clockInterval = null;
let authUnsub = null;

function updateHeaderConnectionIndicators() {
  const { firebaseConnected, deviceConnection, selectedDeviceId } = store.getState();

  if (firebaseConnected) {
    fbConnLed.className = 'led led-normal';
    fbConnText.textContent = 'Firebase: Terhubung';
  } else {
    fbConnLed.className = 'led led-alarm';
    fbConnText.textContent = 'Firebase: Terputus';
  }

  if (deviceConnection === 'ONLINE') {
    espConnLed.className = 'led led-normal';
    espConnText.textContent = `ESP32: ONLINE`;
  } else if (deviceConnection === 'STALE') {
    espConnLed.className = 'led led-checking';
    espConnText.textContent = `ESP32: STALE`;
  } else {
    espConnLed.className = 'led led-offline';
    espConnText.textContent = `ESP32: OFFLINE`;
  }

  const isSim = selectedDeviceId.includes('sim');
  simBanner.classList.toggle('hidden', !isSim);
  headerSimBadge.classList.toggle('hidden', !isSim);
}

function startWibClock() {
  const tick = () => {
    wibClockEl.textContent = formatWibDateTime(Date.now());
  };
  tick();
  if (clockInterval) window.clearInterval(clockInterval);
  clockInterval = window.setInterval(tick, 1000);
}

function openProfileModal() {
  const user = store.getState().user;
  if (!user) return;

  const box = document.createElement('div');
  box.style.display = 'grid';
  box.style.gap = '14px';
  box.innerHTML = `
    <div class="panel-well" style="font-size:12.5px; display:grid; gap:4px;">
      <div><strong>Username:</strong> <span class="mono">${escapeHtml(user.username)}</span></div>
      <div><strong>Nama:</strong> ${escapeHtml(user.displayName)}</div>
      <div><strong>Role:</strong> ${escapeHtml(user.role)}</div>
    </div>
    <form id="own-pw-form" style="display:grid; gap:10px;">
      <div class="field">
        <label for="own-cur-pw">Password Saat Ini</label>
        <input id="own-cur-pw" class="input" type="password" required>
      </div>
      <div class="field">
        <label for="own-new-pw">Password Baru (min 8 karakter, huruf besar, kecil, angka)</label>
        <input id="own-new-pw" class="input" type="password" required>
      </div>
      <div class="field">
        <label for="own-conf-pw">Konfirmasi Password Baru</label>
        <input id="own-conf-pw" class="input" type="password" required>
      </div>
      <div id="own-pw-err" class="form-error hidden"></div>
    </form>
  `;

  openModal({
    title: 'Profil & Keamanan Akun',
    bodyNode: box,
    footerButtons: [
      { label: 'Tutup', className: 'btn btn-ghost' },
      {
        label: 'Ubah Password',
        className: 'btn btn-primary',
        onClick: async ({ close }) => {
          const errEl = box.querySelector('#own-pw-err');
          errEl.classList.add('hidden');
          const curPw = box.querySelector('#own-cur-pw').value;
          const newPw = box.querySelector('#own-new-pw').value;
          const confPw = box.querySelector('#own-conf-pw').value;

          if (!curPw) {
            errEl.textContent = 'Password saat ini wajib diisi.';
            errEl.classList.remove('hidden');
            return;
          }
          const check = validatePasswordStrength(newPw);
          if (!check.valid) {
            errEl.textContent = check.message;
            errEl.classList.remove('hidden');
            return;
          }
          if (newPw !== confPw) {
            errEl.textContent = 'Konfirmasi password baru tidak cocok.';
            errEl.classList.remove('hidden');
            return;
          }

          try {
            await changeOwnPassword({ currentPassword: curPw, newPassword: newPw });
            close();
            showToast('Password berhasil diperbarui. Silakan masuk ulang bila diminta.', 'success');
          } catch (err) {
            errEl.textContent = err.message;
            errEl.classList.remove('hidden');
          }
        }
      }
    ]
  });
}

async function initApp() {
  startWibClock();

  store.subscribe('firebaseConnected', updateHeaderConnectionIndicators);
  store.subscribe('deviceConnection', updateHeaderConnectionIndicators);
  store.subscribe('selectedDeviceId', updateHeaderConnectionIndicators);

  router = new AppRouter({
    container: viewContainerEl,
    titleEl: pageTitleEl,
    navButtons,
    getUserRole: () => store.getState().user?.role || 'USER',
    views: {
      dashboard: renderDashboardView,
      history: renderHistoryView,
      accounts: renderAccountsView
    }
  });

  for (const btn of navButtons) {
    btn.addEventListener('click', () => {
      router.navigate(btn.dataset.route);
    });
  }

  deviceSelector.addEventListener('change', (e) => {
    realtimeService.switchDevice(e.target.value);
  });

  profileBtn.addEventListener('click', openProfileModal);

  logoutBtn.addEventListener('click', async () => {
    if (router) router.destroy();
    realtimeService.stop();
    await logoutCurrentUser();
    window.location.replace('/index.html');
  });

  authUnsub = await subscribeAuthSession(async (user) => {
    if (!user) {
      if (router) router.destroy();
      realtimeService.stop();
      window.location.replace('/index.html');
      return;
    }

    store.setState({ user });
    profileNameEl.textContent = user.displayName || user.username;
    profileRoleEl.textContent = user.role;
    profileRoleEl.className = `badge ${user.role === 'ADMIN' ? 'badge-info' : 'badge-offline'}`;
    navAccountsBtn.classList.toggle('hidden', user.role !== 'ADMIN');

    authLoadingEl.classList.add('hidden');
    appShellEl.classList.remove('hidden');

    await realtimeService.start(deviceSelector.value);
    updateHeaderConnectionIndicators();

    if (!router.currentRoute) {
      await router.navigate('dashboard');
    }
  });

  window.addEventListener('beforeunload', () => {
    if (clockInterval) window.clearInterval(clockInterval);
    if (router) router.destroy();
    if (typeof authUnsub === 'function') authUnsub();
    realtimeService.stop();
  });
}

initApp();
