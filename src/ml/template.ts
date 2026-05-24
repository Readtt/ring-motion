import { resampleUniform } from "../signal/resample";
import { designLowPass, filtFilt } from "../signal/filter";
import { resampleToLength, zScore } from "../signal/normalize";
import type { MotionReading } from "../ble/motion";

const SAMPLE_RATE_HZ = 50;
const LOWPASS_HZ = 10;
// Be generous with BLE jitter — real-world streams drop multi-sample bursts
// every few seconds even on a clean connection. The interpolator can bridge
// gaps comfortably up to half a second without distorting the shape we match on.
const MAX_GAP_MS = 500;

const LP = designLowPass(LOWPASS_HZ, SAMPLE_RATE_HZ);

export interface PreparedTemplate {
  // All four channels share the same length after target-length resampling.
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  mag: Float32Array;
  length: number;
  // Original duration in ms (before length normalization). Useful for window sizing.
  durationMs: number;
}

/**
 * Turn a captured rep into the per-channel feature window we store as a template.
 * The window goes through: resample to 50 Hz -> zero-phase 10 Hz low-pass ->
 * length-normalize to targetLength -> z-score per channel.
 *
 * targetLength of null means "use the rep's natural resampled length", which is
 * what you want for the first template of an activity; subsequent reps are
 * normalized to the median length of stored templates so DTW comparisons are
 * apples-to-apples.
 */
export function prepareTemplate(
  readings: readonly MotionReading[],
  targetLength: number | null = null,
): PreparedTemplate | null {
  const resampled = resampleUniform(readings, SAMPLE_RATE_HZ, MAX_GAP_MS);
  if (!resampled) return null;
  const durationMs = (resampled.length - 1) * resampled.dtMs;

  const filteredX = filtFilt(resampled.x, LP);
  const filteredY = filtFilt(resampled.y, LP);
  const filteredZ = filtFilt(resampled.z, LP);
  const filteredMag = filtFilt(resampled.mag, LP);

  const finalLength = targetLength ?? resampled.length;
  const xN = resampleToLength(filteredX, finalLength);
  const yN = resampleToLength(filteredY, finalLength);
  const zN = resampleToLength(filteredZ, finalLength);
  const mN = resampleToLength(filteredMag, finalLength);

  return {
    x: zScore(xN),
    y: zScore(yN),
    z: zScore(zN),
    mag: zScore(mN),
    length: finalLength,
    durationMs,
  };
}

export function medianLength(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) return Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
  return sorted[mid] ?? 0;
}
