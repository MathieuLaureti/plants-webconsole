import { fetchSensorHistory } from "./api.js";

let tempChart = null;
let humChart = null;
let chartPollTimer = null;

function createAreaGradient(context, topColor, midColor) {
  const { ctx, chartArea } = context.chart;
  if (!chartArea) {
    return midColor;
  }
  const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
  gradient.addColorStop(0, topColor);
  gradient.addColorStop(0.8, midColor);
  gradient.addColorStop(1, "rgba(15, 23, 34, 0)");
  return gradient;
}

function buildPointRadii(values) {
  if (!values.length) {
    return [];
  }
  let maxIdx = 0;
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] > values[maxIdx]) {
      maxIdx = i;
    }
  }
  const lastIdx = values.length - 1;
  return values.map((_, idx) => (idx === maxIdx || idx === lastIdx ? 3.5 : 0));
}

function setStatText(id, text) {
  const el = document.getElementById(id);
  if (el) {
    el.textContent = text;
  }
}

function updateStatPills(values, decimals, unit, ids) {
  const numeric = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (!numeric.length) {
    setStatText(ids.current, "--");
    setStatText(ids.max, "--");
    setStatText(ids.min, "--");
    return;
  }
  const current = numeric[numeric.length - 1];
  const max = Math.max(...numeric);
  const min = Math.min(...numeric);
  setStatText(ids.current, `${current.toFixed(decimals)}${unit}`);
  setStatText(ids.max, `${max.toFixed(decimals)}${unit}`);
  setStatText(ids.min, `${min.toFixed(decimals)}${unit}`);
}

function updateConnectionHeader(online, latestReading) {
  const badge = document.getElementById("console_status_badge");
  const dot = document.getElementById("console_status_dot");
  const statusText = document.getElementById("console_status_text");
  const telemetryEl = document.getElementById("header_telemetry");

  if (badge && dot && statusText) {
    badge.classList.toggle("online-badge", online);
    badge.classList.toggle("offline-badge", !online);
    dot.className = online
      ? "w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]"
      : "w-2 h-2 rounded-full bg-rose-400 shadow-[0_0_8px_#fb7185]";
    statusText.textContent = online ? "Online" : "Offline";
  }

  if (!telemetryEl) {
    return;
  }
  if (!online) {
    telemetryEl.textContent = "API unreachable -- retrying automatically";
    return;
  }
  if (!latestReading) {
    telemetryEl.textContent = "Last reading: -- | Sensor battery: --";
    return;
  }
  const ts = String(latestReading.timestamp ?? "--").replace("_", " ");
  const battery =
    latestReading.battery != null ? `${latestReading.battery}%` : "--";
  telemetryEl.textContent = `Last reading: ${ts} | Sensor battery: ${battery}`;
}

function renderChart(canvasId, label, dataArray, style, existingChart) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) {
    return existingChart;
  }
  if (existingChart) {
    existingChart.destroy();
  }
  const ctx = canvas.getContext("2d");
  return new Chart(ctx, {
    type: "line",
    data: {
      labels: dataArray.labels,
      datasets: [
        {
          label,
          data: dataArray.values,
          borderColor: style.stroke,
          borderWidth: 2,
          backgroundColor: (context) =>
            createAreaGradient(context, style.fillTop, style.fillMid),
          tension: 0.2,
          fill: true,
          pointRadius: buildPointRadii(dataArray.values),
          pointBackgroundColor: style.point,
          pointBorderColor: style.stroke,
          pointHoverRadius: 5,
          pointHoverBackgroundColor: "#ffffff",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "index",
        intersect: false,
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: "rgba(12, 19, 29, 0.95)",
          borderColor: "rgba(148, 163, 184, 0.3)",
          borderWidth: 1,
          titleColor: "#cbd5e1",
          bodyColor: "#f8fafc",
          displayColors: false,
        },
      },
      scales: {
        x: { display: false },
        y: {
          beginAtZero: false,
          border: { display: false },
          grid: { color: "rgba(148, 163, 184, 0.14)" },
          ticks: {
            color: "#8fa3b8",
            font: { size: 11 },
          },
          title: { display: false },
        },
      },
    },
  });
}

export async function refreshCharts() {
  try {
    const rawData = await fetchSensorHistory();
    const data = Array.isArray(rawData) ? [...rawData].reverse() : [];
    const labels = data.map((d) => String(d.timestamp ?? "").replace("_", " "));
    const temperatures = data.map((d) => d.temperature);
    const humidities = data.map((d) => d.humidity);

    updateStatPills(temperatures, 1, " \u00b0C", {
      current: "temp_current",
      max: "temp_max",
      min: "temp_min",
    });
    updateStatPills(humidities, 0, "%", {
      current: "hum_current",
      max: "hum_max",
      min: "hum_min",
    });
    updateConnectionHeader(true, data[data.length - 1] || null);

    tempChart = renderChart(
      "tempChart",
      "Temperature",
      { labels, values: temperatures },
      {
        stroke: "#f26d6d",
        fillTop: "rgba(242, 109, 109, 0.48)",
        fillMid: "rgba(242, 109, 109, 0.18)",
        point: "#fca5a5",
      },
      tempChart
    );
    humChart = renderChart(
      "humChart",
      "Humidity",
      { labels, values: humidities },
      {
        stroke: "#3ccfcf",
        fillTop: "rgba(60, 207, 207, 0.48)",
        fillMid: "rgba(60, 207, 207, 0.18)",
        point: "#99f6e4",
      },
      humChart
    );
  } catch (error) {
    console.error("Error fetching or processing data:", error);
    updateConnectionHeader(false, null);
  }
}

export function startChartPolling(intervalMs = 300000) {
  stopChartPolling();
  refreshCharts();
  chartPollTimer = setInterval(refreshCharts, intervalMs);
}

export function stopChartPolling() {
  if (chartPollTimer !== null) {
    clearInterval(chartPollTimer);
    chartPollTimer = null;
  }
}
