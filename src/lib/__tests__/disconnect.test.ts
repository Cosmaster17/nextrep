import assert from "node:assert/strict";
import test from "node:test";
import type { HevyTokenBundle } from "../hevy-oauth";
import {
  SupabaseStore,
  handleDisconnectRequest,
  parseDisconnectRequest,
  performDisconnect,
} from "../supabase";

const SERVICE_KEY = "service-role-test-key";

function bundle(overrides: Partial<HevyTokenBundle> = {}): HevyTokenBundle {
  return {
    accessToken: "access-secret",
    refreshToken: "refresh-secret",
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    username: "lifter",
    dbUserId: "uuid-1",
    ...overrides,
  };
}

interface FakeDb {
  users: Map<string, Record<string, unknown>>;
  tokens: Set<string>;
  audits: Array<Record<string, unknown>>;
  webhooks: Set<string>;
  order: string[];
  requests: Array<{ method: string; url: string; body: unknown }>;
  failOn?: string;
}

function makeStore(db: FakeDb): SupabaseStore {
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    db.requests.push({ method, url: url.toString(), body });
    const table = url.pathname.split("/").at(-1) ?? "";
    if (db.failOn === `${method} ${table}`) {
      return new Response(`leak ${SERVICE_KEY}`, { status: 500 });
    }
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "content-type": "application/json" },
      });
    const empty = () => new Response(null, { status: 204 });
    const eq = (param: string) => (url.searchParams.get(param) ?? "").replace(/^eq\./, "");

    if (table === "users" && method === "GET" && url.searchParams.has("hevy_user_id")) {
      const found = [...db.users.values()].find((u) => u.hevy_user_id === eq("hevy_user_id"));
      return json(found ? [{ id: found.id }] : []);
    }
    if (table === "users" && method === "GET") {
      const found = db.users.get(eq("id"));
      return json(
        found ? [{ hevy_user_id: found.hevy_user_id, username: found.username }] : [],
      );
    }
    if (table === "users" && method === "PATCH") {
      const user = db.users.get(eq("id"));
      if (user) Object.assign(user, body);
      db.order.push("users.patch");
      return empty();
    }
    if (table === "users" && method === "DELETE") {
      db.users.delete(eq("id"));
      db.tokens.delete(eq("id")); // cascade
      db.order.push("users.delete");
      return empty();
    }
    if (table === "oauth_tokens" && method === "DELETE") {
      db.tokens.delete(eq("user_id"));
      db.order.push("oauth_tokens.delete");
      return empty();
    }
    if (table === "audit_log" && method === "POST") {
      db.audits.push(body ?? {});
      db.order.push("audit_log.insert");
      return empty();
    }
    if (table === "audit_log" && method === "DELETE") {
      db.audits = db.audits.filter((a) => a.user_id !== eq("user_id"));
      db.order.push("audit_log.delete");
      return empty();
    }
    if (table === "webhook_events" && method === "DELETE") {
      for (const key of [...db.webhooks]) {
        if (key.startsWith(`${eq("hevy_user_id")}:`)) db.webhooks.delete(key);
      }
      db.order.push(`webhook_events.delete:${eq("hevy_user_id")}`);
      return empty();
    }
    return json({ message: "unhandled" }, 500);
  }) as typeof fetch;
  return new SupabaseStore(
    { restUrl: "https://project.supabase.co/rest/v1", serviceRoleKey: SERVICE_KEY },
    { fetchFn },
  );
}

function seededDb(): FakeDb {
  return {
    users: new Map([
      [
        "uuid-1",
        { id: "uuid-1", hevy_user_id: "lifter", username: "lifter", disconnected_at: null },
      ],
    ]),
    tokens: new Set(["uuid-1"]),
    audits: [{ user_id: "uuid-1", action: "import" }],
    webhooks: new Set(["lifter:w1", "other:w2"]),
    order: [],
    requests: [],
  };
}

test("parse: requires explicit confirm and known mode, ignores client ids", () => {
  assert.deepEqual(parseDisconnectRequest({ mode: "disconnect", confirm: true }), {
    mode: "disconnect",
  });
  assert.deepEqual(
    parseDisconnectRequest({ mode: "delete", confirm: true, dbUserId: "victim" }),
    { mode: "delete" },
  );
  assert.equal(parseDisconnectRequest({ mode: "delete" }), null);
  assert.equal(parseDisconnectRequest({ mode: "delete", confirm: false }), null);
  assert.equal(parseDisconnectRequest({ mode: "wipe", confirm: true }), null);
  assert.equal(parseDisconnectRequest(null), null);
  assert.equal(parseDisconnectRequest("delete"), null);
});

test("disconnect: tokens deleted, disconnected_at set, audit written, history kept", async () => {
  const db = seededDb();
  const outcome = await handleDisconnectRequest({
    body: { mode: "disconnect", confirm: true },
    bundle: bundle(),
    store: makeStore(db),
  });
  assert.equal(outcome.status, 200);
  assert.deepEqual(outcome.body, { ok: true, mode: "disconnect", persisted: true });
  assert.equal(outcome.clearCookie, true);
  assert.equal(db.tokens.size, 0);
  assert.ok(db.users.get("uuid-1")?.disconnected_at);
  assert.equal(db.users.size, 1, "user row and history stay");
  assert.equal(db.audits.at(-1)?.action, "disconnect");
  assert.deepEqual(db.order, ["oauth_tokens.delete", "users.patch", "audit_log.insert"]);
});

test("disconnect resolves dbUserId by username lookup when cookie lacks it", async () => {
  const db = seededDb();
  const { persisted } = await performDisconnect({
    bundle: bundle({ dbUserId: undefined }),
    mode: "disconnect",
    store: makeStore(db),
  });
  assert.equal(persisted, true);
  assert.equal(db.tokens.size, 0);
});

test("delete: audit and webhooks first, then users row cascades tokens", async () => {
  const db = seededDb();
  const outcome = await handleDisconnectRequest({
    body: { mode: "delete", confirm: true, dbUserId: "someone-else" },
    bundle: bundle(),
    store: makeStore(db),
  });
  assert.equal(outcome.status, 200);
  assert.deepEqual(outcome.body, { ok: true, mode: "delete", persisted: true });
  assert.equal(outcome.clearCookie, true);
  assert.equal(db.users.size, 0);
  assert.equal(db.tokens.size, 0);
  assert.equal(db.audits.length, 0);
  assert.deepEqual([...db.webhooks], ["other:w2"], "only own webhook events removed");
  assert.deepEqual(db.order, [
    "audit_log.delete",
    "webhook_events.delete:lifter",
    "users.delete",
  ]);
});

test("delete is idempotent: repeating with already-deleted data still succeeds", async () => {
  const db = seededDb();
  const store = makeStore(db);
  await performDisconnect({ bundle: bundle(), mode: "delete", store });
  const again = await handleDisconnectRequest({
    body: { mode: "delete", confirm: true },
    bundle: bundle(),
    store,
  });
  assert.equal(again.status, 200);
  assert.equal(again.clearCookie, true);
});

test("no session: 401, cookie kept, no DB writes", async () => {
  const db = seededDb();
  const outcome = await handleDisconnectRequest({
    body: { mode: "delete", confirm: true },
    bundle: null,
    store: makeStore(db),
  });
  assert.equal(outcome.status, 401);
  assert.equal(outcome.clearCookie, false);
  assert.equal(db.requests.length, 0);
  assert.equal(db.users.size, 1);
});

test("invalid body: 400, cookie kept, no DB writes", async () => {
  const db = seededDb();
  for (const body of [{ mode: "delete" }, { confirm: true }, {}, null]) {
    const outcome = await handleDisconnectRequest({
      body,
      bundle: bundle(),
      store: makeStore(db),
    });
    assert.equal(outcome.status, 400);
    assert.equal(outcome.clearCookie, false);
  }
  assert.equal(db.requests.length, 0);
});

test("no DB configured: persisted false, cookie still cleared", async () => {
  for (const mode of ["disconnect", "delete"] as const) {
    const outcome = await handleDisconnectRequest({
      body: { mode, confirm: true },
      bundle: bundle(),
      store: null,
    });
    assert.equal(outcome.status, 200);
    assert.deepEqual(outcome.body, { ok: true, mode, persisted: false });
    assert.equal(outcome.clearCookie, true);
  }
});

test("DB failure: 502, cookie kept for retry, no secret leak", async () => {
  const db = seededDb();
  db.failOn = "DELETE oauth_tokens";
  const outcome = await handleDisconnectRequest({
    body: { mode: "disconnect", confirm: true },
    bundle: bundle(),
    store: makeStore(db),
  });
  assert.equal(outcome.status, 502);
  assert.equal(outcome.clearCookie, false);
  const serialized = JSON.stringify(outcome) + JSON.stringify(db.requests);
  assert.ok(!serialized.includes(SERVICE_KEY));
  assert.ok(!serialized.includes("access-secret"));
  assert.ok(!serialized.includes("refresh-secret"));
});
