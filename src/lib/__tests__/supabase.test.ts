import assert from "node:assert/strict";
import test from "node:test";
import { encryptJson } from "../crypto";
import type { HevyConfig } from "../config";
import type { HevyTokenBundle } from "../hevy-oauth";
import {
  RefreshContendedError,
  SupabaseError,
  SupabaseStore,
  getSupabaseConfig,
  recordWebhookEventPersistent,
  refreshBundle,
  resolveSession,
} from "../supabase";

const ENC_KEY = "a".repeat(64);
const SERVICE_KEY = "service-role-test-key";
const config: HevyConfig = {
  clientId: "client",
  clientSecret: "secret",
  redirectUri: "https://example.test/api/hevy/callback",
  encryptionKey: ENC_KEY,
  appUrl: "https://example.test",
};

function bundle(overrides: Partial<HevyTokenBundle> = {}): HevyTokenBundle {
  return {
    accessToken: "access-old",
    refreshToken: "refresh-old",
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
    username: "lifter",
    scope: "read-workout read-routine modify-routine",
    ...overrides,
  };
}

interface FakeDb {
  users: Map<string, { id: string; body: Record<string, unknown> }>;
  tokenRow: Record<string, unknown> | null;
  webhookKeys: Set<string>;
  audits: Array<Record<string, unknown>>;
  prescriptions: Array<Record<string, unknown>>;
  requests: Array<{ method: string; url: string; body: unknown }>;
  onTokenGet?: (count: number) => void;
  tokenGets: number;
}

function makeStore(db: FakeDb): SupabaseStore {
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    db.requests.push({ method, url: url.toString(), body });
    const table = url.pathname.split("/").at(-1);
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
    const empty = () => new Response(null, { status: 204 });

    if (table === "users" && method === "POST") {
      const hevyId = String(body?.hevy_user_id);
      const existing = db.users.get(hevyId);
      const id = existing?.id ?? `uuid-${db.users.size + 1}`;
      db.users.set(hevyId, { id, body: body ?? {} });
      return json([{ id }], 201);
    }
    if (table === "users" && method === "GET") {
      const filter = url.searchParams.get("hevy_user_id") ?? "";
      const hevyId = filter.replace(/^eq\./, "");
      const found = db.users.get(hevyId);
      return json(found ? [{ id: found.id }] : []);
    }
    if (table === "oauth_tokens" && method === "POST") {
      db.tokenRow = { ...(db.tokenRow ?? {}), ...(body ?? {}) };
      return empty();
    }
    if (table === "oauth_tokens" && method === "GET") {
      db.tokenGets += 1;
      db.onTokenGet?.(db.tokenGets);
      if (!db.tokenRow) return json([]);
      return json([
        {
          ...db.tokenRow,
          users: { hevy_user_id: "lifter", username: "lifter", profile_picture_url: null },
        },
      ]);
    }
    if (table === "oauth_tokens" && method === "PATCH") {
      const row = db.tokenRow ?? {};
      if (url.searchParams.has("or")) {
        const lockedUntil = row.refresh_locked_until as string | null | undefined;
        if (lockedUntil && Date.parse(lockedUntil) > Date.now()) return json([]);
        db.tokenRow = { ...row, refresh_locked_until: body?.refresh_locked_until };
        return json([{ user_id: row.user_id }]);
      }
      // release: only when lock value matches
      const filter = (url.searchParams.get("refresh_locked_until") ?? "").replace(/^eq\./, "");
      if (row.refresh_locked_until === filter) {
        db.tokenRow = { ...row, refresh_locked_until: null };
      }
      return empty();
    }
    if (table === "webhook_events" && method === "POST") {
      const key = String(body?.idempotency_key);
      if (db.webhookKeys.has(key)) return json({ message: "duplicate" }, 409);
      db.webhookKeys.add(key);
      return empty();
    }
    if (table === "audit_log" && method === "POST") {
      db.audits.push(body ?? {});
      return empty();
    }
    if (table === "prescriptions" && method === "POST") {
      db.prescriptions.push(body ?? {});
      return json([{ id: "rx-1" }], 201);
    }
    if (table === "prescriptions" && method === "PATCH") {
      db.prescriptions.push(body ?? {});
      return empty();
    }
    return json({ message: "unhandled" }, 500);
  }) as typeof fetch;

  return new SupabaseStore(
    { restUrl: "https://project.supabase.co/rest/v1", serviceRoleKey: SERVICE_KEY },
    { fetchFn },
  );
}

function freshDb(): FakeDb {
  return {
    users: new Map(),
    tokenRow: null,
    webhookKeys: new Set(),
    audits: [],
    prescriptions: [],
    requests: [],
    tokenGets: 0,
  };
}

function seedTokenRow(db: FakeDb, b: HevyTokenBundle, lockedUntil: string | null = null) {
  db.tokenRow = {
    user_id: "uuid-1",
    access_token_ciphertext: encryptJson({ token: b.accessToken }, ENC_KEY),
    refresh_token_ciphertext: encryptJson({ token: b.refreshToken }, ENC_KEY),
    access_token_expires_at: b.expiresAt,
    scopes: ["read-workout", "read-routine", "modify-routine"],
    refresh_locked_until: lockedUntil,
  };
}

test("config: absent env means no Supabase; URL normalized to /rest/v1", () => {
  assert.equal(getSupabaseConfig({}), null);
  assert.equal(getSupabaseConfig({ SUPABASE_URL: "https://x.supabase.co" }), null);
  assert.equal(
    getSupabaseConfig({ SUPABASE_URL: "http://evil.example", SUPABASE_SERVICE_ROLE_KEY: "k" }),
    null,
  );
  const cfg = getSupabaseConfig({
    SUPABASE_URL: "https://x.supabase.co/",
    SUPABASE_SERVICE_ROLE_KEY: "k",
  });
  assert.equal(cfg?.restUrl, "https://x.supabase.co/rest/v1");
});

test("persistBundle upserts user (username fallback) and encrypted tokens, no plaintext", async () => {
  const db = freshDb();
  const store = makeStore(db);
  const dbUserId = await store.persistBundle(bundle(), ENC_KEY);
  assert.equal(dbUserId, "uuid-1");
  assert.equal(db.users.get("lifter")?.body.hevy_user_id, "lifter");
  const serialized = JSON.stringify(db.requests);
  assert.ok(!serialized.includes("access-old"), "access token must not be plaintext");
  assert.ok(!serialized.includes("refresh-old"), "refresh token must not be plaintext");
  assert.deepEqual(db.tokenRow?.scopes, ["read-workout", "read-routine", "modify-routine"]);

  const loaded = await store.loadBundle("uuid-1", ENC_KEY);
  assert.equal(loaded?.accessToken, "access-old");
  assert.equal(loaded?.username, "lifter");
  assert.equal(loaded?.dbUserId, "uuid-1");
});

test("resolveSession migrates a legacy cookie session to DB", async () => {
  const db = freshDb();
  const store = makeStore(db);
  const session = await resolveSession(bundle(), ENC_KEY, store);
  assert.equal(session.bundle.dbUserId, "uuid-1");
  assert.equal(session.cookieStale, true);
  assert.ok(db.tokenRow);
});

test("resolveSession prefers fresher DB tokens over the cookie", async () => {
  const db = freshDb();
  const store = makeStore(db);
  seedTokenRow(
    db,
    bundle({
      accessToken: "access-db",
      refreshToken: "refresh-db",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    }),
  );
  const session = await resolveSession(bundle({ dbUserId: "uuid-1" }), ENC_KEY, store);
  assert.equal(session.bundle.accessToken, "access-db");
  assert.equal(session.cookieStale, true);
});

test("resolveSession without store returns the cookie bundle untouched", async () => {
  const cookie = bundle();
  const session = await resolveSession(cookie, ENC_KEY, null);
  assert.equal(session.bundle, cookie);
  assert.equal(session.cookieStale, false);
});

test("refreshBundle claims lock, rotates, persists and releases", async () => {
  const db = freshDb();
  const store = makeStore(db);
  seedTokenRow(db, bundle());
  let refreshCalls = 0;
  const rotated = await refreshBundle({
    config,
    bundle: bundle({ dbUserId: "uuid-1" }),
    store,
    refreshFn: async () => {
      refreshCalls += 1;
      return bundle({
        accessToken: "access-new",
        refreshToken: "refresh-new",
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      });
    },
  });
  assert.equal(refreshCalls, 1);
  assert.equal(rotated.accessToken, "access-new");
  assert.equal(db.tokenRow?.refresh_locked_until, null);
  const loaded = await store.loadBundle("uuid-1", ENC_KEY);
  assert.equal(loaded?.refreshToken, "refresh-new");
});

test("refreshBundle contended: waits for holder rotation, never refreshes itself", async () => {
  const db = freshDb();
  const store = makeStore(db);
  seedTokenRow(db, bundle(), new Date(Date.now() + 10_000).toISOString());
  db.onTokenGet = (count) => {
    if (count >= 2) {
      seedTokenRow(
        db,
        bundle({
          accessToken: "access-holder",
          refreshToken: "refresh-holder",
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        }),
        new Date(Date.now() + 10_000).toISOString(),
      );
    }
  };
  let refreshCalls = 0;
  const result = await refreshBundle({
    config,
    bundle: bundle({ dbUserId: "uuid-1" }),
    store,
    waitAttempts: 5,
    waitMs: 1,
    refreshFn: async () => {
      refreshCalls += 1;
      return bundle({ accessToken: "access-self" });
    },
  });
  assert.equal(refreshCalls, 0);
  assert.equal(result.accessToken, "access-holder");
});

test("refreshBundle contended with no rotation raises retryable error", async () => {
  const db = freshDb();
  const store = makeStore(db);
  seedTokenRow(db, bundle(), new Date(Date.now() + 60_000).toISOString());
  await assert.rejects(
    refreshBundle({
      config,
      bundle: bundle({ dbUserId: "uuid-1" }),
      store,
      waitAttempts: 2,
      waitMs: 1,
      refreshFn: async () => bundle({ accessToken: "access-self" }),
    }),
    RefreshContendedError,
  );
});

test("webhook: DB unique insert, second delivery is duplicate", async () => {
  const db = freshDb();
  const store = makeStore(db);
  const event = { type: "workout.created", userId: "u1", workoutId: "w1" };
  assert.equal((await recordWebhookEventPersistent(event, store)).duplicate, false);
  assert.equal((await recordWebhookEventPersistent(event, store)).duplicate, true);
});

test("webhook: local fallback when Supabase is not configured", async () => {
  const event = {
    type: "workout.created",
    userId: `u-${Date.now()}`,
    workoutId: `w-${Math.random()}`,
  };
  assert.equal((await recordWebhookEventPersistent(event, null)).duplicate, false);
  assert.equal((await recordWebhookEventPersistent(event, null)).duplicate, true);
});

test("audit + prescription bodies carry no tokens or service key", async () => {
  const db = freshDb();
  const store = makeStore(db);
  await store.insertAudit("uuid-1", "routine_copy_created", { routineId: "r1", verified: true });
  const id = await store.insertPrescription({
    dbUserId: "uuid-1",
    sourceRoutineId: "src",
    sourceRoutineTitle: "C",
    proposedChanges: [{ id: "c1" }],
    decisions: { c1: "approved" },
    status: "proposed",
  });
  assert.equal(id, "rx-1");
  await store.updatePrescription("rx-1", { status: "verified", createdRoutineId: "new-r" });
  const serialized = JSON.stringify([...db.audits, ...db.prescriptions]);
  assert.ok(!serialized.includes(SERVICE_KEY));
  assert.ok(!serialized.includes("access-old"));
  assert.equal(db.prescriptions.at(-1)?.created_routine_id, "new-r");
});

test("Supabase errors expose status only, never body or key", async () => {
  const store = new SupabaseStore(
    { restUrl: "https://project.supabase.co/rest/v1", serviceRoleKey: SERVICE_KEY },
    {
      fetchFn: (async () =>
        new Response(`leak ${SERVICE_KEY} access-old`, { status: 500 })) as typeof fetch,
    },
  );
  await assert.rejects(store.findUserId("lifter"), (error: unknown) => {
    assert.ok(error instanceof SupabaseError);
    assert.equal(error.status, 500);
    assert.ok(!error.message.includes(SERVICE_KEY));
    assert.ok(!error.message.includes("access-old"));
    return true;
  });
});
