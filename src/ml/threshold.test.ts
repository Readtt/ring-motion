import { describe, expect, it } from "vitest";
import { estimateThreshold, intraClassDistances, percentile, sensitivityMultiplier } from "./threshold";
import type { Template } from "../store/db";

function syntheticTemplate(id: string, activityId: string, length: number, phase = 0): Template {
  const x = new Float32Array(length);
  const y = new Float32Array(length);
  const z = new Float32Array(length);
  const mag = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const t = (i / (length - 1)) * Math.PI * 2;
    x[i] = Math.sin(t + phase);
    y[i] = Math.cos(t + phase);
    z[i] = Math.sin(t * 2 + phase);
    mag[i] = Math.sqrt((x[i] ?? 0) ** 2 + (y[i] ?? 0) ** 2 + (z[i] ?? 0) ** 2);
  }
  return { id, activityId, createdAt: 0, length, x, y, z, mag };
}

describe("intraClassDistances + percentile", () => {
  it("returns empty for fewer than 2 templates", () => {
    expect(intraClassDistances([])).toEqual([]);
    expect(intraClassDistances([syntheticTemplate("t1", "a", 30, 0)])).toEqual([]);
  });

  it("counts C(n,2) distances and they're all finite", () => {
    const templates = [
      syntheticTemplate("t1", "a", 30, 0),
      syntheticTemplate("t2", "a", 30, 0.1),
      syntheticTemplate("t3", "a", 30, -0.1),
    ];
    const distances = intraClassDistances(templates);
    expect(distances).toHaveLength(3);
    distances.forEach((d) => expect(Number.isFinite(d)).toBe(true));
  });

  it("p75 falls between min and max", () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const p = percentile(values, 0.75);
    expect(p).toBeGreaterThanOrEqual(7);
    expect(p).toBeLessThanOrEqual(8);
  });
});

describe("estimateThreshold", () => {
  it("single-template fallback returns a finite threshold based on magnitude energy", () => {
    const t = syntheticTemplate("t1", "a", 30);
    const estimate = estimateThreshold([t]);
    expect(Number.isFinite(estimate.threshold)).toBe(true);
    expect(estimate.threshold).toBeGreaterThan(0);
  });

  it("multi-template threshold = p75 * slack", () => {
    const templates = [
      syntheticTemplate("t1", "a", 30, 0),
      syntheticTemplate("t2", "a", 30, 0.1),
      syntheticTemplate("t3", "a", 30, -0.1),
    ];
    const estimate = estimateThreshold(templates, 1.5);
    expect(estimate.templateCount).toBe(3);
    expect(estimate.threshold).toBeCloseTo(estimate.intraP75 * 1.5, 4);
  });
});

describe("sensitivityMultiplier", () => {
  it("returns 1 at the neutral midpoint", () => {
    expect(sensitivityMultiplier(50)).toBeCloseTo(1, 5);
  });
  it("returns ~0.25 at the strict end and ~4 at the loose end", () => {
    expect(sensitivityMultiplier(0)).toBeCloseTo(0.25, 2);
    expect(sensitivityMultiplier(100)).toBeCloseTo(4, 2);
  });
  it("monotonically increases", () => {
    let prev = -Infinity;
    for (let s = 0; s <= 100; s += 10) {
      const v = sensitivityMultiplier(s);
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
  });
});
