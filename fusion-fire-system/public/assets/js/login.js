import { getFirebaseClients } from './config/firebase.js';
import { loginWithUsername, subscribeAuthSession } from './services/auth.service.js';

const form = document.getElementById('login-form');
const usernameInput = document.getElementById('username');
const passwordInput = document.getElementById('password');
const toggleBtn = document.getElementById('toggle-password');
const errorBox = document.getElementById('login-error');
const submitBtn = document.getElementById('login-submit');
const envBadge = document.getElementById('auth-env-badge');

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.classList.remove('hidden');
}

function clearError() {
  errorBox.textContent = '';
  errorBox.classList.add('hidden');
}

function mapFirebaseLoginError(err) {
  const code = err?.code || '';
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-email'
  ) {
    return 'Username atau password tidak valid.';
  }
  if (code === 'auth/user-disabled') {
    return 'Akun ini telah dinonaktifkan oleh administrator.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Terlalu banyak percobaan login. Tunggu beberapa saat.';
  }
  return err?.message || 'Gagal melakukan autentikasi.';
}

toggleBtn.addEventListener('click', () => {
  const isPassword = passwordInput.type === 'password';
  passwordInput.type = isPassword ? 'text' : 'password';
  toggleBtn.setAttribute('aria-pressed', String(isPassword));
});

getFirebaseClients().then(({ isEmulator }) => {
  if (isEmulator) {
    envBadge.textContent = 'EMULATOR MODE • WIB';
  }
});

subscribeAuthSession((user) => {
  if (user) {
    window.location.replace('/dashboard.html');
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearError();

  const username = usernameInput.value;
  const password = passwordInput.value;
  submitBtn.disabled = true;
  submitBtn.textContent = 'Memeriksa...';

  try {
    await loginWithUsername(username, password);
    window.location.replace('/dashboard.html');
  } catch (err) {
    showError(mapFirebaseLoginError(err));
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Masuk';
  }
});
