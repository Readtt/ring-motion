import { describe, expect, it } from "vitest";
import { resampleUniform } from "./resample";
import { designLowPass, filterInPlace, filtFilt } from "./filter";
import { magnitude, jerk } from "./features";
import { resampleToLength, zScore } from "./normalize";
import type { MotionReading } from "../ble/motion";

function makeReading(ts: number, x: number, y: number, z: number): MotionReading {
  return { timestamp: ts, x, y, z, mag: Math.sqrt(x * x + y * y + z * z) };
}

describe("resampleUniform", () => {
  it("upsamples an irregular stream to a uniform 50 Hz grid", () => {
    const readings: MotionReading[] = [
      makeReading(0, 0, 0, 1),
      makeReading(22, 0, 0, 1),
      makeReading(41, 0, 0, 1),
      makeReading(63, 0, 0, 1),
      makeReading(80, 0, 0, 1),
    ];
    const result = resampleUniform(readings, 50);
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.dtMs).toBeCloseTo(20, 2);
    expect(result.length).toBe(Math.floor(80 / 20) + 1);
    for (let i = 0; i < result.z.length; i += 1) expect(result.z[i]).toBeCloseTo(1, 3);
  });

  it("rejects streams with gaps exceeding the threshold", () => {
    const readings: MotionReading[] = [makeReading(0, 0, 0, 1), makeReading(500, 0, 0, 1)];
    expect(resampleUniform(readings, 50, 200)).toBeNull();
  });

  it("returns null for fewer than 2 samples", () => {
    expect(resampleUniform([], 50)).toBeNull();
    expect(resampleUniform([makeReading(0, 0, 0, 1)], 50)).toBeNull();
  });
});

describe("designLowPass + filterInPlace", () => {
  it("attenuates a high-frequency tone more than a low-frequency one", () => {
    const fs = 50;
    const coefficients = designLowPass(8, fs);
    const length = 256;

    const low = new Float32Array(length);
    const high = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
      low[i] = Math.sin((2 * Math.PI * 2 * i) / fs); // 2 Hz - well below cutoff
      high[i] = Math.sin((2 * Math.PI * 20 * i) / fs); // 20 Hz - well above cutoff
    }

    filterInPlace(low, coefficients);
    filterInPlace(high, coefficients);

    const energy = (samples: Float32Array, start: number) => {
      let sum = 0;
      for (let i = start; i < samples.length; i += 1) sum += (samples[i] ?? 0) ** 2;
      return sum;
    };
    // Skip the settling region (first 32 samples) when measuring energy.
    const lowEnergy = energy(low, 32);
    const highEnergy = energy(high, 32);
    expect(lowEnergy).toBeGreaterThan(highEnergy * 10);
  });
});

describe("filtFilt", () => {
  it("preserves total length and yields zero net phase shift on a clean tone", () => {
    const fs = 50;
    const coefficients = designLowPass(8, fs);
    const length = 200;
    const input = new Float32Array(length);
    for (let i = 0; i < length; i += 1) input[i] = Math.sin((2 * Math.PI * 3 * i) / fs);
    const output = filtFilt(input, coefficients);
    expect(output.length).toBe(input.length);

    // After settling, the peak indices should align within ~1 sample.
    const peak = (samples: Float32Array, start: number) => {
      let bestIdx = start;
      let bestVal = -Infinity;
      for (let i = start; i < Math.min(start + 30, samples.length); i += 1) {
        if ((samples[i] ?? 0) > bestVal) {
          bestVal = samples[i] ?? 0;
          bestIdx = i;
        }
      }
      return bestIdx;
    };
    expect(Math.abs(peak(input, 50) - peak(output, 50))).toBeLessThanOrEqual(1);
  });
});

describe("magnitude + jerk", () => {
  it("computes Euclidean magnitude per sample", () => {
    const x = new Float32Array([3, 0, 0]);
    const y = new Float32Array([4, 0, 0]);
    const z = new Float32Array([0, 0, 5]);
    const m = magnitude(x, y, z);
    expect(m[0]).toBeCloseTo(5, 5);
    expect(m[1]).toBeCloseTo(0, 5);
    expect(m[2]).toBeCloseTo(5, 5);
  });

  it("computes jerk as finite difference scaled by dt", () => {
    const mag = new Float32Array([1, 2, 3]);
    const j = jerk(mag, 100); // 100 ms = 0.1 s, so each step rise of 1 -> jerk of 10
    expect(j[1]).toBeCloseTo(10, 4);
    expect(j[2]).toBeCloseTo(10, 4);
  });
});

describe("resampleToLength + zScore", () => {
  it("stretches and shrinks a linear ramp exactly (interpolation invariant)", () => {
    const a = new Float32Array(10);
    for (let i = 0; i < 10; i += 1) a[i] = i * 0.7 + 1.1;
    const up = resampleToLength(a, 30);
    const down = resampleToLength(up, 10);
    for (let i = 0; i < 10; i += 1) expect(down[i]).toBeCloseTo(a[i] ?? 0, 4);
  });

  it("preserves overall shape of a sine after upsample / downsample roundtrip", () => {
    const a = new Float32Array(10);
    for (let i = 0; i < 10; i += 1) a[i] = Math.sin((i / 9) * Math.PI);
    const round = resampleToLength(resampleToLength(a, 30), 10);
    // Per-sample error is bounded by ~1% on a smooth curve.
    for (let i = 0; i < 10; i += 1) expect(Math.abs((round[i] ?? 0) - (a[i] ?? 0))).toBeLessThan(0.015);
  });

  it("z-score has mean ~0 and std ~1", () => {
    const a = new Float32Array([1, 2, 3, 4, 5, 6]);
    const z = zScore(a);
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < z.length; i += 1) {
      sum += z[i] ?? 0;
      sq += (z[i] ?? 0) ** 2;
    }
    const mean = sum / z.length;
    const std = Math.sqrt(sq / z.length - mean * mean);
    expect(Math.abs(mean)).toBeLessThan(1e-5);
    expect(std).toBeCloseTo(1, 3);
  });

  it("z-score handles flat input without NaN", () => {
    const flat = new Float32Array([7, 7, 7, 7]);
    const z = zScore(flat);
    for (let i = 0; i < z.length; i += 1) expect(Number.isFinite(z[i] ?? 0)).toBe(true);
  });
});
