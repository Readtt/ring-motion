// Adapted from Nosh118/colmi-ring-tools (MIT). See LICENSES.md.
// Packet layout: 8 bytes starting with 0xA1 0x03. Bytes [2..3]=Y, [4..5]=Z, [6..7]=X.
// Each pair packs a 12-bit signed integer as (hi << 4) | (lo & 0x0f). Scale: g = (raw/2048)*4.

import type { RingPacket } from "./ringBle";

export interface MotionReading {
  timestamp: number;
  x: number;
  y: number;
  z: number;
  mag: number;
}

export interface MotionStatsSnapshot {
  sampleRateHz: number;
  meanIntervalMs: number;
  jitterMs: number;
  packetCount: number;
}

export function int12(value: number): number {
  const clean = value & 0xfff;
  return clean > 2047 ? clean - 4096 : clean;
}

export function rawToG(raw: number): number {
  return (raw / 2048) * 4;
}

export function decodeMotionPacket(packet: RingPacket): MotionReading | null {
  const bytes = packet.bytes;
  if (
    bytes.byteLength < 8 ||
    bytes[0] !== 0xa1 ||
    bytes[1] !== 0x03 ||
    bytes[2] === undefined ||
    bytes[3] === undefined ||
    bytes[4] === undefined ||
    bytes[5] === undefined ||
    bytes[6] === undefined ||
    bytes[7] === undefined
  ) {
    return null;
  }
  const rawY = int12(((bytes[2] << 4) | (bytes[3] & 0x0f)) & 0xfff);
  const rawZ = int12(((bytes[4] << 4) | (bytes[5] & 0x0f)) & 0xfff);
  const rawX = int12(((bytes[6] << 4) | (bytes[7] & 0x0f)) & 0xfff);
  const x = rawToG(rawX);
  const y = rawToG(rawY);
  const z = rawToG(rawZ);
  return {
    timestamp: packet.timestamp,
    x,
    y,
    z,
    mag: Math.sqrt(x * x + y * y + z * z),
  };
}

export class MotionStats {
  private readonly intervals: number[] = [];
  private readonly recentTimestamps: number[] = [];
  private previousTimestamp: number | null = null;
  private packetCount = 0;

  push(timestamp: number): MotionStatsSnapshot {
    if (this.previousTimestamp !== null) {
      const interval = timestamp - this.previousTimestamp;
      if (interval > 0 && interval < 1000) {
        this.intervals.push(interval);
        if (this.intervals.length > 128) this.intervals.shift();
      }
    }
    this.previousTimestamp = timestamp;
    this.packetCount += 1;
    this.recentTimestamps.push(timestamp);
    const cutoff = timestamp - 1000;
    while (this.recentTimestamps.length > 0 && (this.recentTimestamps[0] ?? 0) < cutoff) {
      this.recentTimestamps.shift();
    }
    return this.snapshot();
  }

  snapshot(): MotionStatsSnapshot {
    const sampleRateHz = this.recentTimestamps.length > 1 ? this.recentTimestamps.length : 0;
    if (this.intervals.length === 0) {
      return { sampleRateHz, meanIntervalMs: 0, jitterMs: 0, packetCount: this.packetCount };
    }
    const meanIntervalMs = this.intervals.reduce((sum, value) => sum + value, 0) / this.intervals.length;
    const variance =
      this.intervals.reduce((sum, value) => sum + (value - meanIntervalMs) ** 2, 0) / this.intervals.length;
    return { sampleRateHz, meanIntervalMs, jitterMs: Math.sqrt(variance), packetCount: this.packetCount };
  }

  reset(): void {
    this.intervals.length = 0;
    this.recentTimestamps.length = 0;
    this.previousTimestamp = null;
    this.packetCount = 0;
  }
}
