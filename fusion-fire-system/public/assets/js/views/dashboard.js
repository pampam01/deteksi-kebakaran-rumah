import { get, ref } from '../../vendor/firebase-sdk.js';
import { getFirebaseClients } from '../config/firebase.js';
import { store } from '../core/store.js';
import { SemiCircularGauge } from '../components/gauge.js';
import {
  createBarChart,
  createDoughnutChart,
  createTimeSeriesChart,
  updateTimeSeriesChart
} from '../components/chart.js';
import { confirmAction, openModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import {
  computeResearchMetrics,
  EVALUATION_METHODS,
  verifyDatasetCompleteness
} from '../services/analytics.service.js';
import { exportDatasetToJson, exportRecordsToCsv } from '../services/export.service.js';
import {
  archiveExperiment,
  endExperiment,
  estimateExperimentsStorage,
  EXPERIMENT_SCENARIOS,
  fetchRecentChartHistory,
  markReferenceStart,
  startExperiment
} from '../services/sensor.service.js';
import { formatWibDateTime, formatWibTime } from '../utils/date.js';
import {
  formatBytes,
  formatDurationMs,
  formatPercent,
  statusBadgeClass
} from '../utils/formatter.js';
import { escapeHtml } from '../utils/security.js';

const METHOD_DISPLAY = [
  { key: 'mq2', label: 'MQ-2' },
  { key: 'temperature', label: 'Suhu' },
  { key: 'flame', label: 'Flame' },
  { key: 'or', label: 'OR' },
  { key: 'fusion', label: 'Fusion' }
];

const STATUS_TO_NUM = { NORMAL: 0, CHECKING: 1, ALARM: 2 };

export async function renderDashboardView({ container, lifecycle }) {
  let selectedRangeMin = 5;
  let historySeedPoints = [];
  let telemetryRafId = null;
  let chartThrottleTimer = null;

  container.innerHTML = `
    <section class="grid-hero-telemetry">
      <article class="panel fusion-core-panel">
        <div class="panel-header">
          <h2 class="panel-title">Status Fusi Utama</h2>
          <span id="dash-device-badge" class="badge badge-offline">OFFLINE</span>
        </div>

        <div class="fusion-core-stage">
          <div id="fusion-dial" class="fusion-dial" data-state="OFFLINE">
            <div class="fusion-dial-inner">
              <div id="fusion-dial-state" class="fusion-dial-state">OFFLINE</div>
              <div id="fusion-dial-sub" class="fusion-dial-sub">Menunggu sinyal</div>
            </div>
          </div>

          <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
            <span id="buzzer-badge" class="badge badge-offline">BUZZER: --</span>
            <span id="fault-badge" class="badge badge-normal hidden">SENSOR FAULT</span>
            <span id="ntp-badge" class="badge badge-offline">NTP: --</span>
          </div>
        </div>

        <div class="fusion-meta-grid">
          <div class="meta-kv">
            <div class="k">Pembaruan</div>
            <div id="meta-last-update" class="v tabular">--:--:-- WIB</div>
          </div>
          <div class="meta-kv">
            <div class="k">Konfigurasi</div>
            <div id="meta-config-ver" class="v mono">--</div>
          </div>
          <div class="meta-kv">
            <div class="k">Sequence</div>
            <div id="meta-sequence" class="v tabular">--</div>
          </div>
          <div class="meta-kv">
            <div class="k">Free Heap</div>
            <div id="meta-heap" class="v tabular">--</div>
          </div>
        </div>

        <div class="method-strip" aria-label="Keputusan 5 metode">
          ${METHOD_DISPLAY.map(
            (m) => `
            <div class="method-pill">
              <div class="name">${m.label}</div>
              <div id="method-pill-${m.key}" class="state">--</div>
            </div>
          `
          ).join('')}
        </div>
      </article>

      <div id="gauges-grid" class="grid-gauges"></div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title">Telemetri Realtime</h2>
        <div id="chart-range-group" class="segmented" role="group" aria-label="Rentang grafik realtime">
          <button type="button" data-range="1">1 Menit</button>
          <button type="button" data-range="5" class="active">5 Menit</button>
          <button type="button" data-range="15">15 Menit</button>
          <button type="button" data-range="60">1 Jam</button>
        </div>
      </div>

      <div class="grid-charts">
        <div class="panel-well">
          <div class="panel-header" style="margin-bottom:8px;">
            <span class="gauge-label">Suhu (°C)</span>
          </div>
          <div class="chart-box"><canvas id="chart-temp"></canvas></div>
        </div>

        <div class="panel-well">
          <div class="panel-header" style="margin-bottom:8px;">
            <span class="gauge-label">MQ-2 Gas / Asap (ADC)</span>
          </div>
          <div class="chart-box"><canvas id="chart-mq2"></canvas></div>
        </div>

        <div class="panel-well">
          <div class="panel-header" style="margin-bottom:8px;">
            <span class="gauge-label">Kelembapan (% RH)</span>
          </div>
          <div class="chart-box"><canvas id="chart-hum"></canvas></div>
        </div>

        <div class="panel-well">
          <div class="panel-header" style="margin-bottom:8px;">
            <span class="gauge-label">Sensor Api IR (Active-Low: 4095 Aman → ≤2200 Api)</span>
          </div>
          <div class="chart-box"><canvas id="chart-flame"></canvas></div>
        </div>

        <div class="panel-well span-full">
          <div class="panel-header" style="margin-bottom:8px;">
            <span class="gauge-label">Timeline Status Fusi</span>
          </div>
          <div class="chart-box chart-box-sm"><canvas id="chart-status"></canvas></div>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title">Manajemen Sesi Penelitian &amp; Dataset</h2>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          <span id="storage-badge" class="badge badge-info tabular">Storage: 0 B</span>
          <button type="button" id="btn-start-exp" class="btn btn-primary btn-sm hidden">Mulai Pengujian</button>
        </div>
      </div>

      <div id="active-exp-banner" class="panel-well hidden"></div>

      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>ID Sesi</th>
              <th>Skenario</th>
              <th>Ground Truth</th>
              <th>Konfigurasi</th>
              <th>Sampel</th>
              <th>Status</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody id="experiments-tbody"></tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title">Evaluasi Penelitian (Per Percobaan)</h2>
        <span id="analytics-trial-count" class="badge badge-info tabular">0 Percobaan Selesai</span>
      </div>

      <div id="kpi-strip" class="kpi-grid"></div>

      <div class="grid-analytics">
        <div class="panel-well">
          <div class="panel-header" style="margin-bottom:8px;">
            <span class="gauge-label">False Alarm Rate (5 Metode)</span>
          </div>
          <div class="chart-box chart-box-sm"><canvas id="chart-far"></canvas></div>
        </div>

        <div class="panel-well">
          <div class="panel-header" style="margin-bottom:8px;">
            <span class="gauge-label">Missed Detection Rate (5 Metode)</span>
          </div>
          <div class="chart-box chart-box-sm"><canvas id="chart-mdr"></canvas></div>
        </div>

        <div class="panel-well">
          <div class="panel-header" style="margin-bottom:8px;">
            <span class="gauge-label">Response Time Rata-rata (dtk)</span>
          </div>
          <div class="chart-box chart-box-sm"><canvas id="chart-resp"></canvas></div>
        </div>

        <div class="panel-well">
          <div class="panel-header" style="margin-bottom:8px;">
            <span class="gauge-label">Distribusi Status Sampel</span>
          </div>
          <div class="chart-box chart-box-sm"><canvas id="chart-dist"></canvas></div>
        </div>

        <div class="panel-well">
          <div class="panel-header" style="margin-bottom:10px;">
            <span class="gauge-label">Confusion Matrix — Multi-Sensor Fusion</span>
          </div>
          <div id="fusion-cm-box" class="cm-grid"></div>
        </div>

        <div class="panel-well">
          <div class="panel-header" style="margin-bottom:10px;">
            <span class="gauge-label">Perbandingan Metrik 5 Metode</span>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Metode</th>
                  <th>TP/TN/FP/FN</th>
                  <th>FAR</th>
                  <th>MDR</th>
                  <th>F1</th>
                  <th>Resp</th>
                </tr>
              </thead>
              <tbody id="methods-compare-tbody"></tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  `;

  // Instantiate 4 Semi-Circular Gauges
  const gaugesMount = container.querySelector('#gauges-grid');
  const tempGauge = new SemiCircularGauge(gaugesMount, {
    label: 'Suhu (DHT22)',
    unit: '°C',
    min: 0,
    max: 100,
    threshold: 45,
    accent: '#38bdf8',
    decimals: 1
  });
  const mq2Gauge = new SemiCircularGauge(gaugesMount, {
    label: 'Gas / Asap (MQ-2)',
    unit: 'ADC',
    min: 0,
    max: 4095,
    threshold: 1600,
    accent: '#10b981',
    decimals: 0
  });
  const humGauge = new SemiCircularGauge(gaugesMount, {
    label: 'Kelembapan (DHT22)',
    unit: '% RH',
    min: 0,
    max: 100,
    threshold: null,
    accent: '#38bdf8',
    decimals: 1
  });
  const flameGauge = new SemiCircularGauge(gaugesMount, {
    label: 'Sensor Api (IR Active-Low)',
    unit: 'ADC',
    min: 0,
    max: 4095,
    threshold: 2200,
    accent: '#ef4444',
    decimals: 0,
    invertWarning: true
  });

  // Instantiate 5 Realtime Charts
  const tempChart = lifecycle.registerChart(
    createTimeSeriesChart(container.querySelector('#chart-temp'), {
      label: 'Suhu',
      unit: '°C',
      color: '#38bdf8',
      yMin: 0,
      yMax: 100
    })
  );
  const mq2Chart = lifecycle.registerChart(
    createTimeSeriesChart(container.querySelector('#chart-mq2'), {
      label: 'MQ-2',
      unit: 'ADC',
      color: '#10b981',
      fill: true,
      yMin: 0,
      yMax: 4095
    })
  );
  const humChart = lifecycle.registerChart(
    createTimeSeriesChart(container.querySelector('#chart-hum'), {
      label: 'Kelembapan',
      unit: '% RH',
      color: '#60a5fa',
      yMin: 0,
      yMax: 100
    })
  );
  const flameChart = lifecycle.registerChart(
    createTimeSeriesChart(container.querySelector('#chart-flame'), {
      label: 'Flame ADC (Active-Low)',
      unit: 'ADC',
      color: '#ef4444',
      fill: false,
      yMin: 0,
      yMax: 4095,
      yReverse: true
    })
  );
  const statusChart = lifecycle.registerChart(
    createTimeSeriesChart(container.querySelector('#chart-status'), {
      label: 'Status Fusi',
      unit: '',
      color: '#f59e0b',
      stepped: true,
      yMin: -0.2,
      yMax: 2.2,
      ticksCallback: (v) => {
        if (v === 2) return 'ALARM';
        if (v === 1) return 'CHECKING';
        if (v === 0) return 'NORMAL';
        return '';
      }
    })
  );

  // Analytics Charts (destroyed cleanly by lifecycle)
  let farChart = null;
  let mdrChart = null;
  let respChart = null;
  let distChart = null;

  function renderTelemetry() {
    const { live, heartbeat, metadata, deviceConnection } = store.getState();
    const thresholds = metadata?.thresholds || {};
    if (typeof thresholds.tempOn === 'number') tempGauge.updateThresholdMarker(thresholds.tempOn);
    if (typeof thresholds.mq2On === 'number') mq2Gauge.updateThresholdMarker(thresholds.mq2On);
    if (typeof thresholds.flameOn === 'number') flameGauge.updateThresholdMarker(thresholds.flameOn);

    const dial = container.querySelector('#fusion-dial');
    const dialState = container.querySelector('#fusion-dial-state');
    const dialSub = container.querySelector('#fusion-dial-sub');
    const devBadge = container.querySelector('#dash-device-badge');
    const buzzerBadge = container.querySelector('#buzzer-badge');
    const faultBadge = container.querySelector('#fault-badge');
    const ntpBadge = container.querySelector('#ntp-badge');

    const online = deviceConnection === 'ONLINE' || deviceConnection === 'STALE';

    if (!live || deviceConnection === 'OFFLINE') {
      dial.dataset.state = 'OFFLINE';
      dialState.textContent = live ? 'OFFLINE' : 'MENUNGGU';
      dialSub.textContent = live ? 'Heartbeat terputus' : 'Belum ada data sensor';
      devBadge.className = 'badge badge-offline';
      devBadge.textContent = deviceConnection;
      buzzerBadge.className = 'badge badge-offline';
      buzzerBadge.textContent = 'BUZZER: --';
      faultBadge.classList.add('hidden');

      tempGauge.update({ online: false });
      mq2Gauge.update({ online: false });
      humGauge.update({ online: false });
      flameGauge.update({ online: false });
    } else {
      const sv = live.sensorValid || {};
      const hasFault = sv.mq2 === false || sv.dht22 === false || sv.flame === false;

      dial.dataset.state = deviceConnection === 'STALE' ? 'STALE' : live.status;
      dialState.textContent = live.status;
      dialSub.textContent =
        deviceConnection === 'STALE'
          ? 'Data tertunda (STALE)'
          : hasFault
            ? 'Peringatan: Sensor Fault'
            : live.status === 'ALARM'
              ? 'Indikasi Kebakaran Aktif'
              : live.status === 'CHECKING'
                ? 'Verifikasi Multi-Sensor'
                : 'Pemantauan Aman';

      devBadge.className = `badge ${deviceConnection === 'ONLINE' ? statusBadgeClass(live.status) : 'badge-checking'}`;
      devBadge.textContent = deviceConnection;

      buzzerBadge.className = `badge ${live.buzzer ? 'badge-alarm' : 'badge-normal'}`;
      buzzerBadge.textContent = live.buzzer ? 'BUZZER: AKTIF' : 'BUZZER: MATI';

      if (hasFault) {
        const failed = [];
        if (sv.mq2 === false) failed.push('MQ-2');
        if (sv.dht22 === false) failed.push('DHT22');
        if (sv.flame === false) failed.push('Flame');
        faultBadge.className = 'badge badge-alarm';
        faultBadge.textContent = `FAULT: ${failed.join(', ')}`;
        faultBadge.classList.remove('hidden');
      } else {
        faultBadge.classList.add('hidden');
      }

      const dec = live.decisions || {};
      tempGauge.update({
        value: live.temperature,
        valid: sv.dht22 !== false,
        online: true,
        activeDecision: Boolean(dec.temperature)
      });
      mq2Gauge.update({
        value: live.mq2,
        valid: sv.mq2 !== false,
        online: true,
        activeDecision: Boolean(dec.mq2)
      });
      humGauge.update({
        value: live.humidity,
        valid: sv.dht22 !== false,
        online: true,
        activeDecision: false
      });
      const flameDisplayAdc =
        typeof live.flameAdc === 'number' && Number.isFinite(live.flameAdc)
          ? live.flameAdc
          : live.flame
            ? 500
            : 4095;
      flameGauge.update({
        value: flameDisplayAdc,
        valid: sv.flame !== false,
        online: true,
        activeDecision: Boolean(dec.flame)
      });

      for (const m of METHOD_DISPLAY) {
        const el = container.querySelector(`#method-pill-${m.key}`);
        if (!el) continue;
        const active = Boolean(dec[m.key]);
        el.textContent = active ? 'AKTIF' : 'AMAN';
        el.style.color = active ? '#f87171' : '#34d399';
      }
    }

    container.querySelector('#meta-last-update').textContent = live?.timestamp
      ? formatWibTime(live.timestamp)
      : '--:--:-- WIB';
    container.querySelector('#meta-config-ver').textContent =
      live?.configVersion || metadata?.configVersion || '--';
    container.querySelector('#meta-sequence').textContent =
      live?.sequence !== undefined ? String(live.sequence) : '--';
    container.querySelector('#meta-heap').textContent =
      heartbeat?.freeHeap !== undefined ? formatBytes(heartbeat.freeHeap) : '--';

    if (heartbeat) {
      ntpBadge.className = `badge ${heartbeat.ntpSynced ? 'badge-normal' : 'badge-checking'}`;
      ntpBadge.textContent = heartbeat.ntpSynced ? 'NTP: SINKRON' : 'NTP: BELUM';
    } else {
      ntpBadge.className = 'badge badge-offline';
      ntpBadge.textContent = 'NTP: --';
    }
  }

  function renderRealtimeCharts() {
    const bufferPoints = store.getState().realtimeBuffer.toArray();
    const cutoff = Date.now() - selectedRangeMin * 60 * 1000;

    const mergedMap = new Map();
    for (const pt of historySeedPoints) {
      if (pt && typeof pt.timestamp === 'number' && pt.timestamp >= cutoff) {
        mergedMap.set(`${pt.timestamp}:${pt.sequence || 0}`, pt);
      }
    }
    for (const pt of bufferPoints) {
      if (pt && typeof pt.timestamp === 'number' && pt.timestamp >= cutoff) {
        mergedMap.set(`${pt.timestamp}:${pt.sequence || 0}`, pt);
      }
    }

    const points = Array.from(mergedMap.values())
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(-150);

    const labels = points.map((p) => formatWibTime(p.timestamp, { withSuffix: false }));
    updateTimeSeriesChart(tempChart, labels, points.map((p) => (p.sensorValid?.dht22 === false ? null : p.temperature)));
    updateTimeSeriesChart(mq2Chart, labels, points.map((p) => (p.sensorValid?.mq2 === false ? null : p.mq2)));
    updateTimeSeriesChart(humChart, labels, points.map((p) => (p.sensorValid?.dht22 === false ? null : p.humidity)));
    updateTimeSeriesChart(
      flameChart,
      labels,
      points.map((p) => {
        if (p.sensorValid?.flame === false) return null;
        if (typeof p.flameAdc === 'number' && Number.isFinite(p.flameAdc)) return p.flameAdc;
        return p.flame ? 500 : 4095;
      })
    );
    updateTimeSeriesChart(statusChart, labels, points.map((p) => STATUS_TO_NUM[p.status] ?? 0));
  }

  function scheduleVisualRefresh() {
    if (!telemetryRafId) {
      telemetryRafId = window.requestAnimationFrame(() => {
        telemetryRafId = null;
        renderTelemetry();
      });
    }
    if (!chartThrottleTimer) {
      chartThrottleTimer = window.setTimeout(() => {
        chartThrottleTimer = null;
        renderRealtimeCharts();
      }, 80);
    }
  }
  lifecycle.addCleanup(() => {
    if (telemetryRafId) window.cancelAnimationFrame(telemetryRafId);
    if (chartThrottleTimer) window.clearTimeout(chartThrottleTimer);
  });

  async function loadRangeHistory(rangeMin) {
    selectedRangeMin = rangeMin;
    if (rangeMin >= 15) {
      try {
        historySeedPoints = await fetchRecentChartHistory(store.getState().selectedDeviceId, rangeMin);
      } catch {
        historySeedPoints = [];
      }
    } else {
      historySeedPoints = [];
    }
    renderRealtimeCharts();
  }

  container.querySelector('#chart-range-group').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-range]');
    if (!btn) return;
    for (const b of container.querySelectorAll('#chart-range-group button')) {
      b.classList.toggle('active', b === btn);
    }
    loadRangeHistory(Number(btn.dataset.range));
  });

  function renderExperimentsAndAnalytics() {
    const { user, experiments, retentionConfig, selectedDeviceId } = store.getState();
    const isAdmin = user?.role === 'ADMIN';

    const startBtn = container.querySelector('#btn-start-exp');
    startBtn.classList.toggle('hidden', !isAdmin);

    const storage = estimateExperimentsStorage(experiments, retentionConfig);
    const storageBadge = container.querySelector('#storage-badge');
    storageBadge.className = `badge ${storage.exceeded ? 'badge-alarm' : storage.nearLimit ? 'badge-checking' : 'badge-info'} tabular`;
    storageBadge.textContent = `Dataset: ${storage.totalSamples}/${storage.maxSamples} (${formatBytes(storage.estimatedBytes)})`;

    const entries = Object.values(experiments || {})
      .filter((e) => e && e.metadata)
      .sort((a, b) => (b.metadata.startedAt || 0) - (a.metadata.startedAt || 0));

    const runningExp = entries.find((e) => e.metadata.status === 'RUNNING');
    const banner = container.querySelector('#active-exp-banner');
    startBtn.disabled = Boolean(runningExp) || storage.exceeded;

    if (runningExp) {
      const m = runningExp.metadata;
      const sampleCount = runningExp.samples ? Object.keys(runningExp.samples).length : 0;
      banner.classList.remove('hidden');
      banner.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
          <div>
            <span class="badge badge-checking">PENGUJIAN AKTIF</span>
            <strong style="margin-left:8px;">${escapeHtml(m.experimentId)}</strong>
            <span style="color:var(--text-secondary); margin-left:8px;">${escapeHtml(m.scenario)}</span>
            <span class="badge ${m.groundTruthFire ? 'badge-alarm' : 'badge-normal'}" style="margin-left:8px;">
              ${m.groundTruthFire ? 'Ground Truth: Kebakaran' : 'Ground Truth: Non-Kebakaran'}
            </span>
            <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">
              Sampel: <span class="tabular">${sampleCount}</span> |
              Acuan: <span class="tabular">${m.referenceStartTime ? formatWibDateTime(m.referenceStartTime) : 'Belum ditandai'}</span> |
              Konfig: <span class="mono">${escapeHtml(m.configVersion)}</span>
            </div>
          </div>
          ${
            isAdmin
              ? `<div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button type="button" id="btn-mark-ref" class="btn btn-sm" ${m.referenceStartTime ? 'disabled' : ''}>Tandai Kondisi Acuan</button>
                  <button type="button" id="btn-end-exp" class="btn btn-danger btn-sm">Akhiri Pengujian</button>
                </div>`
              : ''
          }
        </div>
      `;

      const markBtn = banner.querySelector('#btn-mark-ref');
      if (markBtn) {
        markBtn.addEventListener('click', async () => {
          try {
            await markReferenceStart(m.experimentId);
            showToast('Waktu mulai kondisi acuan berhasil ditandai.', 'success');
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }

      const endBtn = banner.querySelector('#btn-end-exp');
      if (endBtn) {
        endBtn.addEventListener('click', async () => {
          const ok = await confirmAction({
            title: 'Akhiri Sesi Pengujian',
            message: `Akhiri pengujian ${m.experimentId} dan hitung hasil evaluasi 5 metode?`,
            confirmLabel: 'Akhiri Pengujian'
          });
          if (!ok) return;
          try {
            const res = await endExperiment(m.experimentId, m.deviceId || selectedDeviceId);
            showToast(`Pengujian selesai (${res.status}).`, 'success');
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    } else {
      banner.classList.add('hidden');
      banner.replaceChildren();
    }

    // Experiments table
    const expBody = container.querySelector('#experiments-tbody');
    expBody.replaceChildren();
    if (entries.length === 0) {
      expBody.innerHTML = '<tr><td colspan="7" class="empty-state">Belum ada sesi pengujian penelitian tercatat.</td></tr>';
    } else {
      for (const exp of entries.slice(0, 15)) {
        const m = exp.metadata;
        const comp = verifyDatasetCompleteness(m, exp.samples);
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td class="mono">${escapeHtml(m.experimentId)}</td>
          <td>${escapeHtml(m.scenario)}</td>
          <td><span class="badge ${m.groundTruthFire ? 'badge-alarm' : 'badge-normal'}">${m.groundTruthFire ? 'Kebakaran' : 'Tanpa Api'}</span></td>
          <td class="mono">${escapeHtml(m.configVersion)}</td>
          <td class="tabular">${comp.sampleCount}${comp.complete ? '' : ' (Gap/Hilang)'}</td>
          <td><span class="badge ${m.status === 'RUNNING' ? 'badge-checking' : m.status === 'INCOMPLETE' ? 'badge-alarm' : 'badge-normal'}">${escapeHtml(m.status)}</span></td>
          <td>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-ghost btn-sm" data-exp-csv="${escapeHtml(m.experimentId)}">CSV</button>
              <button type="button" class="btn btn-ghost btn-sm" data-exp-json="${escapeHtml(m.experimentId)}">JSON</button>
              ${
                isAdmin && m.status === 'COMPLETED'
                  ? `<button type="button" class="btn btn-ghost btn-sm" data-exp-archive="${escapeHtml(m.experimentId)}">Arsip</button>`
                  : ''
              }
            </div>
          </td>
        `;
        expBody.appendChild(tr);
      }
    }

    // Compute Research Metrics (Per Experiment)
    const metrics = computeResearchMetrics(experiments);
    container.querySelector('#analytics-trial-count').textContent =
      `${metrics.evaluatedTrials} Percobaan Selesai${metrics.incompleteCount ? ` (${metrics.incompleteCount} Tidak Lengkap)` : ''}`;

    const fusionM = metrics.methods.fusion;
    const kpiStrip = container.querySelector('#kpi-strip');
    const kpis = [
      { label: 'False Alarm Rate', val: formatPercent(fusionM.falseAlarmRate), sub: `N=${fusionM.fp + fusionM.tn} non-api` },
      { label: 'Missed Detection', val: formatPercent(fusionM.missedDetectionRate), sub: `N=${fusionM.fn + fusionM.tp} api` },
      { label: 'Precision', val: formatPercent(fusionM.precision), sub: `TP=${fusionM.tp}, FP=${fusionM.fp}` },
      { label: 'Sensitivity', val: formatPercent(fusionM.sensitivity), sub: `TP=${fusionM.tp}, FN=${fusionM.fn}` },
      { label: 'Accuracy / F1', val: `${formatPercent(fusionM.accuracy)}`, sub: `F1: ${formatPercent(fusionM.f1Score)}` },
      { label: 'Response Time', val: formatDurationMs(fusionM.avgResponseTimeMs), sub: `${fusionM.detectedFireTrials} uji terdeteksi` }
    ];
    kpiStrip.innerHTML = kpis
      .map(
        (k) => `
      <div class="kpi-tile">
        <div class="kpi-label">${k.label}</div>
        <div class="kpi-val tabular">${k.val}</div>
        <div class="kpi-sub tabular">${k.sub}</div>
      </div>
    `
      )
      .join('');

    // Confusion Matrix 2x2
    container.querySelector('#fusion-cm-box').innerHTML = `
      <div class="cm-head"></div>
      <div class="cm-head">Pred: API</div>
      <div class="cm-head">Pred: AMAN</div>
      <div class="cm-head">Aktual: API</div>
      <div class="cm-cell cm-tp"><div class="cm-tag">TP</div><div class="cm-num tabular">${fusionM.tp}</div></div>
      <div class="cm-cell cm-fn"><div class="cm-tag">FN</div><div class="cm-num tabular">${fusionM.fn}</div></div>
      <div class="cm-head">Aktual: AMAN</div>
      <div class="cm-cell cm-fp"><div class="cm-tag">FP</div><div class="cm-num tabular">${fusionM.fp}</div></div>
      <div class="cm-cell cm-tn"><div class="cm-tag">TN</div><div class="cm-num tabular">${fusionM.tn}</div></div>
    `;

    // 5-method comparison table
    const compBody = container.querySelector('#methods-compare-tbody');
    compBody.innerHTML = EVALUATION_METHODS.map((key) => {
      const m = metrics.methods[key];
      return `
        <tr>
          <td><strong>${escapeHtml(m.label)}</strong></td>
          <td class="tabular">${m.tp}/${m.tn}/${m.fp}/${m.fn}</td>
          <td class="tabular">${formatPercent(m.falseAlarmRate)}</td>
          <td class="tabular">${formatPercent(m.missedDetectionRate)}</td>
          <td class="tabular">${formatPercent(m.f1Score)}</td>
          <td class="tabular">${formatDurationMs(m.avgResponseTimeMs)}</td>
        </tr>
      `;
    }).join('');

    // Update or create Analytics Charts
    const labels = EVALUATION_METHODS.map((k) => METHOD_DISPLAY.find((d) => d.key === k).label);
    const farData = EVALUATION_METHODS.map((k) =>
      metrics.methods[k].falseAlarmRate === null ? null : Number((metrics.methods[k].falseAlarmRate * 100).toFixed(1))
    );
    const mdrData = EVALUATION_METHODS.map((k) =>
      metrics.methods[k].missedDetectionRate === null ? null : Number((metrics.methods[k].missedDetectionRate * 100).toFixed(1))
    );
    const respData = EVALUATION_METHODS.map((k) =>
      metrics.methods[k].avgResponseTimeMs === null ? null : Number((metrics.methods[k].avgResponseTimeMs / 1000).toFixed(2))
    );
    const distData = [
      metrics.statusCounts.NORMAL,
      metrics.statusCounts.CHECKING,
      metrics.statusCounts.ALARM
    ];

    const barColors = ['#64748b', '#38bdf8', '#f59e0b', '#fb7185', '#10b981'];

    if (!farChart) {
      farChart = lifecycle.registerChart(
        createBarChart(container.querySelector('#chart-far'), {
          labels,
          label: 'False Alarm Rate',
          data: farData,
          colors: barColors,
          unit: '%'
        })
      );
    } else {
      farChart.data.datasets[0].data = farData;
      farChart.update('none');
    }

    if (!mdrChart) {
      mdrChart = lifecycle.registerChart(
        createBarChart(container.querySelector('#chart-mdr'), {
          labels,
          label: 'Missed Detection Rate',
          data: mdrData,
          colors: barColors,
          unit: '%'
        })
      );
    } else {
      mdrChart.data.datasets[0].data = mdrData;
      mdrChart.update('none');
    }

    if (!respChart) {
      respChart = lifecycle.registerChart(
        createBarChart(container.querySelector('#chart-resp'), {
          labels,
          label: 'Response Time',
          data: respData,
          colors: barColors,
          unit: ' dtk'
        })
      );
    } else {
      respChart.data.datasets[0].data = respData;
      respChart.update('none');
    }

    if (!distChart) {
      distChart = lifecycle.registerChart(
        createDoughnutChart(container.querySelector('#chart-dist'), {
          labels: ['NORMAL', 'CHECKING', 'ALARM'],
          data: distData,
          colors: ['#10b981', '#f59e0b', '#ef4444']
        })
      );
    } else {
      distChart.data.datasets[0].data = distData;
      distChart.update('none');
    }
  }

  // Experiment table action delegation (CSV, JSON, Archive)
  container.querySelector('#experiments-tbody').addEventListener('click', async (e) => {
    const csvBtn = e.target.closest('button[data-exp-csv]');
    const jsonBtn = e.target.closest('button[data-exp-json]');
    const archBtn = e.target.closest('button[data-exp-archive]');

    if (csvBtn || jsonBtn) {
      const expId = (csvBtn || jsonBtn).dataset[csvBtn ? 'expCsv' : 'expJson'];
      try {
        const { db } = await getFirebaseClients();
        const snap = await get(ref(db, `experiments/${expId}`));
        const exp = snap.val();
        if (!exp) {
          showToast('Dataset eksperimen tidak ditemukan.', 'error');
          return;
        }
        const samples = Object.values(exp.samples || {}).sort((a, b) => a.timestamp - b.timestamp);
        if (csvBtn) {
          exportRecordsToCsv(samples, `dataset_${expId}`);
          showToast(`CSV ${expId} (${samples.length} sampel) diunduh.`, 'success');
        } else {
          exportDatasetToJson(exp, `dataset_${expId}`);
          showToast(`JSON lossless ${expId} diunduh.`, 'success');
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    if (archBtn) {
      const expId = archBtn.dataset.expArchive;
      const ok = await confirmAction({
        title: 'Arsipkan Dataset Eksperimen',
        message: `Arsipkan eksperimen ${expId}? Dataset penelitian tetap tersimpan dan tidak akan dihapus oleh cleanup otomatis.`,
        confirmLabel: 'Arsipkan'
      });
      if (!ok) return;
      try {
        await archiveExperiment(expId);
        showToast(`Eksperimen ${expId} diarsipkan.`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  // Start Experiment Modal
  container.querySelector('#btn-start-exp').addEventListener('click', () => {
    const { selectedDeviceId, metadata, user, experiments, retentionConfig } = store.getState();
    const form = document.createElement('form');
    form.style.display = 'grid';
    form.style.gap = '12px';
    form.innerHTML = `
      <div class="field">
        <label for="exp-scenario">Jenis Skenario</label>
        <select id="exp-scenario" class="select" required>
          ${EXPERIMENT_SCENARIOS.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="exp-gt">Ground Truth Peneliti</label>
        <select id="exp-gt" class="select" required>
          <option value="false">Tanpa Kebakaran (Uji False Alarm / Normal)</option>
          <option value="true">Kebakaran Aktual (Uji Deteksi &amp; Response Time)</option>
        </select>
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
        <div class="field">
          <label for="exp-dist">Jarak Sumber</label>
          <input id="exp-dist" class="input" type="text" value="100 cm" required>
        </div>
        <div class="field">
          <label for="exp-pos">Posisi Sensor</label>
          <input id="exp-pos" class="input" type="text" value="Plafon / Dinding Uji" required>
        </div>
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
        <div class="field">
          <label for="exp-vent">Kondisi Ventilasi</label>
          <input id="exp-vent" class="input" type="text" value="Tertutup / Normal" required>
        </div>
        <div class="field">
          <label for="exp-dur">Durasi Pengamatan (detik)</label>
          <input id="exp-dur" class="input" type="number" min="10" max="3600" value="120" required>
        </div>
      </div>
      <div class="field">
        <label for="exp-cfg">Versi Konfigurasi</label>
        <input id="exp-cfg" class="input mono" type="text" value="${escapeHtml(metadata?.configVersion || 'calibration-v1')}" required>
      </div>
    `;

    openModal({
      title: `Mulai Sesi Pengujian (${selectedDeviceId})`,
      bodyNode: form,
      footerButtons: [
        { label: 'Batal', className: 'btn btn-ghost' },
        {
          label: 'Mulai Pengujian',
          className: 'btn btn-primary',
          onClick: async ({ close }) => {
            try {
              await startExperiment({
                deviceId: selectedDeviceId,
                scenario: form.querySelector('#exp-scenario').value,
                groundTruthFire: form.querySelector('#exp-gt').value === 'true',
                sourceDistance: form.querySelector('#exp-dist').value,
                sensorPosition: form.querySelector('#exp-pos').value,
                ventilation: form.querySelector('#exp-vent').value,
                targetDurationSec: Number(form.querySelector('#exp-dur').value),
                configVersion: form.querySelector('#exp-cfg').value,
                createdBy: user?.username || 'admin',
                experimentsMap: experiments,
                retentionConfig
              });
              close();
              showToast('Sesi pengujian dimulai.', 'success');
            } catch (err) {
              showToast(err.message, 'error');
            }
          }
        }
      ]
    });
  });

  // Subscribe to store updates with clean unmount
  lifecycle.addCleanup(store.subscribe('live', scheduleVisualRefresh));
  lifecycle.addCleanup(store.subscribe('heartbeat', scheduleVisualRefresh));
  lifecycle.addCleanup(store.subscribe('metadata', scheduleVisualRefresh));
  lifecycle.addCleanup(store.subscribe('deviceConnection', scheduleVisualRefresh));
  lifecycle.addCleanup(store.subscribe('realtimeBuffer', scheduleVisualRefresh));
  lifecycle.addCleanup(store.subscribe('experiments', renderExperimentsAndAnalytics));
  lifecycle.addCleanup(store.subscribe('retentionConfig', renderExperimentsAndAnalytics));
  lifecycle.addCleanup(store.subscribe('user', renderExperimentsAndAnalytics));

  // Initial paint
  renderTelemetry();
  renderRealtimeCharts();
  renderExperimentsAndAnalytics();
}
