import { fetchJSON } from "./client";
import type { CollectorHealth, SinkHealth } from "@/types/event";
import type { CollectorSchema } from "@/types/cortex";

export async function getCollectorHealth(signal?: AbortSignal): Promise<CollectorHealth> {
  return fetchJSON<CollectorHealth>("/status", signal ? { signal } : undefined);
}

export async function getCollectorVersion(signal?: AbortSignal): Promise<{ version: string; build: string }> {
  return fetchJSON<{ version: string; build: string }>("/version", signal ? { signal } : undefined);
}

export async function getCollectorReady(signal?: AbortSignal): Promise<{ ready: boolean }> {
  return fetchJSON<{ ready: boolean }>("/ready", signal ? { signal } : undefined);
}

export async function getCollectorSchema(signal?: AbortSignal): Promise<CollectorSchema> {
  return fetchJSON<CollectorSchema>("/schema", signal ? { signal } : undefined);
}

export async function getCollectorSinks(signal?: AbortSignal): Promise<{ sinks: SinkHealth[] }> {
  return fetchJSON<{ sinks: SinkHealth[] }>("/sinks", signal ? { signal } : undefined);
}
