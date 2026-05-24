/**
 * Length and amplitude normalization for DTW templates.
 *
 * resampleToLength: linear-interpolates a series onto a target length.
 * zScore: zero-mean unit-variance, robust to flat segments via an epsilon floor on stddev.
 */

export function resampleToLength(samples: Float32Array, targetLength: number): Float32Array {
  if (targetLength <= 0) return new Float32Array();
  if (samples.length === 0) return new Float32Array(targetLength);
  if (samples.length === targetLength) return new Float32Array(samples);
  const out = new Float32Array(targetLength);
  const ratio = (samples.length - 1) / (targetLength - 1 || 1);
  for (let i = 0; i < targetLength; i += 1) {
    const srcPos = i * ratio;
    const lo = Math.floor(srcPos);
    const hi = Math.min(samples.length - 1, lo + 1);
    const frac = srcPos - lo;
    out[i] = (samples[lo] ?? 0) * (1 - frac) + (samples[hi] ?? 0) * frac;
  }
  return out;
}

export function zScore(samples: Float32Array): Float32Array {
  const length = samples.length;
  if (length === 0) return new Float32Array();
  let sum = 0;
  for (let i = 0; i < length; i += 1) sum += samples[i] ?? 0;
  const mean = sum / length;
  let sqSum = 0;
  for (let i = 0; i < length; i += 1) {
    const d = (samples[i] ?? 0) - mean;
    sqSum += d * d;
  }
  const std = Math.sqrt(sqSum / length);
  // Floor prevents division by zero on flat windows (e.g. ring resting on a table).
  const denom = std < 1e-6 ? 1 : std;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) out[i] = ((samples[i] ?? 0) - mean) / denom;
  return out;
}
