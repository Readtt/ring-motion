/**
 * Dynamic Time Warping for activity recognition.
 *
 * The recognizer length-normalizes every window to the template length before
 * matching, so all paths in this module assume a.length === b.length. That lets
 * us use a clean diagonal Sakoe-Chiba band and skip the rectangular bookkeeping.
 *
 * Costs are squared Euclidean per pair; we never take the sqrt because we only
 * compare distances to thresholds — preserving the squared metric saves CPU
 * and keeps everything in Float32 territory.
 */

export interface Envelope {
  upper: Float32Array;
  lower: Float32Array;
}

/**
 * Reference brute-force DTW. O(n*m). Used only by tests.
 */
export function dtwBrute(a: Float32Array, b: Float32Array): number {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return Infinity;
  const dp = new Float64Array(n * m);
  const sq = (i: number, j: number) => {
    const d = (a[i] ?? 0) - (b[j] ?? 0);
    return d * d;
  };
  dp[0] = sq(0, 0);
  for (let j = 1; j < m; j += 1) dp[j] = (dp[j - 1] ?? 0) + sq(0, j);
  for (let i = 1; i < n; i += 1) {
    dp[i * m] = (dp[(i - 1) * m] ?? 0) + sq(i, 0);
    for (let j = 1; j < m; j += 1) {
      const best = Math.min(
        dp[(i - 1) * m + j] ?? 0,
        dp[i * m + (j - 1)] ?? 0,
        dp[(i - 1) * m + (j - 1)] ?? 0,
      );
      dp[i * m + j] = best + sq(i, j);
    }
  }
  return dp[n * m - 1] ?? Infinity;
}

/**
 * Banded equal-length DTW with optional early abandoning.
 *
 * @param a query series (length n)
 * @param b candidate series (length n)
 * @param radius Sakoe-Chiba band radius (cells either side of the diagonal)
 * @param ceiling early-abandon threshold; returns Infinity when any row min exceeds it
 */
export function dtwBanded(
  a: Float32Array,
  b: Float32Array,
  radius: number,
  ceiling = Infinity,
): number {
  const n = a.length;
  if (n === 0 || b.length !== n) return Infinity;
  const r = Math.max(1, Math.min(n - 1, radius));

  // Two-row rolling buffer; columns track the band centered on diagonal.
  let prev = new Float64Array(n);
  let curr = new Float64Array(n);
  prev.fill(Infinity);
  curr.fill(Infinity);

  // Initialize i=0 row across [0..r].
  const d00 = ((a[0] ?? 0) - (b[0] ?? 0)) ** 2;
  prev[0] = d00;
  for (let j = 1; j <= r && j < n; j += 1) {
    const d = (a[0] ?? 0) - (b[j] ?? 0);
    prev[j] = (prev[j - 1] ?? Infinity) + d * d;
  }

  for (let i = 1; i < n; i += 1) {
    const jStart = Math.max(0, i - r);
    const jEnd = Math.min(n - 1, i + r);
    // Cells just outside this row's band must be Infinity for the min() to work.
    if (jStart > 0) curr[jStart - 1] = Infinity;
    curr[jEnd < n - 1 ? jEnd + 1 : jEnd] = jEnd < n - 1 ? Infinity : curr[jEnd] ?? Infinity;

    let rowMin = Infinity;
    for (let j = jStart; j <= jEnd; j += 1) {
      const da = a[i] ?? 0;
      const db = b[j] ?? 0;
      const cost = (da - db) * (da - db);
      const left = j > jStart ? curr[j - 1] ?? Infinity : Infinity;
      const up = prev[j] ?? Infinity;
      const diag = j > 0 ? prev[j - 1] ?? Infinity : Infinity;
      const best = Math.min(left, up, diag);
      const value = best + cost;
      curr[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > ceiling) return Infinity;
    // Swap.
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(Infinity);
  }
  return prev[n - 1] ?? Infinity;
}

/**
 * Multivariate banded DTW. All channel arrays must share the same length n.
 * Per-cell cost is the sum across channels of squared differences (a.k.a.
 * dependent DTW — channels share a warping path, which is what we want for
 * synchronized accelerometer axes).
 */
export function dtwBandedMD(
  channelsA: readonly Float32Array[],
  channelsB: readonly Float32Array[],
  radius: number,
  ceiling = Infinity,
): number {
  if (channelsA.length === 0 || channelsA.length !== channelsB.length) return Infinity;
  const head = channelsA[0];
  if (!head) return Infinity;
  const n = head.length;
  for (const ch of channelsA) if (ch.length !== n) return Infinity;
  for (const ch of channelsB) if (ch.length !== n) return Infinity;
  const r = Math.max(1, Math.min(n - 1, radius));
  const channels = channelsA.length;

  const localCost = (i: number, j: number): number => {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) {
      const av = channelsA[c]?.[i] ?? 0;
      const bv = channelsB[c]?.[j] ?? 0;
      const d = av - bv;
      sum += d * d;
    }
    return sum;
  };

  let prev = new Float64Array(n);
  let curr = new Float64Array(n);
  prev.fill(Infinity);
  curr.fill(Infinity);
  prev[0] = localCost(0, 0);
  for (let j = 1; j <= r && j < n; j += 1) prev[j] = (prev[j - 1] ?? Infinity) + localCost(0, j);

  for (let i = 1; i < n; i += 1) {
    const jStart = Math.max(0, i - r);
    const jEnd = Math.min(n - 1, i + r);
    let rowMin = Infinity;
    for (let j = jStart; j <= jEnd; j += 1) {
      const left = j > jStart ? curr[j - 1] ?? Infinity : Infinity;
      const up = prev[j] ?? Infinity;
      const diag = j > 0 ? prev[j - 1] ?? Infinity : Infinity;
      const best = Math.min(left, up, diag);
      const value = best + localCost(i, j);
      curr[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > ceiling) return Infinity;
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(Infinity);
  }
  return prev[n - 1] ?? Infinity;
}

/**
 * Pre-computes the sliding-max and sliding-min envelope used by LB_Keogh.
 * Stores them as Float32Array so they live alongside templates in IndexedDB.
 */
export function computeEnvelope(series: Float32Array, radius: number): Envelope {
  const n = series.length;
  const r = Math.max(0, Math.min(n - 1, radius));
  const upper = new Float32Array(n);
  const lower = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const lo = Math.max(0, i - r);
    const hi = Math.min(n - 1, i + r);
    let max = -Infinity;
    let min = Infinity;
    for (let k = lo; k <= hi; k += 1) {
      const v = series[k] ?? 0;
      if (v > max) max = v;
      if (v < min) min = v;
    }
    upper[i] = max;
    lower[i] = min;
  }
  return { upper, lower };
}

/**
 * LB_Keogh lower bound. Valid only when both series are the same length
 * (which we enforce via resampleToLength upstream) and use the same warping
 * radius as the envelope.
 */
export function lbKeogh(query: Float32Array, envelope: Envelope): number {
  const n = Math.min(query.length, envelope.upper.length, envelope.lower.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const q = query[i] ?? 0;
    const u = envelope.upper[i] ?? 0;
    const l = envelope.lower[i] ?? 0;
    if (q > u) {
      const d = q - u;
      sum += d * d;
    } else if (q < l) {
      const d = q - l;
      sum += d * d;
    }
  }
  return sum;
}
