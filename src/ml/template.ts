import { resampleUniform } from "../signal/resample";
import { designLowPass, filtFilt } from "../signal/filter";
import { resampleToLength, zScore } from "../signal/normalize";
import { findMotionEvent } from "../signal/segmenter";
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
  // Original duration of the trimmed motion event in ms (before length-norm).
  durationMs: number;
  // Diagnostic: total raw recording length in ms, and how much was trimmed.
  rawDurationMs: number;
  trimmedFromMs: number;
  trimmedToMs: number;
  peakJerk: number;
}

/**
 * Turn a captured rep into the per-channel feature window we store as a template.
 *
 * Pipeline:
 *   1. Resample to a uniform 50 Hz timeline (bridging small BLE gaps).
 *   2. Zero-phase Butterworth low-pass at 10 Hz to suppress sensor noise.
 *   3. **Auto-trim to the motion event** — find the active region using 3D-jerk
 *      segmentation. Without this, the recording's still padding becomes
 *      false-positive substrate at inference time.
 *   4. Length-normalize all four channels to the target length.
 *   5. Z-score each channel.
 *
 * Returns null when the recording contains no detectable motion or has too
 * many BLE gaps to resample safely. Callers should surface the failure mode
 * to the user immediately.
 */
export function prepareTemplate(
  readings: readonly MotionReading[],
  targetLength: number | null = null,
): PreparedTemplate | null {
  const resampled = resampleUniform(readings, SAMPLE_RATE_HZ, MAX_GAP_MS);
  if (!resampled) return null;
  const rawDurationMs = (resampled.length - 1) * resampled.dtMs;

  const filteredX = filtFilt(resampled.x, LP);
  const filteredY = filtFilt(resampled.y, LP);
  const filteredZ = filtFilt(resampled.z, LP);
  const filteredMag = filtFilt(resampled.mag, LP);

  const event = findMotionEvent(filteredX, filteredY, filteredZ, resampled.dtMs);
  if (!event) return null;

  const tx = filteredX.subarray(event.startIdx, event.endIdx + 1);
  const ty = filteredY.subarray(event.startIdx, event.endIdx + 1);
  const tz = filteredZ.subarray(event.startIdx, event.endIdx + 1);
  const tm = filteredMag.subarray(event.startIdx, event.endIdx + 1);

  const trimmedLength = tm.length;
  const finalLength = targetLength ?? trimmedLength;
  if (finalLength < 4) return null;

  const xN = resampleToLength(tx, finalLength);
  const yN = resampleToLength(ty, finalLength);
  const zN = resampleToLength(tz, finalLength);
  const mN = resampleToLength(tm, finalLength);

  return {
    x: zScore(xN),
    y: zScore(yN),
    z: zScore(zN),
    mag: zScore(mN),
    length: finalLength,
    durationMs: event.durationMs,
    rawDurationMs,
    trimmedFromMs: event.startIdx * resampled.dtMs,
    trimmedToMs: event.endIdx * resampled.dtMs,
    peakJerk: event.peakJerk,
  };
}

export function medianLength(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) return Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
  return sorted[mid] ?? 0;
}
