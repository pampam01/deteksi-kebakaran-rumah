import { store } from '../core/store.js';
import { createEmptyRow } from '../components/table.js';
import { showToast } from '../components/toast.js';
import { computeResearchMetrics } from '../services/analytics.service.js';
import { exportHistoryToPdf, exportRecordsToCsv } from '../services/export.service.js';
import { fetchAllFilteredHistory, fetchHistoryPage } from '../services/history.service.js';
import { formatWibDate, formatWibTime, getWibDateKey } from '../utils/date.js';
import { formatInteger, formatNumber, statusBadgeClass } from '../utils/formatter.js';
import { escapeHtml } from '../utils/security.js';

export async function renderHistoryView({ container, lifecycle }) {
  const todayKey = getWibDateKey();

  const filterState = {
    mode: 'operational',
    startDate: todayKey,
    endDate: todayKey,
    status: 'ALL',
    experimentId: '',
    sortOrder: 'desc',
    pageSize: 25
  };

  let cursorStack = [];
  let currentCursor = null;
  let nextCursor = null;
  let currentRows = [];

  container.innerHTML = `
    <section class="panel">
      <div class="panel-header">
        <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">
          <h2 class="panel-title">Riwayat Data Sensor</h2>
          <div id="hist-mode-switch" class="segmented" role="group" aria-label="Sumber data history">
            <button type="button" data-mode="operational" class="active">History Operasional</button>
            <button type="button" data-mode="experiment">Dataset Penelitian</button>
          </div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" id="btn-export-csv" class="btn btn-ghost btn-sm">Export CSV</button>
          <button type="button" id="btn-export-pdf" class="btn btn-primary btn-sm">Export PDF</button>
        </div>
      </div>

      <div class="toolbar panel-well">
        <div class="field">
          <label for="f-start-date">Tanggal Awal (WIB)</label>
          <input id="f-start-date" class="input" type="date" value="${todayKey}">
        </div>

        <div class="field">
          <label for="f-end-date">Tanggal Akhir (WIB)</label>
          <input id="f-end-date" class="input" type="date" value="${todayKey}">
        </div>

        <div class="field">
          <label for="f-status">Status</label>
          <select id="f-status" class="select">
            <option value="ALL">Semua Status</option>
            <option value="NORMAL">NORMAL</option>
            <option value="CHECKING">CHECKING</option>
            <option value="ALARM">ALARM</option>
            <option value="FAULT">Sensor Fault</option>
          </select>
        </div>

        <div class="field hidden" id="f-exp-wrap">
          <label for="f-experiment">Sesi Eksperimen</label>
          <select id="f-experiment" class="select"></select>
        </div>

        <div class="field">
          <label for="f-sort">Urutan</label>
          <select id="f-sort" class="select">
            <option value="desc">Terbaru</option>
            <option value="asc">Terlama</option>
          </select>
        </div>

        <div class="field">
          <label for="f-size">Per Halaman</label>
          <select id="f-size" class="select">
            <option value="25" selected>25</option>
            <option value="50">50</option>
            <option value="100">100</option>
          </select>
        </div>

        <div style="display:flex; gap:8px;">
          <button type="button" id="btn-apply-filter" class="btn btn-primary btn-sm">Terapkan</button>
          <button type="button" id="btn-reset-filter" class="btn btn-ghost btn-sm">Reset</button>
        </div>
      </div>

      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>No</th>
              <th>Tanggal</th>
              <th>Waktu WIB</th>
              <th>Suhu</th>
              <th>Kelembapan</th>
              <th>MQ-2 ADC</th>
              <th>Flame</th>
              <th>Status Fusi</th>
              <th>Buzzer</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody id="history-tbody"></tbody>
        </table>
      </div>

      <div class="panel-header" style="padding-top:4px;">
        <span id="hist-page-info" class="tabular" style="font-size:12px; color:var(--text-secondary);">Halaman 1</span>
        <div style="display:flex; gap:8px;">
          <button type="button" id="btn-prev-page" class="btn btn-ghost btn-sm" disabled>Sebelumnya</button>
          <button type="button" id="btn-next-page" class="btn btn-ghost btn-sm" disabled>Berikutnya</button>
        </div>
      </div>
    </section>
  `;

  const tbody = container.querySelector('#history-tbody');
  const expSelect = container.querySelector('#f-experiment');
  const expWrap = container.querySelector('#f-exp-wrap');
  const prevBtn = container.querySelector('#btn-prev-page');
  const nextBtn = container.querySelector('#btn-next-page');
  const pageInfo = container.querySelector('#hist-page-info');

  function populateExperimentsDropdown() {
    const experiments = store.getState().experiments || {};
    const list = Object.values(experiments)
      .filter((e) => e && e.metadata)
      .sort((a, b) => (b.metadata.startedAt || 0) - (a.metadata.startedAt || 0));

    const prevVal = expSelect.value || filterState.experimentId;
    expSelect.replaceChildren();

    if (list.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Belum ada eksperimen';
      expSelect.appendChild(opt);
      filterState.experimentId = '';
      return;
    }

    for (const exp of list) {
      const opt = document.createElement('option');
      opt.value = exp.metadata.experimentId;
      opt.textContent = `${exp.metadata.experimentId} — ${exp.metadata.scenario}`;
      expSelect.appendChild(opt);
    }

    if (prevVal && list.some((e) => e.metadata.experimentId === prevVal)) {
      expSelect.value = prevVal;
      filterState.experimentId = prevVal;
    } else {
      expSelect.value = list[0].metadata.experimentId;
      filterState.experimentId = list[0].metadata.experimentId;
    }
  }

  function buildDetailRowHtml(row) {
    const sv = row.sensorValid || {};
    const dec = row.decisions || {};
    return `
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(190px, 1fr)); gap:10px; font-size:12px;">
        <div><strong>Record ID:</strong> <span class="mono">${escapeHtml(row.id || '-')}</span></div>
        <div><strong>Device:</strong> <span class="mono">${escapeHtml(row.deviceId || '-')}</span></div>
        <div><strong>Sequence:</strong> <span class="tabular">${escapeHtml(row.sequence ?? '-')}</span></div>
        <div><strong>Config:</strong> <span class="mono">${escapeHtml(row.configVersion || '-')}</span></div>
        <div><strong>Validitas Sensor:</strong>
          MQ-2=${sv.mq2 !== false ? 'OK' : 'FAULT'},
          DHT22=${sv.dht22 !== false ? 'OK' : 'FAULT'},
          Flame=${sv.flame !== false ? 'OK' : 'FAULT'}
        </div>
        <div><strong>Keputusan Pembanding:</strong>
          MQ-2=${dec.mq2 ? '1' : '0'},
          Suhu=${dec.temperature ? '1' : '0'},
          Flame=${dec.flame ? '1' : '0'},
          OR=${dec.or ? '1' : '0'},
          Fusion=${dec.fusion ? '1' : '0'}
        </div>
      </div>
    `;
  }

  function renderRows(rows) {
    tbody.replaceChildren();
    if (!rows || rows.length === 0) {
      tbody.appendChild(createEmptyRow(10, 'Tidak ada data history yang cocok dengan filter.'));
      return;
    }

    const pageOffset = cursorStack.length * filterState.pageSize;
    rows.forEach((row, idx) => {
      const sv = row.sensorValid || {};
      const hasFault = sv.mq2 === false || sv.dht22 === false || sv.flame === false;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="tabular">${pageOffset + idx + 1}</td>
        <td class="tabular">${escapeHtml(formatWibDate(row.timestamp))}</td>
        <td class="tabular">${escapeHtml(formatWibTime(row.timestamp, { withSuffix: false }))}</td>
        <td class="tabular">${sv.dht22 === false ? 'FAULT' : `${formatNumber(row.temperature, 1)} °C`}</td>
        <td class="tabular">${sv.dht22 === false ? 'FAULT' : `${formatNumber(row.humidity, 1)} %`}</td>
        <td class="tabular">${sv.mq2 === false ? 'FAULT' : formatInteger(row.mq2)}</td>
        <td>${sv.flame === false ? '<span class="badge badge-alarm">FAULT</span>' : row.flame ? `<span class="badge badge-alarm">NYALA${row.flameAdc !== undefined ? ` (${formatInteger(row.flameAdc)})` : ''}</span>` : `<span class="badge badge-normal">AMAN${row.flameAdc !== undefined ? ` (${formatInteger(row.flameAdc)})` : ''}</span>`}</td>
        <td>
          <span class="badge ${statusBadgeClass(row.status)}">${escapeHtml(row.status)}</span>
          ${hasFault ? '<span class="badge badge-alarm" style="margin-left:4px;">FAULT</span>' : ''}
        </td>
        <td><span class="badge ${row.buzzer ? 'badge-alarm' : 'badge-offline'}">${row.buzzer ? 'AKTIF' : 'MATI'}</span></td>
        <td><button type="button" class="btn btn-ghost btn-sm" data-expand-idx="${idx}">Detail</button></td>
      `;

      const detailTr = document.createElement('tr');
      detailTr.className = 'row-detail hidden';
      detailTr.dataset.detailFor = String(idx);
      const detailTd = document.createElement('td');
      detailTd.colSpan = 10;
      detailTd.innerHTML = buildDetailRowHtml(row);
      detailTr.appendChild(detailTd);

      tbody.append(tr, detailTr);
    });
  }

  async function loadPage({ resetPagination = false } = {}) {
    if (resetPagination) {
      cursorStack = [];
      currentCursor = null;
    }

    tbody.replaceChildren(createEmptyRow(10, 'Memuat data dari Firebase...'));
    const { selectedDeviceId } = store.getState();

    try {
      const result = await fetchHistoryPage({
        ...filterState,
        deviceId: selectedDeviceId,
        cursor: currentCursor
      });

      currentRows = result.rows;
      nextCursor = result.nextCursor;
      renderRows(currentRows);

      prevBtn.disabled = cursorStack.length === 0;
      nextBtn.disabled = !result.hasMore;
      pageInfo.textContent = `Halaman ${cursorStack.length + 1} • Menampilkan ${currentRows.length} record`;
    } catch (err) {
      tbody.replaceChildren(createEmptyRow(10, `Gagal memuat data: ${err.message}`));
      showToast(err.message, 'error');
    }
  }

  tbody.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-expand-idx]');
    if (!btn) return;
    const idx = btn.dataset.expandIdx;
    const detailRow = tbody.querySelector(`tr[data-detail-for="${idx}"]`);
    if (detailRow) {
      const hidden = detailRow.classList.toggle('hidden');
      btn.textContent = hidden ? 'Detail' : 'Tutup';
    }
  });

  container.querySelector('#hist-mode-switch').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mode]');
    if (!btn) return;
    filterState.mode = btn.dataset.mode;
    for (const b of container.querySelectorAll('#hist-mode-switch button')) {
      b.classList.toggle('active', b === btn);
    }
    expWrap.classList.toggle('hidden', filterState.mode !== 'experiment');
    loadPage({ resetPagination: true });
  });

  container.querySelector('#btn-apply-filter').addEventListener('click', () => {
    filterState.startDate = container.querySelector('#f-start-date').value || todayKey;
    filterState.endDate = container.querySelector('#f-end-date').value || todayKey;
    filterState.status = container.querySelector('#f-status').value;
    filterState.experimentId = expSelect.value;
    filterState.sortOrder = container.querySelector('#f-sort').value;
    filterState.pageSize = Number(container.querySelector('#f-size').value) || 25;
    loadPage({ resetPagination: true });
  });

  container.querySelector('#btn-reset-filter').addEventListener('click', () => {
    container.querySelector('#f-start-date').value = todayKey;
    container.querySelector('#f-end-date').value = todayKey;
    container.querySelector('#f-status').value = 'ALL';
    container.querySelector('#f-sort').value = 'desc';
    container.querySelector('#f-size').value = '25';
    filterState.startDate = todayKey;
    filterState.endDate = todayKey;
    filterState.status = 'ALL';
    filterState.sortOrder = 'desc';
    filterState.pageSize = 25;
    loadPage({ resetPagination: true });
  });

  nextBtn.addEventListener('click', () => {
    if (!nextCursor) return;
    cursorStack.push(currentCursor);
    currentCursor = nextCursor;
    loadPage({ resetPagination: false });
  });

  prevBtn.addEventListener('click', () => {
    if (cursorStack.length === 0) return;
    currentCursor = cursorStack.pop();
    loadPage({ resetPagination: false });
  });

  container.querySelector('#btn-export-csv').addEventListener('click', async () => {
    const btn = container.querySelector('#btn-export-csv');
    btn.disabled = true;
    try {
      const { selectedDeviceId } = store.getState();
      const { rows, truncated } = await fetchAllFilteredHistory(
        { ...filterState, deviceId: selectedDeviceId },
        { maxRecords: 50000 }
      );
      if (rows.length === 0) {
        showToast('Tidak ada data untuk diexport.', 'warning');
        return;
      }
      exportRecordsToCsv(rows, filterState.mode === 'experiment' ? `eksperimen_${filterState.experimentId}` : 'history_fusion');
      showToast(
        truncated
          ? `CSV diexport (dibatasi ${rows.length} record).`
          : `CSV berhasil diexport (${rows.length} record).`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  container.querySelector('#btn-export-pdf').addEventListener('click', async () => {
    const btn = container.querySelector('#btn-export-pdf');
    btn.disabled = true;
    btn.textContent = 'Menyiapkan PDF...';
    try {
      const { selectedDeviceId, deviceConnection, experiments } = store.getState();
      const { rows, truncated } = await fetchAllFilteredHistory(
        { ...filterState, deviceId: selectedDeviceId },
        { maxRecords: 1500 }
      );
      if (rows.length === 0) {
        showToast('Tidak ada data untuk diexport ke PDF.', 'warning');
        return;
      }
      const metricsSummary = computeResearchMetrics(experiments);
      const res = await exportHistoryToPdf({
        rows,
        filters: { ...filterState, deviceId: selectedDeviceId },
        deviceStatusLabel: deviceConnection,
        metricsSummary,
        truncated
      });
      showToast(
        res.truncated
          ? `PDF ${res.filename} dibuat (${res.count} record pertama). Gunakan CSV/JSON untuk dataset penuh.`
          : `PDF ${res.filename} berhasil diunduh (${res.count} record).`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Export PDF';
    }
  });

  lifecycle.addCleanup(store.subscribe('experiments', populateExperimentsDropdown));
  lifecycle.addCleanup(
    store.subscribe('selectedDeviceId', () => {
      if (filterState.mode === 'operational') {
        loadPage({ resetPagination: true });
      }
    })
  );

  populateExperimentsDropdown();
  await loadPage({ resetPagination: true });
}
