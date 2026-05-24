import { describe, expect, it } from "vitest";
import { computeEnvelope, dtwBanded, dtwBandedMD, dtwBrute, lbKeogh } from "./dtw";

function ramp(length: number, start = 0, step = 1): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) out[i] = start + step * i;
  return out;
}

function sine(length: number, periods: number, phase = 0): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) out[i] = Math.sin(((2 * Math.PI * periods * i) / (length - 1)) + phase);
  return out;
}

describe("dtwBanded matches dtwBrute for full bandwidth", () => {
  it("identical sequences cost zero", () => {
    const a = ramp(20);
    expect(dtwBrute(a, a)).toBe(0);
    expect(dtwBanded(a, a, a.length - 1)).toBe(0);
  });

  it("banded(radius=n-1) matches brute on random short signals", () => {
    const a = sine(32, 2);
    const b = sine(32, 2, 0.2);
    const brute = dtwBrute(a, b);
    const banded = dtwBanded(a, b, a.length - 1);
    expect(banded).toBeCloseTo(brute, 3);
  });
});

describe("dtwBanded with narrow band", () => {
  it("returns a value greater-or-equal to the brute solution", () => {
    const a = sine(40, 3);
    const b = sine(40, 3, 0.3);
    const banded = dtwBanded(a, b, 4);
    const brute = dtwBrute(a, b);
    expect(banded).toBeGreaterThanOrEqual(brute - 1e-4);
  });
});

describe("dtwBanded early abandon", () => {
  it("returns Infinity when the ceiling is too tight", () => {
    const a = sine(40, 2);
    const b = sine(40, 5);
    const tight = dtwBanded(a, b, 4, 0.001);
    expect(tight).toBe(Infinity);
  });

  it("returns a finite cost when the ceiling is generous", () => {
    const a = sine(40, 2);
    const b = sine(40, 2, 0.1);
    expect(Number.isFinite(dtwBanded(a, b, 4, 1000))).toBe(true);
  });
});

describe("dtwBandedMD", () => {
  it("two-channel identical signals yield zero", () => {
    const a = sine(30, 2);
    const b = ramp(30);
    expect(dtwBandedMD([a, b], [a, b], 3)).toBe(0);
  });

  it("sum-of-channels matches single-channel DTW when channels are independent", () => {
    const a = sine(24, 2);
    const c = sine(24, 2, 0.4);
    const single = dtwBanded(a, c, a.length - 1);
    // Two identical channels means the path is the same and cost doubles.
    const multi = dtwBandedMD([a, a], [c, c], a.length - 1);
    expect(multi).toBeCloseTo(2 * single, 3);
  });
});

describe("LB_Keogh", () => {
  it("is a valid lower bound on banded DTW", () => {
    const a = sine(40, 2);
    const b = sine(40, 2, 0.25);
    const radius = 4;
    const envelope = computeEnvelope(b, radius);
    const lb = lbKeogh(a, envelope);
    const dtw = dtwBanded(a, b, radius);
    expect(lb).toBeLessThanOrEqual(dtw + 1e-4);
  });

  it("yields zero when the query fits entirely within the envelope", () => {
    const b = sine(20, 1);
    const envelope = computeEnvelope(b, 5);
    expect(lbKeogh(b, envelope)).toBe(0);
  });

  it("yields a nonzero bound when the query escapes the envelope", () => {
    const b = sine(20, 1);
    const envelope = computeEnvelope(b, 1);
    const a = new Float32Array(20);
    for (let i = 0; i < 20; i += 1) a[i] = 5;
    expect(lbKeogh(a, envelope)).toBeGreaterThan(0);
  });
});
