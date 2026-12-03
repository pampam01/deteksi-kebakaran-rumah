import {
  formatReportFilenameTimestamp,
  formatWibDate,
  formatWibDateTime,
  formatWibTime
} from '../utils/date.js';
import { formatDurationMs, formatInteger, formatNumber, formatPercent } from '../utils/formatter.js';
import { sanitizeCsvCell } from '../utils/security.js';

let pdfLibsPromise = null;

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-lazy-src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === 'true') {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Gagal memuat ${src}`)), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.dataset.lazySrc = src;
    script.async = true;
    script.addEventListener('load', () => {
      script.dataset.loaded = 'true';
      resolve();
    });
    script.addEventListener('error', () => reject(new Error(`Gagal memuat ${src}`)));
    document.head.appendChild(script);
  });
}

export async function loadPdfLibraries() {
  if (!pdfLibsPromise) {
    pdfLibsPromise = (async () => {
      await loadScriptOnce('/assets/vendor/jspdf.umd.min.js');
      await loadScriptOnce('/assets/vendor/jspdf.plugin.autotable.min.js');
      if (!window.jspdf || !window.jspdf.jsPDF) {
        throw new Error('Library jsPDF gagal diinisialisasi.');
      }
      return window.jspdf;
    })();
  }
  return pdfLibsPromise;
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportRecordsToCsv(rows, filenamePrefix = 'fusion_dataset') {
  const headers = [
    'No',
    'Tanggal_WIB',
    'Waktu_WIB',
    'Timestamp_Epoch_Ms',
    'Device_ID',
    'Sequence',
    'Suhu_C',
    'Kelembapan_RH',
    'MQ2_ADC',
    'Flame',
    'Status_Fusion',
    'Buzzer',
    'Valid_MQ2',
    'Valid_DHT22',
    'Valid_Flame',
    'Dec_MQ2',
    'Dec_Suhu',
    'Dec_Flame',
    'Dec_OR',
    'Dec_Fusion',
    'Config_Version',
    'Experiment_ID'
  ];

  const lines = [headers.join(',')];
  rows.forEach((row, index) => {
    const sv = row.sensorValid || {};
    const dec = row.decisions || {};
    const cols = [
      index + 1,
      formatWibDate(row.timestamp),
      formatWibTime(row.timestamp, { withSuffix: false }),
      row.timestamp ?? '',
      row.deviceId || '',
      row.sequence ?? '',
      row.temperature ?? '',
      row.humidity ?? '',
      row.mq2 ?? '',
      row.flame ? 'TERDETEKSI' : 'AMAN',
      row.status || '',
      row.buzzer ? 'AKTIF' : 'MATI',
      sv.mq2 !== false ? 'VALID' : 'FAULT',
      sv.dht22 !== false ? 'VALID' : 'FAULT',
      sv.flame !== false ? 'VALID' : 'FAULT',
      dec.mq2 ? '1' : '0',
      dec.temperature ? '1' : '0',
      dec.flame ? '1' : '0',
      dec.or ? '1' : '0',
      dec.fusion ? '1' : '0',
      row.configVersion || '',
      row.experimentId || ''
    ].map(sanitizeCsvCell);
    lines.push(cols.join(','));
  });

  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const stamp = formatReportFilenameTimestamp();
  triggerBlobDownload(blob, `${filenamePrefix}_${stamp}-WIB.csv`);
}

export function exportDatasetToJson(payload, filenamePrefix = 'fusion_experiment') {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const stamp = formatReportFilenameTimestamp();
  triggerBlobDownload(blob, `${filenamePrefix}_${stamp}-WIB.json`);
}

export async function exportHistoryToPdf({
  rows,
  filters,
  deviceStatusLabel = 'Tidak diketahui',
  metricsSummary = null,
  truncated = false
}) {
  const { jsPDF } = await loadPdfLibraries();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const nowMs = Date.now();
  const generatedAt = formatWibDateTime(nowMs);
  const filename = `Laporan_Fusion_${formatReportFilenameTimestamp(nowMs)}-WIB.pdf`;

  const counts = { NORMAL: 0, CHECKING: 0, ALARM: 0 };
  for (const r of rows) {
    if (counts[r.status] !== undefined) counts[r.status] += 1;
  }

  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text('LAPORAN PEMANTAUAN & EVALUASI — FUSION FIRE DETECTION SYSTEM', 14, 16);

  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(
    'Penelitian: Implementasi Fusi Data Multi-Sensor pada ESP32 untuk Mengurangi False Alarm pada Sistem Deteksi Kebakaran Rumah',
    14,
    22
  );
  doc.text(
    'Peneliti: Muhammad Efriadi (NIM: 8030230015) — Universitas Dinamika Bangsa Jambi',
    14,
    27
  );

  doc.setDrawColor(203, 213, 225);
  doc.line(14, 30, 283, 30);

  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59);
  doc.text(`Dibuat: ${generatedAt}`, 14, 36);
  doc.text(`Perangkat: ${filters.deviceId || '-'} (${deviceStatusLabel})`, 105, 36);
  doc.text(`Mode Data: ${filters.mode === 'experiment' ? `Eksperimen (${filters.experimentId || '-'})` : 'History Operasional'}`, 200, 36);

  doc.text(
    `Rentang Tanggal (WIB): ${filters.startDate} s/d ${filters.endDate} | Filter Status: ${filters.status} | Urutan: ${filters.sortOrder.toUpperCase()}`,
    14,
    41
  );
  doc.text(
    `Ringkasan Record (${rows.length}${truncated ? ' - dibatasi per berkas' : ''}): NORMAL=${counts.NORMAL}, CHECKING=${counts.CHECKING}, ALARM=${counts.ALARM}`,
    14,
    46
  );

  let startY = 51;

  if (metricsSummary && metricsSummary.evaluatedTrials > 0 && metricsSummary.methods?.fusion) {
    const f = metricsSummary.methods.fusion;
    doc.setFontSize(8.5);
    doc.text(
      `Metrik Fusion (${metricsSummary.evaluatedTrials} percobaan): FAR=${formatPercent(f.falseAlarmRate)}, MDR=${formatPercent(f.missedDetectionRate)}, Akurasi=${formatPercent(f.accuracy)}, F1=${formatPercent(f.f1Score)}, Response=${formatDurationMs(f.avgResponseTimeMs)}`,
      14,
      startY
    );
    startY += 5;
  }

  const body = rows.map((row, idx) => [
    idx + 1,
    formatWibDate(row.timestamp),
    formatWibTime(row.timestamp, { withSuffix: false }),
    formatNumber(row.temperature, 1, '--'),
    formatNumber(row.humidity, 1, '--'),
    formatInteger(row.mq2, '--'),
    row.flame ? 'TERDETEKSI' : 'AMAN',
    row.status || '-',
    row.buzzer ? 'AKTIF' : 'MATI',
    row.configVersion || '-'
  ]);

  doc.autoTable({
    startY,
    head: [[
      'No',
      'Tanggal',
      'Waktu WIB',
      'Suhu (°C)',
      'Kelembapan (%)',
      'MQ-2 ADC',
      'Flame',
      'Status Fusi',
      'Buzzer',
      'Versi Konfig'
    ]],
    body,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [15, 23, 42], textColor: [241, 245, 249], fontStyle: 'bold' },
    margin: { left: 14, right: 14, bottom: 16 },
    didDrawPage: (data) => {
      const pageCount = doc.internal.getNumberOfPages();
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `FUSION Fire Detection System — Laporan Otomatis (${generatedAt})`,
        14,
        203
      );
      doc.text(`Halaman ${data.pageNumber} dari ${pageCount}`, 260, 203);
    }
  });

  doc.save(filename);
  return { filename, count: rows.length, truncated };
}
