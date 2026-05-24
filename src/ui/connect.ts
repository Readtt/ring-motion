import { ring, motionStats, liveBuffer } from "../state";
import { LiveChart } from "./chart";

interface StatusSetter {
  set: (kind: "idle" | "good" | "warn" | "bad", text: string) => void;
}

export function mountConnectTab(container: HTMLElement, status: StatusSetter): () => void {
  container.innerHTML = `
    <section class="panel">
      <div class="row">
        <button id="pair-btn" class="btn primary">Pair ring</button>
        <button id="disconnect-btn" class="btn ghost" hidden>Disconnect</button>
        <p id="device-info" class="muted inline"></p>
      </div>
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
  `;

  const pairBtn = byId<HTMLButtonElement>("pair-btn");
  const disconnectBtn = byId<HTMLButtonElement>("disconnect-btn");
  const deviceInfo = byId<HTMLParagraphElement>("device-info");
  const metricsEl = byId<HTMLDivElement>("metrics");
  const metricHz = byId<HTMLSpanElement>("metric-hz");
  const metricJitter = byId<HTMLSpanElement>("metric-jitter");
  const metricBattery = byId<HTMLSpanElement>("metric-battery");
  const metricSamples = byId<HTMLSpanElement>("metric-samples");
  const chart = new LiveChart(byId<HTMLDivElement>("chart"));
  chart.mount();

  if (ring.connected) {
    pairBtn.hidden = true;
    disconnectBtn.hidden = false;
    metricsEl.hidden = false;
    deviceInfo.textContent = ring.deviceName || "ring connected";
    // Replay anything already in the live buffer so the chart isn't blank on tab re-entry.
    liveBuffer.snapshot().forEach((r) => chart.push(r));
  }

  const unsubscribeReading = liveBuffer.subscribe((reading) => {
    const snapshot = motionStats.snapshot();
    metricHz.textContent = snapshot.sampleRateHz.toFixed(0);
    metricJitter.textContent = snapshot.jitterMs.toFixed(1);
    metricSamples.textContent = snapshot.packetCount.toLocaleString();
    chart.push(reading);
  });

  const unsubscribeDisconnect = ring.onDisconnect(() => {
    status.set("idle", "disconnected");
    metricsEl.hidden = true;
    disconnectBtn.hidden = true;
    pairBtn.hidden = false;
    pairBtn.disabled = false;
    deviceInfo.textContent = "";
    chart.clear();
  });

  pairBtn.addEventListener("click", async () => {
    pairBtn.disabled = true;
    status.set("warn", "pairing…");
    try {
      const info = await ring.connect();
      status.set("good", "connected");
      deviceInfo.textContent = formatDeviceInfo(info);
      metricsEl.hidden = false;
      disconnectBtn.hidden = false;
      pairBtn.hidden = true;
      chart.clear();
      await ring.enableRaw();
      ring.probeBattery().then((battery) => {
        if (battery) metricBattery.textContent = `${battery.level}%${battery.charging ? " ⚡" : ""}`;
      });
    } catch (error) {
      status.set("bad", "pair failed");
      deviceInfo.textContent = error instanceof Error ? error.message : String(error);
      pairBtn.disabled = false;
    }
  });

  disconnectBtn.addEventListener("click", async () => {
    try {
      await ring.disableRaw();
    } catch {
      /* already gone, fine */
    }
    await ring.disconnect();
  });

  return () => {
    unsubscribeReading();
    unsubscribeDisconnect();
    chart.destroy();
  };
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

function formatDeviceInfo(info: { name: string; firmware?: string; hardware?: string }): string {
  const parts = [info.name];
  if (info.hardware) parts.push(info.hardware);
  if (info.firmware) parts.push(info.firmware);
  return parts.join(" · ");
}
