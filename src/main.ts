import "./styles.css";
import { RingBleClient } from "./ble/ringBle";
import { decodeMotionPacket, MotionStats } from "./ble/motion";
import { LiveChart } from "./ui/chart";

const app = document.getElementById("app");
if (!app) throw new Error("#app root missing");

app.innerHTML = `
  <header class="topbar">
    <div class="brand">ring-motion</div>
    <div class="status" id="status">
      <span class="dot dot-idle" id="status-dot"></span>
      <span class="status-text" id="status-text">not connected</span>
    </div>
  </header>
  <main class="content">
    <section class="panel">
      <button id="pair-btn" class="btn primary">Pair ring</button>
      <button id="disconnect-btn" class="btn ghost" hidden>Disconnect</button>
      <p id="device-info" class="muted"></p>
      <div id="metrics" class="metrics" hidden>
        <div class="metric"><span class="metric-label">Hz</span><span id="metric-hz">—</span></div>
        <div class="metric"><span class="metric-label">jitter</span><span id="metric-jitter">—</span> <span class="metric-unit">ms</span></div>
        <div class="metric"><span class="metric-label">battery</span><span id="metric-battery">—</span></div>
        <div class="metric"><span class="metric-label">samples</span><span id="metric-samples">0</span></div>
      </div>
    </section>
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Live acceleration</h2>
        <span class="muted small">last 8 s · ±4 g range</span>
      </div>
      <div id="chart" class="chart"></div>
    </section>
  </main>
`;

const client = new RingBleClient();
const stats = new MotionStats();
const chart = new LiveChart(byId<HTMLDivElement>("chart"));
chart.mount();
const pairBtn = byId<HTMLButtonElement>("pair-btn");
const disconnectBtn = byId<HTMLButtonElement>("disconnect-btn");
const deviceInfo = byId<HTMLParagraphElement>("device-info");
const metricsEl = byId<HTMLDivElement>("metrics");
const metricHz = byId<HTMLSpanElement>("metric-hz");
const metricJitter = byId<HTMLSpanElement>("metric-jitter");
const metricBattery = byId<HTMLSpanElement>("metric-battery");
const metricSamples = byId<HTMLSpanElement>("metric-samples");
const statusDot = byId<HTMLSpanElement>("status-dot");
const statusText = byId<HTMLSpanElement>("status-text");

setStatus("idle", "not connected");

pairBtn.addEventListener("click", async () => {
  pairBtn.disabled = true;
  setStatus("warn", "pairing…");
  try {
    const info = await client.connect();
    setStatus("good", "connected");
    deviceInfo.textContent = formatDeviceInfo(info);
    metricsEl.hidden = false;
    disconnectBtn.hidden = false;
    pairBtn.hidden = true;
    stats.reset();

    chart.clear();
    client.onPacket((packet) => {
      const reading = decodeMotionPacket(packet);
      if (!reading) return;
      const snapshot = stats.push(reading.timestamp);
      metricHz.textContent = snapshot.sampleRateHz.toFixed(0);
      metricJitter.textContent = snapshot.jitterMs.toFixed(1);
      metricSamples.textContent = snapshot.packetCount.toLocaleString();
      chart.push(reading);
    });

    client.onDisconnect(() => {
      setStatus("idle", "disconnected");
      metricsEl.hidden = true;
      disconnectBtn.hidden = true;
      pairBtn.hidden = false;
      pairBtn.disabled = false;
      deviceInfo.textContent = "";
    });

    await client.enableRaw();

    client.probeBattery().then((battery) => {
      if (battery) {
        metricBattery.textContent = `${battery.level}%${battery.charging ? " ⚡" : ""}`;
      }
    });
  } catch (error) {
    setStatus("bad", "pair failed");
    deviceInfo.textContent = error instanceof Error ? error.message : String(error);
    pairBtn.disabled = false;
  }
});

disconnectBtn.addEventListener("click", async () => {
  try {
    await client.disableRaw();
  } catch {
    /* already gone, fine */
  }
  await client.disconnect();
});

function setStatus(kind: "idle" | "good" | "warn" | "bad", text: string): void {
  statusDot.className = `dot dot-${kind}`;
  statusText.textContent = text;
}

function formatDeviceInfo(info: { name: string; firmware?: string; hardware?: string }): string {
  const parts = [info.name];
  if (info.hardware) parts.push(info.hardware);
  if (info.firmware) parts.push(info.firmware);
  return parts.join(" · ");
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}
