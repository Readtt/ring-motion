import type { Template } from "../store/db";
import { dtwBandedMD } from "./dtw";

const BAND_PERCENT = 0.1;

/**
 * Compute pairwise multivariate DTW distances between every template pair
 * of an activity. Used to derive the default accept threshold:
 *
 *   threshold = percentile(distances, p) * slack
 *
 * The percentile defaults to 0.75 so an outlier-rich set of reps still anchors
 * the threshold on the bulk of the distribution. Slack defaults to 1.5 to give
 * the live recognizer room for natural variation between recording and use.
 */
export function intraClassDistances(templates: readonly Template[]): number[] {
  const distances: number[] = [];
  if (templates.length < 2) return distances;
  const radius = Math.max(2, Math.floor((templates[0]?.length ?? 0) * BAND_PERCENT));
  for (let i = 0; i < templates.length; i += 1) {
    for (let j = i + 1; j < templates.length; j += 1) {
      const a = templates[i];
      const b = templates[j];
      if (!a || !b) continue;
      const d = dtwBandedMD([a.x, a.y, a.z, a.mag], [b.x, b.y, b.z, b.mag], radius);
      if (Number.isFinite(d)) distances.push(d);
    }
  }
  return distances;
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
  return sorted[idx] ?? 0;
}

export interface ThresholdEstimate {
  threshold: number;
  intraP75: number;
  templateCount: number;
}

export function estimateThreshold(templates: readonly Template[], slack = 1.5): ThresholdEstimate {
  const distances = intraClassDistances(templates);
  if (distances.length === 0) {
    // Single-template fallback: use the squared magnitude self-energy * a small fraction.
    const sole = templates[0];
    if (!sole) return { threshold: Infinity, intraP75: 0, templateCount: templates.length };
    let energy = 0;
    for (let i = 0; i < sole.mag.length; i += 1) energy += (sole.mag[i] ?? 0) ** 2;
    return {
      threshold: energy * 0.25 * slack,
      intraP75: 0,
      templateCount: templates.length,
    };
  }
  const intraP75 = percentile(distances, 0.75);
  return { threshold: intraP75 * slack, intraP75, templateCount: templates.length };
}

/**
 * Map the user-facing 0..100 sensitivity slider onto a multiplicative tweak
 * of the auto-estimated threshold. 50 = neutral. 0 = very strict (10% threshold).
 * 100 = very loose (4x threshold). The curve is log-shaped so the user gets
 * meaningful steps in either direction.
 */
export function sensitivityMultiplier(sensitivity: number): number {
  const clamped = Math.min(100, Math.max(0, sensitivity));
  // Sensitivity 0 -> 0.1x, 50 -> 1.0x, 100 -> 4.0x. Log-linear.
  const t = (clamped - 50) / 50; // -1..1
  return Math.exp(t * Math.log(4));
}
