import { describe, expect, it } from "vitest";
import { boxcarSmooth, channelVariance, findMotionEvent } from "./segmenter";

function still(length: number, g = 1): { x: Float32Array; y: Float32Array; z: Float32Array } {
  const x = new Float32Array(length);
  const y = new Float32Array(length);
  const z = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    x[i] = 0.001 * Math.sin(i); // tiny noise to be realistic
    y[i] = 0.001 * Math.cos(i);
    z[i] = g + 0.001 * Math.sin(i * 0.3);
  }
  return { x, y, z };
}

function withFlick(length: number, flickStart: number, flickEnd: number, amplitude: number): {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
} {
  const base = still(length);
  // Inject a fast oscillation in the flick window.
  for (let i = flickStart; i < flickEnd; i += 1) {
    const t = (i - flickStart) / Math.max(1, flickEnd - flickStart);
    base.x[i] = (base.x[i] ?? 0) + amplitude * Math.sin(t * Math.PI * 4);
    base.y[i] = (base.y[i] ?? 0) + amplitude * Math.cos(t * Math.PI * 4);
    base.z[i] = (base.z[i] ?? 0) + amplitude * 0.5 * Math.sin(t * Math.PI * 6);
  }
  return base;
}

describe("findMotionEvent", () => {
  it("returns null for a completely still recording", () => {
    const { x, y, z } = still(150);
    expect(findMotionEvent(x, y, z, 20)).toBeNull();
  });

  it("locates a flick in the middle of a still recording", () => {
    // 3-second recording at 50 Hz = 150 samples. Flick from sample 60 to 80.
    const { x, y, z } = withFlick(150, 60, 80, 1.2);
    const event = findMotionEvent(x, y, z, 20);
    expect(event).not.toBeNull();
    if (!event) return;
    // The flick centre is around sample 70; with 100ms padding (5 samples)
    // we should bracket the flick.
    expect(event.startIdx).toBeLessThan(60);
    expect(event.endIdx).toBeGreaterThan(80);
    // Padding shouldn't be unbounded — much less than the full recording.
    expect(event.endIdx - event.startIdx).toBeLessThan(80);
  });

  it("trims aggressively — a 3 s recording of a 400 ms flick yields a sub-second event", () => {
    const { x, y, z } = withFlick(150, 70, 90, 1.5);
    const event = findMotionEvent(x, y, z, 20);
    expect(event).not.toBeNull();
    if (!event) return;
    expect(event.durationMs).toBeLessThan(1000);
  });

  it("respects minPeakJerk — sub-threshold motion returns null", () => {
    const { x, y, z } = withFlick(150, 60, 80, 0.005); // tiny amplitude -> tiny jerk
    expect(findMotionEvent(x, y, z, 20, { minPeakJerk: 5 })).toBeNull();
  });
});

describe("boxcarSmooth", () => {
  it("preserves length and reduces peak amplitude of an impulse", () => {
    const input = new Float32Array(20);
    input[10] = 10;
    const out = boxcarSmooth(input, 5);
    expect(out.length).toBe(input.length);
    expect(out[10] ?? 0).toBeLessThan(input[10] ?? 0);
    // Energy is preserved (no boundary loss for a central impulse).
    let totalIn = 0;
    let totalOut = 0;
    for (let i = 0; i < input.length; i += 1) {
      totalIn += input[i] ?? 0;
      totalOut += out[i] ?? 0;
    }
    expect(totalOut).toBeCloseTo(totalIn, 4);
  });
});

describe("channelVariance", () => {
  it("is near zero for a flat signal", () => {
    const flat = new Float32Array([1, 1, 1, 1, 1]);
    expect(channelVariance(flat)).toBeCloseTo(0, 8);
  });
  it("matches the textbook variance on a known sequence", () => {
    const a = new Float32Array([1, 2, 3, 4, 5]);
    // mean=3, variance = (4+1+0+1+4)/5 = 2
    expect(channelVariance(a)).toBeCloseTo(2, 5);
  });
});
