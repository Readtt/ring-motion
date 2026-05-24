import type { MotionReading } from "../ble/motion";
import { db, type Activity, type Template } from "../store/db";
import { computeEnvelope, dtwBanded, dtwBandedMD, lbKeogh, type Envelope } from "./dtw";
import { prepareTemplate } from "./template";
import { sensitivityMultiplier } from "./threshold";

// 20% band gives short trimmed templates enough warping room to absorb
// natural speed variation between recording and live execution.
const BAND_PERCENT = 0.2;
const SAMPLE_RATE_HZ = 50;
// Trimmed templates capture the user's natural duration well; modest scale
// exploration (±15%) handles small speed differences without bloating cost.
const SCALES = [0.85, 1.0, 1.15];
// Energy gate: skip recognition unless the magnitude channel of the last
// ENERGY_WINDOW_MS shows variance above ENERGY_MIN. A still ring sits well
// below this; any deliberate motion clears it instantly.
const ENERGY_WINDOW_MS = 250;
const ENERGY_MIN = 0.003;

export interface DetectionCandidate {
  activityId: string;
  activityName: string;
  templateId: string;
  distance: number;
  threshold: number;
  score: number;
  timestamp: number;
  windowDurationMs: number;
}

interface ActivityRuntime {
  activity: Activity;
  templates: Template[];
  magEnvelopes: Envelope[];
  // Last performance.now() at which a detection fired, for NMS / refractory.
  lastFiredAt: number;
}

export class Recognizer {
  private readonly runtimes = new Map<string, ActivityRuntime>();

  get activitySummaries(): {
    id: string;
    name: string;
    templateCount: number;
    enabled: boolean;
    threshold: number;
    sensitivity: number;
  }[] {
    return [...this.runtimes.values()].map((rt) => ({
      id: rt.activity.id,
      name: rt.activity.name,
      templateCount: rt.templates.length,
      enabled: rt.activity.enabled,
      threshold: rt.activity.threshold,
      sensitivity: rt.activity.sensitivity,
    }));
  }

  async loadFromDb(): Promise<void> {
    this.runtimes.clear();
    const activities = await db.activities.list();
    for (const activity of activities) {
      const templates = await db.templates.listFor(activity.id);
      if (templates.length === 0) continue;
      const radius = Math.max(2, Math.floor(activity.templateLength * BAND_PERCENT));
      const magEnvelopes = templates.map((tpl) => computeEnvelope(tpl.mag, radius));
      this.runtimes.set(activity.id, {
        activity,
        templates,
        magEnvelopes,
        lastFiredAt: 0,
      });
    }
  }

  setEnabled(activityId: string, enabled: boolean): void {
    const runtime = this.runtimes.get(activityId);
    if (!runtime) return;
    runtime.activity.enabled = enabled;
    void db.activities.put(runtime.activity);
  }

  setSensitivity(activityId: string, sensitivity: number): void {
    const runtime = this.runtimes.get(activityId);
    if (!runtime) return;
    runtime.activity.sensitivity = Math.max(0, Math.min(100, sensitivity));
    void db.activities.put(runtime.activity);
  }

  /**
   * Evaluate the recognizer once against the current readings buffer.
   * Returns one detection per activity whose best window is below threshold,
   * respecting per-activity refractory periods so a single instance of an
   * activity doesn't fire multiple events.
   */
  evaluate(readings: readonly MotionReading[], now: number): DetectionCandidate[] {
    if (this.runtimes.size === 0 || readings.length < 5) return [];

    // Energy gate: cheap pre-check that suppresses all matching when the ring
    // is essentially still. This is the single biggest false-positive killer —
    // without it, any still-period window matches still padding inside templates.
    if (!hasRecentMotion(readings)) return [];

    const detections: DetectionCandidate[] = [];

    for (const runtime of this.runtimes.values()) {
      if (!runtime.activity.enabled || runtime.templates.length === 0) continue;
      const sensitivityFactor = sensitivityMultiplier(runtime.activity.sensitivity);
      const acceptThreshold = runtime.activity.threshold * sensitivityFactor;
      if (!Number.isFinite(acceptThreshold)) continue;

      const refractoryMs = Math.min(1500, Math.max(400, runtime.activity.templateLength * (1000 / SAMPLE_RATE_HZ) * 0.5));
      if (now - runtime.lastFiredAt < refractoryMs) continue;

      const best = this.bestMatchForActivity(runtime, readings, acceptThreshold);
      if (!best) continue;
      if (best.distance > acceptThreshold) continue;

      const score = 1 - best.distance / acceptThreshold;
      const detection: DetectionCandidate = {
        activityId: runtime.activity.id,
        activityName: runtime.activity.name,
        templateId: best.templateId,
        distance: best.distance,
        threshold: acceptThreshold,
        score: Math.max(0, Math.min(1, score)),
        timestamp: now,
        windowDurationMs: best.windowDurationMs,
      };
      detections.push(detection);
      runtime.lastFiredAt = now;
    }

    return detections;
  }

  private bestMatchForActivity(
    runtime: ActivityRuntime,
    readings: readonly MotionReading[],
    ceiling: number,
  ): { distance: number; templateId: string; windowDurationMs: number } | null {
    const length = runtime.activity.templateLength;
    if (length <= 1) return null;
    const radius = Math.max(2, Math.floor(length * BAND_PERCENT));
    const templateDurationMs = (length - 1) * (1000 / SAMPLE_RATE_HZ);

    let bestDistance = Infinity;
    let bestTemplateId = "";
    let bestDuration = 0;

    for (const scale of SCALES) {
      const windowDurationMs = templateDurationMs * scale;
      const head = readings[readings.length - 1];
      if (!head) continue;
      const startTs = head.timestamp - windowDurationMs;
      const slice = sliceFrom(readings, startTs);
      if (slice.length < 5) continue;
      const prepared = prepareTemplate(slice, length);
      if (!prepared) continue;

      // Magnitude-first LB_Keogh pruning.
      for (let i = 0; i < runtime.templates.length; i += 1) {
        const template = runtime.templates[i];
        const envelope = runtime.magEnvelopes[i];
        if (!template || !envelope) continue;
        const lb = lbKeogh(prepared.mag, envelope);
        if (lb >= bestDistance) continue;
        // Cheap 1D magnitude DTW first; only if it's within 20% of best, do full 3D.
        const magDtw = dtwBanded(prepared.mag, template.mag, radius, bestDistance);
        if (magDtw >= bestDistance) continue;
        // Full multivariate confirmation.
        const md = dtwBandedMD(
          [prepared.x, prepared.y, prepared.z, prepared.mag],
          [template.x, template.y, template.z, template.mag],
          radius,
          bestDistance < Infinity ? bestDistance : ceiling * 2,
        );
        if (md < bestDistance) {
          bestDistance = md;
          bestTemplateId = template.id;
          bestDuration = windowDurationMs;
        }
      }
    }

    if (!Number.isFinite(bestDistance)) return null;
    return { distance: bestDistance, templateId: bestTemplateId, windowDurationMs: bestDuration };
  }
}

function sliceFrom(readings: readonly MotionReading[], startTs: number): MotionReading[] {
  const out: MotionReading[] = [];
  for (let i = readings.length - 1; i >= 0; i -= 1) {
    const r = readings[i];
    if (!r) continue;
    if (r.timestamp < startTs) break;
    out.unshift(r);
  }
  return out;
}

function hasRecentMotion(readings: readonly MotionReading[]): boolean {
  const head = readings[readings.length - 1];
  if (!head) return false;
  const cutoff = head.timestamp - ENERGY_WINDOW_MS;
  let sum = 0;
  let count = 0;
  for (let i = readings.length - 1; i >= 0; i -= 1) {
    const r = readings[i];
    if (!r) continue;
    if (r.timestamp < cutoff) break;
    sum += r.mag;
    count += 1;
  }
  if (count < 3) return false;
  const mean = sum / count;
  let variance = 0;
  for (let i = readings.length - 1; i >= 0; i -= 1) {
    const r = readings[i];
    if (!r) continue;
    if (r.timestamp < cutoff) break;
    variance += (r.mag - mean) ** 2;
  }
  variance /= count;
  return variance >= ENERGY_MIN;
}
