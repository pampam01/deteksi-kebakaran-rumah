import { ViewLifecycle } from './lifecycle.js';

const ROUTE_TITLES = {
  dashboard: 'Dashboard',
  history: 'History',
  accounts: 'Manajemen Akun'
};

export class AppRouter {
  constructor({ container, titleEl, navButtons, getUserRole, views }) {
    this.container = container;
    this.titleEl = titleEl;
    this.navButtons = navButtons;
    this.getUserRole = getUserRole;
    this.views = views;
    this.currentRoute = null;
    this.currentLifecycle = null;
  }

  async navigate(route) {
    const targetRoute = ROUTE_TITLES[route] ? route : 'dashboard';
    const role = this.getUserRole();

    if (targetRoute === 'accounts' && role !== 'ADMIN') {
      return this.navigate('dashboard');
    }

    if (this.currentLifecycle) {
      this.currentLifecycle.dispose();
      this.currentLifecycle = null;
    }

    this.currentRoute = targetRoute;
    this.titleEl.textContent = ROUTE_TITLES[targetRoute];

    for (const btn of this.navButtons) {
      const isMatch = btn.dataset.route === targetRoute;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-current', isMatch ? 'page' : 'false');
    }

    const viewFactory = this.views[targetRoute];
    const lifecycle = new ViewLifecycle();
    this.currentLifecycle = lifecycle;
    this.container.replaceChildren();

    await viewFactory({ container: this.container, lifecycle });
  }

  destroy() {
    if (this.currentLifecycle) {
      this.currentLifecycle.dispose();
      this.currentLifecycle = null;
    }
  }
}
