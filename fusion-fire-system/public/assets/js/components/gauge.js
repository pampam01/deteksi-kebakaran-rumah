const SVG_NS = 'http://www.w3.org/2000/svg';
const ARC_RADIUS = 72;
const ARC_LENGTH = Math.PI * ARC_RADIUS; // ~226.195

function createSvgElement(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export class SemiCircularGauge {
  constructor(mountEl, { label, unit, min = 0, max = 100, threshold = null, accent = '#38bdf8', decimals = 1, isBoolean = false, invertWarning = false }) {
    this.min = min;
    this.max = max;
    this.threshold = threshold;
    this.accent = accent;
    this.decimals = decimals;
    this.isBoolean = isBoolean;
    this.invertWarning = invertWarning;
    this.prevValue = null;

    this.card = document.createElement('article');
    this.card.className = 'gauge-card';

    const head = document.createElement('div');
    head.className = 'gauge-head';

    const titleEl = document.createElement('span');
    titleEl.className = 'gauge-label';
    titleEl.textContent = label;

    this.statusBadge = document.createElement('span');
    this.statusBadge.className = 'badge badge-offline';
    this.statusBadge.textContent = 'MENUNGGU';

    head.append(titleEl, this.statusBadge);

    const svgWrap = document.createElement('div');
    svgWrap.className = 'gauge-svg-wrap';

    const svg = createSvgElement('svg', {
      viewBox: '0 0 180 104',
      class: 'gauge-svg',
      'aria-hidden': 'true'
    });

    const track = createSvgElement('path', {
      d: 'M 18 90 A 72 72 0 0 1 162 90',
      fill: 'none',
      stroke: '#0a0f18',
      'stroke-width': '14',
      'stroke-linecap': 'round'
    });

    const trackBevel = createSvgElement('path', {
      d: 'M 18 90 A 72 72 0 0 1 162 90',
      fill: 'none',
      stroke: 'rgba(148, 163, 184, 0.16)',
      'stroke-width': '10',
      'stroke-linecap': 'round'
    });

    this.fillArc = createSvgElement('path', {
      d: 'M 18 90 A 72 72 0 0 1 162 90',
      fill: 'none',
      stroke: accent,
      'stroke-width': '10',
      'stroke-linecap': 'round',
      'stroke-dasharray': ARC_LENGTH.toFixed(2),
      'stroke-dashoffset': ARC_LENGTH.toFixed(2),
      class: 'gauge-arc-fill'
    });

    svg.append(track, trackBevel, this.fillArc);

    this.thresholdMarker = createSvgElement('line', {
      stroke: '#f59e0b',
      'stroke-width': '2.5',
      'stroke-linecap': 'round',
      visibility: 'hidden'
    });
    svg.appendChild(this.thresholdMarker);
    this.updateThresholdMarker(threshold);

    svgWrap.appendChild(svg);

    const reading = document.createElement('div');
    reading.className = 'gauge-reading';

    this.valueEl = document.createElement('span');
    this.valueEl.className = 'gauge-value tabular';
    this.valueEl.textContent = '--';

    this.unitEl = document.createElement('span');
    this.unitEl.className = 'gauge-unit';
    this.unitEl.textContent = unit;

    reading.append(this.valueEl, this.unitEl);

    const foot = document.createElement('div');
    foot.className = 'gauge-foot';

    this.trendEl = document.createElement('span');
    this.trendEl.textContent = 'Tren: --';

    this.thresholdEl = document.createElement('span');
    this.thresholdEl.className = 'tabular';
    this.thresholdEl.textContent =
      threshold !== null ? `Ambang: ${invertWarning ? `≤ ${threshold}` : threshold}` : 'Referensi';

    foot.append(this.trendEl, this.thresholdEl);

    this.card.append(head, svgWrap, reading, foot);
    mountEl.appendChild(this.card);
  }

  updateThresholdMarker(threshold) {
    this.threshold = threshold;
    if (typeof threshold !== 'number' || !Number.isFinite(threshold) || this.isBoolean) {
      this.thresholdMarker.setAttribute('visibility', 'hidden');
      return;
    }
    const rawRatio = Math.max(0, Math.min(1, (threshold - this.min) / (this.max - this.min)));
    const ratio = this.invertWarning ? 1 - rawRatio : rawRatio;
    const angle = Math.PI * (1 - ratio);
    const cx = 90;
    const cy = 90;
    const rIn = 62;
    const rOut = 82;
    this.thresholdMarker.setAttribute('x1', (cx + rIn * Math.cos(angle)).toFixed(2));
    this.thresholdMarker.setAttribute('y1', (cy - rIn * Math.sin(angle)).toFixed(2));
    this.thresholdMarker.setAttribute('x2', (cx + rOut * Math.cos(angle)).toFixed(2));
    this.thresholdMarker.setAttribute('y2', (cy - rOut * Math.sin(angle)).toFixed(2));
    this.thresholdMarker.setAttribute('visibility', 'visible');
    if (this.thresholdEl) {
      this.thresholdEl.textContent = `Ambang: ${this.invertWarning ? `≤ ${threshold}` : threshold}`;
    }
  }

  update({ value, valid = true, online = true, activeDecision = false }) {
    if (!online) {
      this.valueEl.textContent = '--';
      this.fillArc.setAttribute('stroke-dashoffset', ARC_LENGTH.toFixed(2));
      this.statusBadge.className = 'badge badge-offline';
      this.statusBadge.textContent = 'OFFLINE';
      this.trendEl.textContent = 'Tren: --';
      this.prevValue = null;
      return;
    }

    if (!valid || value === null || value === undefined || (!this.isBoolean && !Number.isFinite(value))) {
      this.valueEl.textContent = 'FAULT';
      this.fillArc.setAttribute('stroke-dashoffset', ARC_LENGTH.toFixed(2));
      this.fillArc.setAttribute('stroke', '#ef4444');
      this.statusBadge.className = 'badge badge-alarm';
      this.statusBadge.textContent = 'SENSOR FAULT';
      this.trendEl.textContent = 'Tren: N/A';
      return;
    }

    if (this.isBoolean) {
      const detected = Boolean(value);
      this.valueEl.textContent = detected ? 'TERDETEKSI' : 'AMAN';
      this.valueEl.style.fontSize = '20px';
      this.fillArc.setAttribute('stroke-dashoffset', detected ? '0' : ARC_LENGTH.toFixed(2));
      this.fillArc.setAttribute('stroke', detected ? '#ef4444' : '#10b981');
      this.statusBadge.className = detected ? 'badge badge-alarm' : 'badge badge-normal';
      this.statusBadge.textContent = detected ? 'NYALA' : 'NORMAL';
      this.trendEl.textContent = detected ? 'Indikasi: Aktif' : 'Indikasi: Tidak ada';
      return;
    }

    const num = Number(value);
    const rawRatio = Math.max(0, Math.min(1, (num - this.min) / (this.max - this.min)));
    // For active-low sensors (IR flame), 4095=idle(0% bar) and lower ADC=stronger fire(full bar)
    const ratio = this.invertWarning ? 1 - rawRatio : rawRatio;
    const offset = ARC_LENGTH * (1 - ratio);

    this.valueEl.textContent = num.toFixed(this.decimals);
    this.fillArc.setAttribute('stroke-dashoffset', offset.toFixed(2));

    let stroke = this.invertWarning ? '#10b981' : this.accent;
    const nearWarning =
      typeof this.threshold === 'number' &&
      (this.invertWarning ? num <= this.threshold * 1.15 : num >= this.threshold * 0.85);
    if (activeDecision) {
      stroke = '#ef4444';
      this.statusBadge.className = 'badge badge-alarm';
      this.statusBadge.textContent = this.invertWarning ? 'API AKTIF' : 'AMBANG AKTIF';
    } else if (nearWarning) {
      stroke = '#f59e0b';
      this.statusBadge.className = 'badge badge-checking';
      this.statusBadge.textContent = 'WASPADA';
    } else {
      this.statusBadge.className = 'badge badge-normal';
      this.statusBadge.textContent = this.invertWarning ? 'AMAN' : 'VALID';
    }
    this.fillArc.setAttribute('stroke', stroke);

    if (this.prevValue === null) {
      this.trendEl.textContent = 'Tren: Awal';
    } else {
      const delta = num - this.prevValue;
      const eps = this.decimals === 0 ? 5 : 0.2;
      if (this.invertWarning) {
        if (delta < -eps) {
          this.trendEl.textContent = `Tren: Api Menguat (${delta.toFixed(this.decimals)})`;
        } else if (delta > eps) {
          this.trendEl.textContent = `Tren: Api Melemah (+${delta.toFixed(this.decimals)})`;
        } else {
          this.trendEl.textContent = 'Tren: Stabil';
        }
      } else if (delta > eps) {
        this.trendEl.textContent = `Tren: Naik (+${delta.toFixed(this.decimals)})`;
      } else if (delta < -eps) {
        this.trendEl.textContent = `Tren: Turun (${delta.toFixed(this.decimals)})`;
      } else {
        this.trendEl.textContent = 'Tren: Stabil';
      }
    }
    this.prevValue = num;
  }
}
