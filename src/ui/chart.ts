import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { MotionReading } from "../ble/motion";

const WINDOW_SECONDS = 8;

export class LiveChart {
  private readonly capacity: number;
  private readonly t: Float64Array;
  private readonly x: Float64Array;
  private readonly y: Float64Array;
  private readonly z: Float64Array;
  private readonly m: Float64Array;
  private head = 0;
  private filled = 0;
  private startedAt = 0;
  private plot: uPlot | null = null;
  private rafScheduled = false;

  constructor(
    private readonly container: HTMLElement,
    sampleRateHz = 50,
  ) {
    this.capacity = WINDOW_SECONDS * sampleRateHz;
    this.t = new Float64Array(this.capacity);
    this.x = new Float64Array(this.capacity);
    this.y = new Float64Array(this.capacity);
    this.z = new Float64Array(this.capacity);
    this.m = new Float64Array(this.capacity);
  }

  mount(): void {
    const opts: uPlot.Options = {
      width: this.container.clientWidth || 800,
      height: 240,
      pxAlign: false,
      cursor: { drag: { x: false, y: false }, points: { show: false } },
      legend: { show: true, live: true },
      scales: {
        x: { time: false },
        y: { auto: true },
      },
      axes: [
        {
          stroke: "#8b98a8",
          grid: { stroke: "#1f2a3a", width: 1 },
          ticks: { show: false },
          values: (_self, ticks) => ticks.map((tick) => `${tick.toFixed(1)}s`),
        },
        {
          stroke: "#8b98a8",
          grid: { stroke: "#1f2a3a", width: 1 },
          values: (_self, ticks) => ticks.map((tick) => `${tick.toFixed(1)}g`),
        },
      ],
      series: [
        { label: "t" },
        { label: "x", stroke: "#f87171", width: 1.2 },
        { label: "y", stroke: "#4ade80", width: 1.2 },
        { label: "z", stroke: "#7df9ff", width: 1.2 },
        { label: "|a|", stroke: "#fbbf24", width: 1.6 },
      ],
    };
    this.plot = new uPlot(opts, this.toSeries(), this.container);
    window.addEventListener("resize", this.handleResize);
  }

  destroy(): void {
    window.removeEventListener("resize", this.handleResize);
    this.plot?.destroy();
    this.plot = null;
  }

  push(reading: MotionReading): void {
    if (this.filled === 0) this.startedAt = reading.timestamp;
    const idx = this.head;
    this.t[idx] = (reading.timestamp - this.startedAt) / 1000;
    this.x[idx] = reading.x;
    this.y[idx] = reading.y;
    this.z[idx] = reading.z;
    this.m[idx] = reading.mag;
    this.head = (this.head + 1) % this.capacity;
    if (this.filled < this.capacity) this.filled += 1;
    this.scheduleDraw();
  }

  clear(): void {
    this.head = 0;
    this.filled = 0;
    this.startedAt = 0;
    if (this.plot) this.plot.setData(this.toSeries());
  }

  private scheduleDraw(): void {
    if (this.rafScheduled || !this.plot) return;
    this.rafScheduled = true;
    requestAnimationFrame(() => {
      this.rafScheduled = false;
      this.plot?.setData(this.toSeries());
    });
  }

  private toSeries(): uPlot.AlignedData {
    if (this.filled === 0) {
      return [new Float64Array(), new Float64Array(), new Float64Array(), new Float64Array(), new Float64Array()];
    }
    if (this.filled < this.capacity) {
      // Buffer not full yet; data is contiguous from index 0..head.
      return [
        this.t.subarray(0, this.head),
        this.x.subarray(0, this.head),
        this.y.subarray(0, this.head),
        this.z.subarray(0, this.head),
        this.m.subarray(0, this.head),
      ];
    }
    // Buffer full; unroll the ring so the chart reads left-to-right in time.
    return [
      unroll(this.t, this.head),
      unroll(this.x, this.head),
      unroll(this.y, this.head),
      unroll(this.z, this.head),
      unroll(this.m, this.head),
    ];
  }

  private readonly handleResize = () => {
    if (!this.plot) return;
    this.plot.setSize({ width: this.container.clientWidth || 800, height: 240 });
  };
}

function unroll(buffer: Float64Array, head: number): Float64Array {
  const out = new Float64Array(buffer.length);
  out.set(buffer.subarray(head), 0);
  out.set(buffer.subarray(0, head), buffer.length - head);
  return out;
}
