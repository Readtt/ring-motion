/**
 * Derives feature channels from a low-pass-filtered window of accel samples.
 * Magnitude is already computed during decode; jerk is the numerical derivative of magnitude.
 */

export function magnitude(x: Float32Array, y: Float32Array, z: Float32Array): Float32Array {
  const length = Math.min(x.length, y.length, z.length);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const xi = x[i] ?? 0;
    const yi = y[i] ?? 0;
    const zi = z[i] ?? 0;
    out[i] = Math.sqrt(xi * xi + yi * yi + zi * zi);
  }
  return out;
}

export function jerk(magSeries: Float32Array, dtMs: number): Float32Array {
  const out = new Float32Array(magSeries.length);
  if (magSeries.length < 2 || dtMs <= 0) return out;
  const dtSec = dtMs / 1000;
  for (let i = 1; i < magSeries.length; i += 1) {
    out[i] = ((magSeries[i] ?? 0) - (magSeries[i - 1] ?? 0)) / dtSec;
  }
  out[0] = out[1] ?? 0;
  return out;
}
