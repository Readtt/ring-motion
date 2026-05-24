import { RingBleClient } from "./ble/ringBle";
import { MotionStats, decodeMotionPacket } from "./ble/motion";
import type { MotionReading } from "./ble/motion";

const BUFFER_SECONDS = 30;
const BUFFER_HZ = 50;
const BUFFER_CAPACITY = BUFFER_SECONDS * BUFFER_HZ;

type ReadingListener = (reading: MotionReading) => void;

class LiveBuffer {
  private readonly buffer: MotionReading[] = [];
  private readonly listeners = new Set<ReadingListener>();

  push(reading: MotionReading): void {
    this.buffer.push(reading);
    if (this.buffer.length > BUFFER_CAPACITY) this.buffer.shift();
    this.listeners.forEach((listener) => listener(reading));
  }

  snapshot(): MotionReading[] {
    return this.buffer.slice();
  }

  since(timestamp: number): MotionReading[] {
    const out: MotionReading[] = [];
    for (let i = this.buffer.length - 1; i >= 0; i -= 1) {
      const reading = this.buffer[i];
      if (!reading) continue;
      if (reading.timestamp < timestamp) break;
      out.unshift(reading);
    }
    return out;
  }

  subscribe(listener: ReadingListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clear(): void {
    this.buffer.length = 0;
  }
}

export const ring = new RingBleClient();
export const motionStats = new MotionStats();
export const liveBuffer = new LiveBuffer();

// Always-on pipeline: decode every BLE notification once at module load and
// feed the global motionStats + liveBuffer. UI tabs subscribe to liveBuffer
// for their own consumption; they must NOT also call decode/push themselves.
ring.onPacket((packet) => {
  const reading = decodeMotionPacket(packet);
  if (!reading) return;
  motionStats.push(reading.timestamp);
  liveBuffer.push(reading);
});

ring.onDisconnect(() => {
  motionStats.reset();
  liveBuffer.clear();
});
