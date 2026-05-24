# How ring-motion recognizes activities

`ring-motion` is a few-shot activity recognizer: you record an activity 1–30
times, and from that moment the app can detect it live. The algorithm is
intentionally simple — no neural network, no training step, no GPU. The
hardware budget is just a finger ring streaming an accelerometer at 50 Hz, so
the recognition pipeline runs entirely in the browser and finishes a single
inference tick in well under 5 ms.

This document explains what it does end-to-end and how to tune it when
detection isn't behaving the way you want.

## The pipeline at a glance

```
50 Hz accelerometer  ─►  decode  ─►  ring buffer (last 30 s)
                                                │
                                                ▼
                            ┌───────────────────────────────────┐
                            │  inference loop @ 4 Hz when armed │
                            └───────────────────────────────────┘
                                                │
                                                ▼
   for each activity:        ┌───────────────────────────────────┐
                             │  3 candidate windows (0.8/1/1.2x) │
                             ▼                                   │
            ┌─────────────────────────────┐                      │
            │ resample → low-pass → norm. │                      │
            └─────────────────────────────┘                      │
                             │                                   │
                             ▼                                   │
            ┌─────────────────────────────┐                      │
            │ LB_Keogh on mag (cheap)     │ ← skips most templates│
            └─────────────────────────────┘                      │
                             │                                   │
                             ▼                                   │
            ┌─────────────────────────────┐                      │
            │ banded DTW on mag (filter)  │                      │
            └─────────────────────────────┘                      │
                             │                                   │
                             ▼                                   │
            ┌─────────────────────────────┐                      │
            │ multivariate banded DTW     │ ← only for survivors │
            └─────────────────────────────┘                      │
                             │                                   │
                             ▼                                   │
            ┌─────────────────────────────┐                      │
            │ compare to threshold        │                      │
            └─────────────────────────────┘                      │
                             │                                   │
                             ▼                                   │
            ┌─────────────────────────────┐                      │
            │ NMS / refractory period     │ ◄────────────────────┘
            └─────────────────────────────┘
                             │
                             ▼
                       fire trigger
```

## Why DTW, not a neural net

For 1–30 samples per class, deep learning overfits before it learns. The
algorithm that has been the bread-and-butter of low-sample, time-series
recognition for the last twenty years is **Dynamic Time Warping**: align two
sequences along an optimal time-warped path and report the cumulative
squared distance.

DTW has three properties that matter here:

1. **No training step.** The template *is* the model. Add a sample, you have
   a slightly better model immediately.
2. **Robust to speed.** Two recordings of the same gesture, one performed
   30% slower, will still align cleanly. A naive nearest-neighbor with
   Euclidean distance would call them different signals.
3. **Interpretable.** The path you get out tells you which moment of the
   query matches which moment of the template. That's gold for debugging
   "why didn't this trigger?".

The price is computational: vanilla DTW is O(n·m). We make this fast in two
standard ways below.

## Pre-processing each window

When a template is recorded *or* an inference window is examined, the raw
samples go through:

1. **Resample to uniform 50 Hz** (`src/signal/resample.ts`). BLE delivery
   jitters; we want a clean grid for both training and matching. Gaps over
   500 ms cause the window to be rejected — better no answer than a bad one.
2. **Zero-phase Butterworth low-pass at 10 Hz** (`src/signal/filter.ts`). A
   forward-backward filtered 2nd-order biquad kills sensor noise without
   phase-distorting the signal, which would smear DTW alignment.
3. **Auto-trim to the motion event** (`src/signal/segmenter.ts`). Computes
   3D jerk (Euclidean speed of the acceleration vector's tip), smooths it,
   and trims the recording to the contiguous active region where smoothed
   jerk exceeds 15% of its peak. Without this step, a 3 s recording of a
   300 ms flick wastes 90% of the template on still gravity vector, and
   matching that template against any still live window finds a near-zero
   distance and fires a false positive. **This is the single biggest
   reliability lever in the system.**
4. **Length-normalize** to the template length so matching is apples-to-apples
   (`src/signal/normalize.ts → resampleToLength`).
5. **Z-score per channel** so amplitude differences (a brisker swing of the
   hand vs. a lazy one) don't dominate the distance.

Both templates and live windows are processed identically. A live window that
contains no detectable motion is dropped without scoring.

## The energy gate

Before *any* template matching at inference time, the recognizer checks the
variance of the magnitude channel over the last 250 ms. If the ring is
essentially still (variance below ~0.003 g²), recognition is skipped entirely
for that tick. This is double-protection against still-window false positives
that complements the template trimming above.

## The fast path: LB_Keogh + magnitude + multivariate

For each scoring tick (4 Hz), the recognizer goes template by template:

1. **LB_Keogh lower bound** (`src/ml/dtw.ts → lbKeogh`). A precomputed
   sliding-max / sliding-min envelope around the template lets us compute a
   cheap O(n) lower bound on the DTW distance. If the lower bound already
   exceeds the current best (or the threshold), we skip the full DP. In
   practice this prunes ~80–95% of comparisons.
2. **Magnitude-only banded DTW**. Magnitude (|a| = √(x²+y²+z²)) is naturally
   rotation-invariant — your finger can roll under the ring and magnitude
   stays the same. We run a fast 1D DTW on this channel first.
3. **Multivariate banded DTW**. For the small set of templates that survive
   the first two filters, we run a dependent-path multivariate DTW across
   all four channels (x, y, z, mag) to confirm. Shared warping across
   channels matters: it tells us that *the same moment* in time aligns
   across all axes.

The Sakoe-Chiba band radius is 20% of the template length. Trimmed templates
are short (often 10-30 samples), and a tighter band would over-constrain DTW's
ability to absorb the small speed differences between recording and live
execution.

## The threshold

After you record N reps, `estimateThreshold` computes the pairwise DTW
distance between every pair of same-class templates and takes
`p75(distances) * 1.5` as the default accept threshold. The intuition:
"new instances should be at most a hair noisier than what I already
recorded."

For single-sample activities (N=1) we have no intra-class distance, so we
fall back to a threshold proportional to the template's own magnitude
self-energy. Detection is still possible but expect to tune the slider.

The **sensitivity slider** maps log-linearly onto a 0.25x..4x multiplier of
this threshold:

- 0 = very strict (multiplier 0.25)
- 50 = neutral (multiplier 1.0, the auto-tuned value)
- 100 = very loose (multiplier 4.0)

## NMS and refractory

Detection during a sliding window inevitably wants to fire several times for
the same instance — three adjacent windows all see the same gesture. We
suppress this two ways:

- **Refractory period** of `0.5 × templateLength × sample_period` (capped
  to [400, 1500] ms). For a 1 s gesture, that's 500 ms between fires.
- **Per-activity timing**: the recognizer tracks each activity's
  `lastFiredAt` independently, so distinct activities don't suppress each
  other.

## The arming guard

Detection only runs while the inference loop has observed *sustained* ≥40 Hz
from the ring for at least 2 s. If the BLE stream is dropping samples or
the ring is disconnected, we don't run the recognizer — better silence than
flooding the log with noise.

The pill at the top of the Live tab tells you the arming state:

- **idle** — Detecting toggle is off.
- **no ring** — Detecting on, but the ring isn't paired.
- **low rate** — Hz is below 40, with current rate displayed.
- **arming…** — Hz is good, waiting out the 2 s gate.
- **armed** — recognizer is running.

## Latency

End-to-end latency from finishing a gesture to the chime is:

- BLE delivery: ~50 ms inherent
- Energy gate + DTW scoring tick: every 50 ms (20 Hz inference cadence)
- DTW itself on trimmed templates: <2 ms

Worst-case latency from gesture completion to chime is ~150 ms. Below the
human "instantaneous" threshold of ~200 ms.

## Tuning checklist when detection isn't behaving

| Symptom | What to try |
|---|---|
| No detections at all | Check arming pill is **armed**. Confirm activity has ≥3 samples and is enabled. Raise sensitivity slider toward 100. |
| Too many false positives in idle | Lower sensitivity (toward 0). Record more samples — variance helps. Pick a more distinctive gesture. |
| Misses during slow execution | Add a slow rep as a new template. The band can stretch by 10% but 50% will miss. |
| Misses depending on ring rotation | Magnitude-first matching already minimizes this; if you still see it, record samples with the ring in multiple rotations. |
| Fires multiple times per gesture | Increase template length (record slower, longer reps). Refractory currently maxes at 1.5 s — for longer activities like rakaat, that needs lifting. |

| Trim feedback shows "no motion detected" | The gesture's peak jerk is below 3 g/s. Make it more pronounced, or lower `minPeakJerk` in `src/signal/segmenter.ts`. |
| Trim feedback shows a huge trimmed region | The gesture is being captured as continuous motion. That's actually fine — you'll just have a longer template. Recording a more discrete gesture (clearly start → do → stop) trims tighter. |

## Future enhancements

See the *Future enhancements* section of the project plan for the roadmap
beyond the POC: phase-decomposition detection for periodic multi-phase
activities, learned 1D-CNN embeddings, webhook triggers, on-device transfer
learning, and so on.

The next reliability escalation, if needed, is **SPRING-style online
subsequence DTW** (Sakurai et al, ICDE 2007). Instead of evaluating
fixed-size windows on a timer, SPRING updates the DP column on every new
sample and fires the moment a subsequence beats threshold. Drops latency to
the BLE delivery floor (~50 ms) and eliminates the windowing entirely.
Worth ~2 days of refactor; only justified if the current pipeline misses
its precision target.
