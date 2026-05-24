import type { MotionReading } from "../ble/motion";

export interface Channel {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  mag: Float32Array;
}

export interface ResampleResult extends Channel {
  // Sample period in ms (1000 / fs).
  dtMs: number;
  // Length in samples.
  length: number;
  // Largest gap (ms) in the input that had to be bridged. Useful for quality gates.
  largestGapMs: number;
}

/**
 * Linearly interpolates an irregularly-sampled motion stream onto a uniform 50 Hz timeline.
 * Returns null when the data is too sparse to be trustworthy (largest gap > maxGapMs).
 */
export function resampleUniform(
  readings: readonly MotionReading[],
  sampleRateHz = 50,
  maxGapMs = 200,
): ResampleResult | null {
  if (readings.length < 2) return null;
  const dtMs = 1000 / sampleRateHz;
  const first = readings[0];
  const last = readings[readings.length - 1];
  if (!first || !last) return null;
  const durationMs = last.timestamp - first.timestamp;
  if (durationMs <= 0) return null;
  const length = Math.floor(durationMs / dtMs) + 1;
  if (length < 2) return null;

  const x = new Float32Array(length);
  const y = new Float32Array(length);
  const z = new Float32Array(length);
  const mag = new Float32Array(length);

  let cursor = 0;
  let largestGap = 0;

  for (let i = 0; i < length; i += 1) {
    const targetTs = first.timestamp + i * dtMs;
    while (cursor < readings.length - 1) {
      const next = readings[cursor + 1];
      if (!next || next.timestamp >= targetTs) break;
      cursor += 1;
    }
    const a = readings[cursor];
    const b = readings[cursor + 1] ?? a;
    if (!a) return null;
    const span = b.timestamp - a.timestamp;
    if (span > largestGap) largestGap = span;
    const t = span > 0 ? (targetTs - a.timestamp) / span : 0;
    const clampedT = Math.max(0, Math.min(1, t));
    x[i] = a.x + (b.x - a.x) * clampedT;
    y[i] = a.y + (b.y - a.y) * clampedT;
    z[i] = a.z + (b.z - a.z) * clampedT;
    mag[i] = a.mag + (b.mag - a.mag) * clampedT;
  }

  if (largestGap > maxGapMs) return null;

  return { x, y, z, mag, dtMs, length, largestGapMs: largestGap };
}
