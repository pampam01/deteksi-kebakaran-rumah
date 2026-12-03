const CHART_TEXT_COLOR = '#9fb0c7';
const CHART_GRID_COLOR = 'rgba(148, 163, 184, 0.12)';

function getChartConstructor() {
  if (!window.Chart) {
    throw new Error('Chart.js belum dimuat.');
  }
  return window.Chart;
}

export function createTimeSeriesChart(canvas, { label, unit, color, fill = false, stepped = false, yMin = undefined, yMax = undefined, yReverse = false, ticksCallback = null }) {
  const Chart = getChartConstructor();
  const ctx = canvas.getContext('2d');

  return new Chart(ctx, {
    type: 'line',
    data: {
      labels: [],
      datasets: [
        {
          label,
          data: [],
          borderColor: color,
          backgroundColor: fill ? `${color}28` : color,
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: stepped ? 0 : 0.25,
          fill,
          stepped
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      normalized: true,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#0e1522',
          borderColor: 'rgba(148, 163, 184, 0.3)',
          borderWidth: 1,
          titleColor: '#e6edf6',
          bodyColor: '#cbd5e1',
          callbacks: {
            label: (context) => {
              const val = context.parsed.y;
              if (ticksCallback) {
                return `${label}: ${ticksCallback(val)}`;
              }
              return `${label}: ${val} ${unit}`.trim();
            }
          }
        }
      },
      scales: {
        x: {
          ticks: { color: CHART_TEXT_COLOR, maxTicksLimit: 6, font: { size: 10 } },
          grid: { color: CHART_GRID_COLOR }
        },
        y: {
          min: yMin,
          max: yMax,
          reverse: Boolean(yReverse),
          ticks: {
            color: CHART_TEXT_COLOR,
            font: { size: 10 },
            callback: ticksCallback || ((v) => v)
          },
          grid: { color: CHART_GRID_COLOR }
        }
      }
    }
  });
}

export function updateTimeSeriesChart(chart, labels, values) {
  if (!chart) return;
  chart.data.labels = labels;
  chart.data.datasets[0].data = values;
  chart.update('none');
}

export function createBarChart(canvas, { labels, label, data, colors, unit = '%' }) {
  const Chart = getChartConstructor();
  return new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label,
          data,
          backgroundColor: colors,
          borderRadius: 5,
          borderSkipped: false
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#0e1522',
          callbacks: {
            label: (ctx) => `${label}: ${ctx.parsed.y === null ? 'N/A' : `${ctx.parsed.y}${unit}`}`
          }
        }
      },
      scales: {
        x: {
          ticks: { color: CHART_TEXT_COLOR, font: { size: 11 } },
          grid: { display: false }
        },
        y: {
          beginAtZero: true,
          ticks: { color: CHART_TEXT_COLOR, font: { size: 10 } },
          grid: { color: CHART_GRID_COLOR }
        }
      }
    }
  });
}

export function createDoughnutChart(canvas, { labels, data, colors }) {
  const Chart = getChartConstructor();
  return new Chart(canvas.getContext('2d'), {
    type: 'doughnut',
    data: {
      labels,
      datasets: [
        {
          data,
          backgroundColor: colors,
          borderColor: '#121924',
          borderWidth: 2
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      cutout: '62%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: { color: CHART_TEXT_COLOR, boxWidth: 12, font: { size: 11 } }
        }
      }
    }
  });
}
