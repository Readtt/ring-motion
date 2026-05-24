import { liveBuffer, motionStats, ring } from "../state";
import { db, type DetectionEvent } from "../store/db";
import { Recognizer } from "../ml/recognizer";
import { trigger } from "../workflows/trigger";

type ActivitySummary = Recognizer["activitySummaries"][number];

const INFERENCE_PERIOD_MS = 250;

export function mountLiveTab(container: HTMLElement): () => void {
  container.innerHTML = `
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Live detection</h2>
        <label class="toggle">
          <input id="detect-toggle" type="checkbox" />
          <span class="toggle-track"><span class="toggle-knob"></span></span>
          <span class="toggle-label">Detecting</span>
        </label>
      </div>
      <p id="live-hint" class="muted">Loading activities…</p>
      <div id="live-activities" class="live-activities"></div>
    </section>
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Event feed</h2>
        <div class="row">
          <button id="clear-feed" class="btn ghost" type="button">Clear</button>
          <button id="export-feed" class="btn ghost" type="button">Export JSON</button>
        </div>
      </div>
      <ol id="event-feed" class="event-feed"></ol>
    </section>
  `;

  const detectToggle = byId<HTMLInputElement>("detect-toggle");
  const hint = byId<HTMLParagraphElement>("live-hint");
  const activitiesEl = byId<HTMLDivElement>("live-activities");
  const feedEl = byId<HTMLOListElement>("event-feed");
  const clearBtn = byId<HTMLButtonElement>("clear-feed");
  const exportBtn = byId<HTMLButtonElement>("export-feed");

  const recognizer = new Recognizer();
  const activityNames = new Map<string, string>();
  const counts = new Map<string, number>();
  let inferenceTimer: number | null = null;

  void initialize();

  detectToggle.addEventListener("change", async () => {
    if (detectToggle.checked) {
      await db.settings.set("detectionEnabled", true);
      startInferenceLoop();
      hint.textContent = ring.connected
        ? "Detecting. Move the ring to trigger an activity."
        : "Detecting will start once the ring is connected.";
    } else {
      await db.settings.set("detectionEnabled", false);
      stopInferenceLoop();
      hint.textContent = "Detection paused.";
    }
  });

  clearBtn.addEventListener("click", async () => {
    if (!confirm("Clear the event feed?")) return;
    await db.events.clear();
    counts.clear();
    renderActivities(recognizer.activitySummaries);
    renderFeed([]);
  });

  exportBtn.addEventListener("click", async () => {
    const events = await db.events.recent(2000);
    const enriched = events.map((event) => ({
      ...event,
      activityName: activityNames.get(event.activityId) ?? event.activityId,
      wall: new Date(event.wallTimestamp).toISOString(),
    }));
    const blob = new Blob([JSON.stringify(enriched, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ring-motion-events-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 200);
  });

  const unsubscribeTrigger = trigger.subscribe((event) => {
    const current = counts.get(event.activityId) ?? 0;
    counts.set(event.activityId, current + 1);
    renderActivities(recognizer.activitySummaries);
    void db.events.recent(50).then(renderFeed);
  });

  async function initialize(): Promise<void> {
    await recognizer.loadFromDb();
    const activities = await db.activities.list();
    activities.forEach((a) => activityNames.set(a.id, a.name));
    const recent = await db.events.recent(500);
    recent.forEach((e) => counts.set(e.activityId, (counts.get(e.activityId) ?? 0) + 1));
    const persistedToggle = await db.settings.get<boolean>("detectionEnabled");
    detectToggle.checked = persistedToggle === true;
    renderActivities(recognizer.activitySummaries);
    renderFeed(recent.slice(0, 50));
    if (activities.length === 0) {
      hint.textContent = "Record an activity on the Activities tab first.";
    } else if (detectToggle.checked) {
      startInferenceLoop();
      hint.textContent = "Detecting. Move the ring to trigger an activity.";
    } else {
      hint.textContent = "Flip the Detecting toggle when you're ready.";
    }
  }

  function renderActivities(summaries: ActivitySummary[]): void {
    if (summaries.length === 0) {
      activitiesEl.innerHTML = "";
      return;
    }
    activitiesEl.innerHTML = summaries
      .map((s) => {
        const count = counts.get(s.id) ?? 0;
        return `
          <div class="live-row">
            <div class="live-row-info">
              <div class="live-row-name">${escape(s.name)}</div>
              <div class="muted small">${s.templateCount} samples · threshold ${formatThreshold(s.threshold)}</div>
            </div>
            <div class="live-row-actions">
              <label class="enable-toggle">
                <input type="checkbox" data-enable="${s.id}" ${s.enabled ? "checked" : ""} />
                <span>${s.enabled ? "enabled" : "disabled"}</span>
              </label>
              <div class="badge">${count}</div>
            </div>
          </div>
        `;
      })
      .join("");
    activitiesEl.querySelectorAll<HTMLInputElement>("[data-enable]").forEach((input) => {
      input.addEventListener("change", async () => {
        const activityId = input.dataset.enable ?? "";
        recognizer.setEnabled(activityId, input.checked);
        renderActivities(recognizer.activitySummaries);
      });
    });
  }

  function renderFeed(events: DetectionEvent[]): void {
    if (events.length === 0) {
      feedEl.innerHTML = `<li class="muted">No events yet.</li>`;
      return;
    }
    feedEl.innerHTML = events
      .map((event) => {
        const name = activityNames.get(event.activityId) ?? event.activityId;
        const time = new Date(event.wallTimestamp).toLocaleTimeString();
        return `<li><span class="time">${time}</span><span class="ev-name">${escape(name)}</span><span class="ev-score">${(event.score * 100).toFixed(0)}%</span></li>`;
      })
      .join("");
  }

  function startInferenceLoop(): void {
    if (inferenceTimer !== null) return;
    inferenceTimer = window.setInterval(() => {
      const sampleRate = motionStats.snapshot().sampleRateHz;
      if (sampleRate < 30) return;
      const readings = liveBuffer.snapshot();
      const detections = recognizer.evaluate(readings, performance.now());
      detections.forEach((detection) => {
        void trigger.fire(detection);
      });
    }, INFERENCE_PERIOD_MS);
  }

  function stopInferenceLoop(): void {
    if (inferenceTimer !== null) {
      window.clearInterval(inferenceTimer);
      inferenceTimer = null;
    }
  }

  return () => {
    stopInferenceLoop();
    unsubscribeTrigger();
  };
}

function formatThreshold(value: number): string {
  if (!Number.isFinite(value)) return "∞";
  if (value > 1000) return `${(value / 1000).toFixed(1)}k`;
  return value.toFixed(1);
}

function escape(str: string): string {
  return str.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#039;";
      default:
        return ch;
    }
  });
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}
