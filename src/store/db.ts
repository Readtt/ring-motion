import { createStore, del, entries, get, keys, set, type UseStore } from "idb-keyval";

const DB_NAME = "ring-motion";

const activitiesStore: UseStore = createStore(DB_NAME, "activities");
const templatesStore: UseStore = createStore(DB_NAME, "templates");
const eventsStore: UseStore = createStore(DB_NAME, "events");
const settingsStore: UseStore = createStore(DB_NAME, "settings");

export interface Activity {
  id: string;
  name: string;
  createdAt: number;
  // Median template length in samples (post-resample to 50 Hz). Set after first templates land.
  templateLength: number;
  // Accept threshold for the DTW distance. Auto-tuned; surfaced via the sensitivity slider.
  threshold: number;
  // 0..100 slider value the user can adjust. Maps log-scaled around the auto threshold.
  sensitivity: number;
  // Detection enabled for this activity.
  enabled: boolean;
}

export interface Template {
  id: string;
  activityId: string;
  createdAt: number;
  // Length in samples (after resampling to 50 Hz).
  length: number;
  // Per-axis arrays. Magnitude is precomputed once for fast matching.
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  mag: Float32Array;
}

export interface DetectionEvent {
  id: string;
  activityId: string;
  ts: number;
  score: number;
  // Wall-clock at insertion, separate from `ts` (perf.now) so we can show real dates.
  wallTimestamp: number;
}

export type SettingKey = "selectedActivityId" | "detectionEnabled" | "lastDeviceName";

export const db = {
  activities: {
    list: () => entries<string, Activity>(activitiesStore).then((rows) => rows.map(([, v]) => v)),
    get: (id: string) => get<Activity>(id, activitiesStore),
    put: (activity: Activity) => set(activity.id, activity, activitiesStore),
    delete: (id: string) => del(id, activitiesStore),
  },
  templates: {
    listFor: async (activityId: string) => {
      const rows = await entries<string, Template>(templatesStore);
      return rows.map(([, v]) => v).filter((t) => t.activityId === activityId);
    },
    put: (template: Template) => set(template.id, template, templatesStore),
    delete: (id: string) => del(id, templatesStore),
    deleteAllFor: async (activityId: string) => {
      const ids = await keys(templatesStore);
      const rows = await entries<string, Template>(templatesStore);
      const toDelete = rows.filter(([, v]) => v.activityId === activityId).map(([k]) => k);
      await Promise.all(toDelete.map((k) => del(k, templatesStore)));
      return ids.length;
    },
  },
  events: {
    recent: async (limit = 200): Promise<DetectionEvent[]> => {
      const rows = await entries<string, DetectionEvent>(eventsStore);
      return rows
        .map(([, v]) => v)
        .sort((a, b) => b.wallTimestamp - a.wallTimestamp)
        .slice(0, limit);
    },
    put: (event: DetectionEvent) => set(event.id, event, eventsStore),
    clear: async () => {
      const ks = await keys(eventsStore);
      await Promise.all(ks.map((k) => del(k, eventsStore)));
    },
  },
  settings: {
    get: <T>(key: SettingKey) => get<T>(key, settingsStore),
    set: <T>(key: SettingKey, value: T) => set(key, value, settingsStore),
  },
};

export function newId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  // Fallback for environments without crypto.randomUUID (older mobile webviews).
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
