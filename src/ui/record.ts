import { ring, liveBuffer } from "../state";
import { db, newId, type Activity, type Template } from "../store/db";
import { medianLength, prepareTemplate } from "../ml/template";
import { estimateThreshold } from "../ml/threshold";
import type { MotionReading } from "../ble/motion";

interface RecordingSession {
  activityName: string;
  reps: PendingRep[];
}

interface PendingRep {
  startTs: number;
  endTs: number;
  readings: MotionReading[];
}

export function mountActivitiesTab(container: HTMLElement): () => void {
  container.innerHTML = `
    <section class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Activities</h2>
        <button id="new-activity-btn" class="btn primary" type="button">+ New activity</button>
      </div>
      <p class="muted">Teach the ring a movement by recording a handful of repetitions. Aim for 5–10 reps for stable detection.</p>
      <div id="activity-list" class="activity-list"></div>
    </section>
    <section id="recorder" class="panel" hidden>
      <div class="panel-head">
        <h2 class="panel-title">Recording <span id="rec-name" class="muted small"></span></h2>
        <button id="rec-cancel-btn" class="btn ghost" type="button">Cancel</button>
      </div>
      <div id="rec-status" class="rec-status idle">Click <strong>Start rep</strong>, perform the movement, then click <strong>End rep</strong>.</div>
      <div class="row">
        <button id="rec-start-btn" class="btn primary" type="button">Start rep</button>
        <button id="rec-end-btn" class="btn ghost" type="button" disabled>End rep</button>
        <span id="rec-count" class="muted inline">0 reps captured</span>
      </div>
      <ul id="rec-rep-list" class="rep-list"></ul>
      <div class="row">
        <button id="rec-save-btn" class="btn primary" type="button" disabled>Save activity</button>
      </div>
    </section>
  `;

  const newBtn = byId<HTMLButtonElement>("new-activity-btn");
  const listEl = byId<HTMLDivElement>("activity-list");
  const recorder = byId<HTMLElement>("recorder");
  const recName = byId<HTMLSpanElement>("rec-name");
  const recStatus = byId<HTMLDivElement>("rec-status");
  const startBtn = byId<HTMLButtonElement>("rec-start-btn");
  const endBtn = byId<HTMLButtonElement>("rec-end-btn");
  const cancelBtn = byId<HTMLButtonElement>("rec-cancel-btn");
  const saveBtn = byId<HTMLButtonElement>("rec-save-btn");
  const repList = byId<HTMLUListElement>("rec-rep-list");
  const repCount = byId<HTMLSpanElement>("rec-count");

  let session: RecordingSession | null = null;
  let repStartTs = 0;
  let recordingActive = false;

  void renderList();

  newBtn.addEventListener("click", () => {
    const name = prompt("Name this activity:", "");
    if (!name) return;
    session = { activityName: name.trim(), reps: [] };
    recName.textContent = `· ${session.activityName}`;
    recorder.hidden = false;
    refreshRecorder();
  });

  startBtn.addEventListener("click", () => {
    if (!session) return;
    if (!ring.connected) {
      setRecStatus("bad", "Ring not connected. Pair on the Connect tab first.");
      return;
    }
    repStartTs = performance.now();
    recordingActive = true;
    startBtn.disabled = true;
    endBtn.disabled = false;
    setRecStatus("rec", "Recording… perform the movement, then click End rep.");
  });

  endBtn.addEventListener("click", () => {
    if (!session || !recordingActive) return;
    const endTs = performance.now();
    const readings = liveBuffer.since(repStartTs);
    recordingActive = false;
    startBtn.disabled = false;
    endBtn.disabled = true;
    if (readings.length < 10) {
      setRecStatus("warn", `Only ${readings.length} samples — too short. Try again.`);
      return;
    }
    // Probe immediately so the user can re-record a flaky rep on the spot
    // instead of finding out at save time. The probe also auto-trims to the
    // motion event so they can see what we'll actually match on.
    const probe = prepareTemplate(readings, null);
    if (!probe) {
      const gaps = largestGapMs(readings);
      if (gaps > 500) {
        setRecStatus(
          "warn",
          `Rep dropped — biggest BLE gap was ${gaps.toFixed(0)} ms. Hold the ring steady-handed and try again.`,
        );
      } else {
        setRecStatus(
          "warn",
          `No clear motion detected in this rep. Make the gesture more pronounced and try again.`,
        );
      }
      return;
    }
    session.reps.push({ startTs: repStartTs, endTs, readings });
    refreshRecorder();
    const rawMs = probe.rawDurationMs.toFixed(0);
    const trimmedMs = probe.durationMs.toFixed(0);
    setRecStatus(
      "good",
      `Captured rep #${session.reps.length} — trimmed to <strong>${trimmedMs} ms</strong> of motion from ${rawMs} ms recording (peak jerk ${probe.peakJerk.toFixed(1)} g/s).`,
    );
  });

  cancelBtn.addEventListener("click", () => {
    session = null;
    recorder.hidden = true;
    recordingActive = false;
    startBtn.disabled = false;
    endBtn.disabled = true;
  });

  saveBtn.addEventListener("click", async () => {
    if (!session || session.reps.length === 0) return;
    saveBtn.disabled = true;
    try {
      const result = await saveActivity(session);
      session = null;
      recorder.hidden = true;
      await renderList();
      if (result.skipped > 0) {
        console.warn(`[ring-motion] Saved ${result.saved} templates, skipped ${result.skipped} reps with BLE gaps.`);
      }
    } catch (error) {
      setRecStatus("bad", `Save failed: ${error instanceof Error ? error.message : String(error)}`);
      saveBtn.disabled = false;
    }
  });

  function refreshRecorder(): void {
    if (!session) return;
    repList.innerHTML = session.reps
      .map(
        (rep, idx) =>
          `<li><span>Rep ${idx + 1}</span> <span class="muted small">${rep.readings.length} samples · ${(rep.endTs - rep.startTs).toFixed(0)} ms</span></li>`,
      )
      .join("");
    repCount.textContent = `${session.reps.length} rep${session.reps.length === 1 ? "" : "s"} captured`;
    saveBtn.disabled = session.reps.length === 0;
  }

  async function renderList(): Promise<void> {
    const activities = await db.activities.list();
    if (activities.length === 0) {
      listEl.innerHTML = `<p class="muted">No activities yet. Click <strong>New activity</strong> to record one.</p>`;
      return;
    }
    const rows = await Promise.all(
      activities.map(async (activity) => {
        const templates = await db.templates.listFor(activity.id);
        return renderActivityRow(activity, templates.length);
      }),
    );
    listEl.innerHTML = rows.join("");
    activities.forEach((activity) => {
      const delBtn = container.querySelector(`[data-delete="${activity.id}"]`);
      delBtn?.addEventListener("click", async () => {
        if (!confirm(`Delete "${activity.name}" and all its templates?`)) return;
        await db.templates.deleteAllFor(activity.id);
        await db.activities.delete(activity.id);
        await renderList();
      });
    });
  }

  function setRecStatus(kind: "idle" | "rec" | "good" | "warn" | "bad", text: string): void {
    recStatus.className = `rec-status ${kind}`;
    recStatus.innerHTML = text;
  }

  return () => {
    if (recordingActive) recordingActive = false;
  };
}

async function saveActivity(session: RecordingSession): Promise<{ saved: number; skipped: number }> {
  const targetLengths: number[] = [];
  for (const rep of session.reps) {
    const probe = prepareTemplate(rep.readings, null);
    if (!probe) continue;
    targetLengths.push(probe.length);
  }
  if (targetLengths.length === 0) {
    throw new Error("Every rep had BLE gaps too large to resample. Try again with a steadier connection.");
  }
  const target = medianLength(targetLengths);
  const activityId = newId();
  const now = Date.now();

  const templates: Template[] = [];
  let skipped = 0;
  for (const rep of session.reps) {
    const prepared = prepareTemplate(rep.readings, target);
    if (!prepared) {
      skipped += 1;
      continue;
    }
    const template: Template = {
      id: newId(),
      activityId,
      createdAt: now,
      length: prepared.length,
      x: prepared.x,
      y: prepared.y,
      z: prepared.z,
      mag: prepared.mag,
    };
    templates.push(template);
    await db.templates.put(template);
  }

  const estimate = estimateThreshold(templates);
  const activity: Activity = {
    id: activityId,
    name: session.activityName,
    createdAt: now,
    templateLength: target,
    threshold: estimate.threshold,
    sensitivity: 50,
    enabled: templates.length >= 3,
  };
  await db.activities.put(activity);
  return { saved: templates.length, skipped };
}

function largestGapMs(readings: readonly MotionReading[]): number {
  let max = 0;
  for (let i = 1; i < readings.length; i += 1) {
    const a = readings[i - 1];
    const b = readings[i];
    if (!a || !b) continue;
    const gap = b.timestamp - a.timestamp;
    if (gap > max) max = gap;
  }
  return max;
}

function renderActivityRow(activity: Activity, templateCount: number): string {
  const ready = templateCount >= 3;
  return `
    <div class="activity-row">
      <div class="activity-row-info">
        <div class="activity-row-name">${escape(activity.name)}</div>
        <div class="muted small">${templateCount} sample${templateCount === 1 ? "" : "s"}${ready ? "" : " · need ≥3 for detection"}</div>
      </div>
      <div class="activity-row-actions">
        <button class="btn ghost" data-delete="${activity.id}" type="button">Delete</button>
      </div>
    </div>
  `;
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
