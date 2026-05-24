/**
 * 2nd-order Butterworth low-pass biquad. Direct form II transposed.
 *
 * Coefficients derived from the RBJ audio EQ cookbook with Q = 1/sqrt(2)
 * for maximally-flat passband. Caller picks cutoff and sample rate at design time.
 */

export interface BiquadCoefficients {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export function designLowPass(cutoffHz: number, sampleRateHz: number): BiquadCoefficients {
  const omega = (2 * Math.PI * cutoffHz) / sampleRateHz;
  const sinOmega = Math.sin(omega);
  const cosOmega = Math.cos(omega);
  const Q = Math.SQRT1_2; // 1/sqrt(2), Butterworth
  const alpha = sinOmega / (2 * Q);

  const a0 = 1 + alpha;
  const b0 = (1 - cosOmega) / 2;
  const b1 = 1 - cosOmega;
  const b2 = (1 - cosOmega) / 2;
  const a1 = -2 * cosOmega;
  const a2 = 1 - alpha;

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

export function filterInPlace(samples: Float32Array, coefficients: BiquadCoefficients): Float32Array {
  const { b0, b1, b2, a1, a2 } = coefficients;
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const x = samples[i] ?? 0;
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    samples[i] = y;
  }
  return samples;
}

/**
 * Forward-backward filtering to cancel phase distortion. Doubles the effective order.
 * Slight edge artifacts at the boundaries; we trim those by pre-padding with the first/last values.
 */
export function filtFilt(samples: Float32Array, coefficients: BiquadCoefficients): Float32Array {
  const padLen = 12;
  const padded = new Float32Array(samples.length + 2 * padLen);
  const head = samples[0] ?? 0;
  const tail = samples[samples.length - 1] ?? 0;
  for (let i = 0; i < padLen; i += 1) padded[i] = head;
  padded.set(samples, padLen);
  for (let i = 0; i < padLen; i += 1) padded[padded.length - 1 - i] = tail;

  filterInPlace(padded, coefficients);
  // Reverse, filter again.
  const reversed = new Float32Array(padded.length);
  for (let i = 0; i < padded.length; i += 1) reversed[i] = padded[padded.length - 1 - i] ?? 0;
  filterInPlace(reversed, coefficients);
  // Reverse back, strip padding.
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) out[i] = reversed[reversed.length - 1 - (i + padLen)] ?? 0;
  return out;
}
