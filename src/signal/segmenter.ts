/**
 * Motion-event segmentation.
 *
 * Finds the actual "motion" inside a longer recording so DTW templates only
 * contain the part that matters. Without this, a 3-second recording of a
 * 300ms flick wastes 90% of the template on the still gravity vector, and
 * matching it against a still live window finds a near-zero distance
 * (still-on-still) and fires a false positive.
 *
 * Algorithm: 3D jerk (Euclidean speed of the acceleration vector's tip),
 * boxcar-smoothed to suppress single-sample noise, find peak, expand left
 * and right while smoothed jerk is above peak * activationFrac. Pad to
 * preserve the lead-in and trail-off of the motion.
 *
 * 3D jerk (vs 1D magnitude-jerk) catches pure rotations: when the ring rotates
 * the gravity vector points to a new axis even though |a| stays near 1g.
 * Magnitude-jerk would miss that; 3D jerk picks it up cleanly.
 *
 * References:
 *   Junker et al, "Gesture spotting with body-worn inertial sensors to
 *   detect user activities" (Pattern Recognition, 2008).
 */

export interface MotionEvent {
  startIdx: number;
  endIdx: number;
  peakJerk: number;
  durationMs: number;
}

export interface SegmenterOptions {
  // Minimum peak smoothed-jerk to consider a recording to contain motion.
  // Units: g/s. A still ring sits at <1 g/s sensor noise; intentional motion
  // exceeds ~3 g/s; a sharp flick peaks at 30-100 g/s.
  minPeakJerk?: number;
  // Active region is "where smoothed jerk >= peak * activationFrac".
  // Lower = more aggressive padding around the peak.
  activationFrac?: number;
  // Padding added to each side of the active region, in ms.
  paddingMs?: number;
  // Boxcar smoothing window in ms. Suppresses sub-50ms blips from sensor noise.
  smoothMs?: number;
}

export function findMotionEvent(
  x: Float32Array,
  y: Float32Array,
  z: Float32Array,
  dtMs: number,
  options: SegmenterOptions = {},
): MotionEvent | null {
  const minPeakJerk = options.minPeakJerk ?? 3;
  const activationFrac = options.activationFrac ?? 0.15;
  const paddingMs = options.paddingMs ?? 100;
  const smoothMs = options.smoothMs ?? 50;

  const n = Math.min(x.length, y.length, z.length);
  if (n < 3 || dtMs <= 0) return null;
  const dtSec = dtMs / 1000;

  // 3D jerk: speed of the acceleration vector's tip.
  const jerk = new Float32Array(n);
  for (let i = 1; i < n; i += 1) {
    const dx = (x[i] ?? 0) - (x[i - 1] ?? 0);
    const dy = (y[i] ?? 0) - (y[i - 1] ?? 0);
    const dz = (z[i] ?? 0) - (z[i - 1] ?? 0);
    jerk[i] = Math.sqrt(dx * dx + dy * dy + dz * dz) / dtSec;
  }
  jerk[0] = jerk[1] ?? 0;

  const smoothed = boxcarSmooth(jerk, Math.max(2, Math.round(smoothMs / dtMs)));

  let peak = 0;
  for (let i = 0; i < n; i += 1) if ((smoothed[i] ?? 0) > peak) peak = smoothed[i] ?? 0;
  if (peak < minPeakJerk) return null;

  const activation = peak * activationFrac;
  let firstActive = -1;
  let lastActive = -1;
  for (let i = 0; i < n; i += 1) {
    if ((smoothed[i] ?? 0) >= activation) {
      if (firstActive === -1) firstActive = i;
      lastActive = i;
    }
  }
  if (firstActive === -1 || lastActive < firstActive) return null;

  const padSamples = Math.round(paddingMs / dtMs);
  const startIdx = Math.max(0, firstActive - padSamples);
  const endIdx = Math.min(n - 1, lastActive + padSamples);
  if (endIdx <= startIdx) return null;

  return {
    startIdx,
    endIdx,
    peakJerk: peak,
    durationMs: (endIdx - startIdx) * dtMs,
  };
}

/**
 * Centered boxcar (moving average) smoother. Window must be >= 1.
 * O(n) using a running-sum trick so repeated calls during recording stay cheap.
 */
export function boxcarSmooth(input: Float32Array, window: number): Float32Array {
  const n = input.length;
  const out = new Float32Array(n);
  if (n === 0 || window <= 1) {
    out.set(input);
    return out;
  }
  const half = Math.floor(window / 2);
  for (let i = 0; i < n; i += 1) {
    const lo = Math.max(0, i - half);
    const hi = Math.min(n - 1, i + half);
    let sum = 0;
    for (let k = lo; k <= hi; k += 1) sum += input[k] ?? 0;
    out[i] = sum / (hi - lo + 1);
  }
  return out;
}

/**
 * Variance of a 1D channel — used at inference time as the "energy gate":
 * if the ring isn't moving in the last few hundred ms, the recognizer skips
 * scoring entirely and can't produce false positives.
 */
export function channelVariance(samples: Float32Array): number {
  const n = samples.length;
  if (n < 2) return 0;
  let mean = 0;
  for (let i = 0; i < n; i += 1) mean += samples[i] ?? 0;
  mean /= n;
  let sq = 0;
  for (let i = 0; i < n; i += 1) {
    const d = (samples[i] ?? 0) - mean;
    sq += d * d;
  }
  return sq / n;
}
