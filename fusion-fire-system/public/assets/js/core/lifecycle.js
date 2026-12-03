export class ViewLifecycle {
  constructor() {
    this.cleanups = [];
    this.intervals = new Set();
    this.charts = new Set();
    this.controllers = new Set();
  }

  addCleanup(fn) {
    if (typeof fn === 'function') {
      this.cleanups.push(fn);
    }
    return fn;
  }

  setInterval(fn, ms) {
    const id = window.setInterval(fn, ms);
    this.intervals.add(id);
    return id;
  }

  registerChart(chart) {
    if (chart && typeof chart.destroy === 'function') {
      this.charts.add(chart);
    }
    return chart;
  }

  createAbortController() {
    const controller = new AbortController();
    this.controllers.add(controller);
    return controller;
  }

  dispose() {
    for (const controller of this.controllers) {
      controller.abort();
    }
    this.controllers.clear();

    for (const id of this.intervals) {
      window.clearInterval(id);
    }
    this.intervals.clear();

    for (const chart of this.charts) {
      try {
        chart.destroy();
      } catch {
        // Ignore already-destroyed charts
      }
    }
    this.charts.clear();

    while (this.cleanups.length > 0) {
      const fn = this.cleanups.pop();
      try {
        fn();
      } catch {
        // Ensure all cleanups run
      }
    }
  }
}
