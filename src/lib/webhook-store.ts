import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export interface WebhookEventRecord {
  key: string;
  type: string;
  userId: string;
  workoutId: string;
  receivedAt: string;
  status: "queued";
}

const memory = new Set<string>();
const filePath = path.join(process.cwd(), ".nextrep-webhook-events.json");

async function loadFileKeys(): Promise<Set<string>> {
  try {
    const raw = await readFile(filePath, "utf8");
    const records = JSON.parse(raw) as WebhookEventRecord[];
    return new Set(records.map((record) => record.key));
  } catch {
    return new Set();
  }
}

/**
 * Local MVP idempotency only. Production must use the webhook_events table in
 * Supabase with a unique key and an atomic insert; serverless filesystems are
 * neither durable nor shared between instances.
 */
export async function recordWebhookEvent(
  event: Omit<WebhookEventRecord, "key" | "receivedAt" | "status">,
): Promise<{ duplicate: boolean; key: string }> {
  const key = `${event.userId}:${event.workoutId}`;
  if (memory.has(key)) return { duplicate: true, key };

  const fileKeys = await loadFileKeys();
  if (fileKeys.has(key)) {
    memory.add(key);
    return { duplicate: true, key };
  }

  memory.add(key);
  const record: WebhookEventRecord = {
    ...event,
    key,
    receivedAt: new Date().toISOString(),
    status: "queued",
  };

  try {
    await mkdir(path.dirname(filePath), { recursive: true });
    let records: WebhookEventRecord[] = [];
    try {
      records = JSON.parse(await readFile(filePath, "utf8")) as WebhookEventRecord[];
    } catch {
      records = [];
    }
    records.push(record);
    await writeFile(filePath, JSON.stringify(records, null, 2), "utf8");
  } catch {
    // Memory idempotency still protects this process. Durable storage is a
    // production requirement documented in README and schema.sql.
  }

  return { duplicate: false, key };
}
