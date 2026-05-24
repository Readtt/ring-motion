import { db, newId, type DetectionEvent } from "../store/db";
import type { DetectionCandidate } from "../ml/recognizer";

type EventListener = (event: DetectionEvent) => void;

class TriggerPipeline {
  private readonly listeners = new Set<EventListener>();
  private audioContext: AudioContext | null = null;

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async fire(candidate: DetectionCandidate): Promise<DetectionEvent> {
    const event: DetectionEvent = {
      id: newId(),
      activityId: candidate.activityId,
      ts: candidate.timestamp,
      score: candidate.score,
      wallTimestamp: Date.now(),
    };
    void db.events.put(event);
    this.playChime(candidate.score);
    this.listeners.forEach((listener) => listener(event));
    return event;
  }

  private playChime(score: number): void {
    try {
      if (!this.audioContext) {
        this.audioContext = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      }
      const ctx = this.audioContext;
      if (ctx.state === "suspended") void ctx.resume();
      const now = ctx.currentTime;
      // Two-tone soft pluck. Pitch shifts up with score so high-confidence
      // detections sound brighter, which is satisfying without being shrill.
      const baseFreq = 660 + Math.round(score * 220);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.5, now + 0.12);
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.25);
    } catch {
      // Audio may be unavailable (no gesture yet, no audio device). Detection still works.
    }
  }
}

export const trigger = new TriggerPipeline();
