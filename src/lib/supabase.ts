import { decryptJson, encryptJson } from "./crypto";
import type { HevyConfig } from "./config";
import { refreshAccessToken, type HevyTokenBundle } from "./hevy-oauth";
import { needsRefresh } from "./hevy-session";
import { recordWebhookEvent } from "./webhook-store";

/**
 * Server-only Supabase persistence via PostgREST fetch (no extra dependency).
 *
 * Active only when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set. The
 * service-role key bypasses RLS: it must never reach the browser, chat or
 * logs, and error messages here carry only the HTTP status, never response
 * bodies. When Supabase is not configured (or unreachable) callers keep the
 * existing encrypted-cookie session + local webhook store behaviour.
 *
 * Identity note: Hevy's token response is not guaranteed to include a stable
 * user_id (observed fields: username, profile_pic). We therefore key
 * users.hevy_user_id on userId when present, otherwise on username. If a
 * future token response adds user_id for an account previously keyed by
 * username, that creates a second users row; the cookie dbUserId reference
 * keeps the session pinned to the original row.
 */

export interface SupabaseConfig {
  /** PostgREST base, e.g. https://<ref>.supabase.co/rest/v1 */
  restUrl: string;
  serviceRoleKey: string;
}

export function getSupabaseConfig(
  env: Record<string, string | undefined> = process.env,
): SupabaseConfig | null {
  const url = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost") return null;
  const base = url.replace(/\/$/, "");
  return {
    restUrl: base.endsWith("/rest/v1") ? base : `${base}/rest/v1`,
    serviceRoleKey: key,
  };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

export class SupabaseError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Supabase request failed with status ${status}.`);
    this.name = "SupabaseError";
    this.status = status;
  }
}

export class RefreshContendedError extends Error {
  constructor() {
    super("Hevy token refresh is already in progress for this user.");
    this.name = "RefreshContendedError";
  }
}

type FetchFn = typeof fetch;

export class SupabaseStore {
  private readonly config: SupabaseConfig;
  private readonly fetchFn: FetchFn;
  private readonly timeoutMs: number;

  constructor(config: SupabaseConfig, options?: { fetchFn?: FetchFn; timeoutMs?: number }) {
    this.config = config;
    this.fetchFn = options?.fetchFn ?? fetch;
    this.timeoutMs = options?.timeoutMs ?? 5_000;
  }

  /** Raw PostgREST call. Returns parsed JSON, or null for empty bodies. */
  async request(
    path: string,
    init?: { method?: string; body?: unknown; prefer?: string },
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(`${this.config.restUrl}${path}`, {
        method: init?.method ?? "GET",
        headers: {
          apikey: this.config.serviceRoleKey,
          authorization: `Bearer ${this.config.serviceRoleKey}`,
          accept: "application/json",
          ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
          ...(init?.prefer ? { prefer: init.prefer } : {}),
        },
        body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) throw new SupabaseError(response.status);
      const text = await response.text();
      return text ? (JSON.parse(text) as unknown) : null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Upsert users row, return its uuid. */
  async upsertUser(bundle: HevyTokenBundle): Promise<string | null> {
    const hevyUserId = bundle.userId ?? bundle.username;
    if (!hevyUserId) return null;
    const rows = (await this.request("/users?on_conflict=hevy_user_id", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=representation",
      body: {
        hevy_user_id: hevyUserId,
        username: bundle.username ?? null,
        profile_picture_url: bundle.profilePicture ?? null,
        disconnected_at: null,
        updated_at: new Date().toISOString(),
      },
    })) as Array<{ id?: string }> | null;
    return rows?.[0]?.id ?? null;
  }

  /** Upsert encrypted tokens. Lock column is untouched on merge. */
  async upsertTokens(
    dbUserId: string,
    bundle: HevyTokenBundle,
    encryptionKey: string,
  ): Promise<void> {
    await this.request("/oauth_tokens?on_conflict=user_id", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: {
        user_id: dbUserId,
        access_token_ciphertext: encryptJson({ token: bundle.accessToken }, encryptionKey),
        refresh_token_ciphertext: encryptJson({ token: bundle.refreshToken }, encryptionKey),
        access_token_expires_at: bundle.expiresAt,
        scopes: bundle.scope ? bundle.scope.split(/\s+/).filter(Boolean) : [],
        encryption_key_version: 1,
        updated_at: new Date().toISOString(),
      },
    });
  }

  /** Persist user + tokens; returns db user id, or null without identity. */
  async persistBundle(
    bundle: HevyTokenBundle,
    encryptionKey: string,
  ): Promise<string | null> {
    const dbUserId = bundle.dbUserId ?? (await this.upsertUser(bundle));
    if (!dbUserId) return null;
    await this.upsertTokens(dbUserId, bundle, encryptionKey);
    return dbUserId;
  }

  /** Load + decrypt the token bundle for a db user, or null. */
  async loadBundle(dbUserId: string, encryptionKey: string): Promise<HevyTokenBundle | null> {
    const rows = (await this.request(
      `/oauth_tokens?user_id=eq.${encodeURIComponent(dbUserId)}` +
        `&select=access_token_ciphertext,refresh_token_ciphertext,access_token_expires_at,scopes,` +
        `users(hevy_user_id,username,profile_picture_url)`,
    )) as Array<Record<string, unknown>> | null;
    const row = rows?.[0];
    if (!row) return null;
    const access = decryptJson<{ token?: string }>(
      String(row.access_token_ciphertext),
      encryptionKey,
    );
    const refresh = decryptJson<{ token?: string }>(
      String(row.refresh_token_ciphertext),
      encryptionKey,
    );
    if (!access.token || !refresh.token) return null;
    const user = (row.users ?? {}) as Record<string, unknown>;
    const scopes = Array.isArray(row.scopes) ? row.scopes.join(" ") : undefined;
    return {
      accessToken: access.token,
      refreshToken: refresh.token,
      expiresAt: String(row.access_token_expires_at),
      userId: typeof user.hevy_user_id === "string" ? user.hevy_user_id : undefined,
      username: typeof user.username === "string" ? user.username : undefined,
      profilePicture:
        typeof user.profile_picture_url === "string" ? user.profile_picture_url : undefined,
      scope: scopes || undefined,
      dbUserId,
    };
  }

  /** Find db user id by hevy_user_id (userId or username key). */
  async findUserId(hevyUserId: string): Promise<string | null> {
    const rows = (await this.request(
      `/users?hevy_user_id=eq.${encodeURIComponent(hevyUserId)}&select=id`,
    )) as Array<{ id?: string }> | null;
    return rows?.[0]?.id ?? null;
  }

  /** Identity fields for a db user (webhook cleanup keys), or null. */
  async getUserIdentity(
    dbUserId: string,
  ): Promise<{ hevyUserId: string | null; username: string | null } | null> {
    const rows = (await this.request(
      `/users?id=eq.${encodeURIComponent(dbUserId)}&select=hevy_user_id,username`,
    )) as Array<Record<string, unknown>> | null;
    const row = rows?.[0];
    if (!row) return null;
    return {
      hevyUserId: typeof row.hevy_user_id === "string" ? row.hevy_user_id : null,
      username: typeof row.username === "string" ? row.username : null,
    };
  }

  /** Delete stored OAuth tokens for a user (disconnect). Idempotent. */
  async deleteTokens(dbUserId: string): Promise<void> {
    await this.request(`/oauth_tokens?user_id=eq.${encodeURIComponent(dbUserId)}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  }

  /** Mark the user disconnected; historical NextRep data is kept. */
  async markDisconnected(dbUserId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.request(`/users?id=eq.${encodeURIComponent(dbUserId)}`, {
      method: "PATCH",
      prefer: "return=minimal",
      body: { disconnected_at: now, updated_at: now },
    });
  }

  /** Delete the user's audit rows (FK is ON DELETE SET NULL, so do this first). */
  async deleteAuditForUser(dbUserId: string): Promise<void> {
    await this.request(`/audit_log?user_id=eq.${encodeURIComponent(dbUserId)}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  }

  /** Delete webhook events recorded under a Hevy user id / username. */
  async deleteWebhookEventsForHevyUser(hevyUserId: string): Promise<void> {
    await this.request(
      `/webhook_events?hevy_user_id=eq.${encodeURIComponent(hevyUserId)}`,
      { method: "DELETE", prefer: "return=minimal" },
    );
  }

  /**
   * Delete the users row. oauth_tokens, workout_snapshots, exercise_states
   * and prescriptions cascade from it. Idempotent.
   */
  async deleteUser(dbUserId: string): Promise<void> {
    await this.request(`/users?id=eq.${encodeURIComponent(dbUserId)}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  }

  /**
   * Conditional lock claim: succeeds only if refresh_locked_until is null or
   * expired. Returns the lock value we set, or null if another holder owns it.
   */
  async claimRefreshLock(dbUserId: string, ttlMs = 15_000): Promise<string | null> {
    const now = new Date();
    const until = new Date(now.getTime() + ttlMs).toISOString();
    const rows = (await this.request(
      `/oauth_tokens?user_id=eq.${encodeURIComponent(dbUserId)}` +
        `&or=(refresh_locked_until.is.null,refresh_locked_until.lt.${now.toISOString()})`,
      {
        method: "PATCH",
        prefer: "return=representation",
        body: { refresh_locked_until: until },
      },
    )) as unknown[] | null;
    return Array.isArray(rows) && rows.length > 0 ? until : null;
  }

  /** Release only our own lock (matched by value). */
  async releaseRefreshLock(dbUserId: string, lockValue: string): Promise<void> {
    await this.request(
      `/oauth_tokens?user_id=eq.${encodeURIComponent(dbUserId)}` +
        `&refresh_locked_until=eq.${encodeURIComponent(lockValue)}`,
      { method: "PATCH", prefer: "return=minimal", body: { refresh_locked_until: null } },
    );
  }

  /** Insert webhook event; unique idempotency_key conflict means duplicate. */
  async insertWebhookEvent(event: {
    type: string;
    userId: string;
    workoutId: string;
  }): Promise<{ duplicate: boolean; key: string }> {
    const key = `${event.userId}:${event.workoutId}`;
    try {
      await this.request("/webhook_events", {
        method: "POST",
        prefer: "return=minimal",
        body: {
          idempotency_key: key,
          hevy_user_id: event.userId,
          hevy_workout_id: event.workoutId,
          event_type: event.type,
          status: "queued",
        },
      });
      return { duplicate: false, key };
    } catch (error) {
      if (error instanceof SupabaseError && error.status === 409) {
        return { duplicate: true, key };
      }
      throw error;
    }
  }

  async insertAudit(
    dbUserId: string | null,
    action: string,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    await this.request("/audit_log", {
      method: "POST",
      prefer: "return=minimal",
      body: { user_id: dbUserId, action, metadata },
    });
  }

  async insertPrescription(input: {
    dbUserId: string;
    sourceRoutineId: string;
    sourceRoutineTitle: string;
    proposedChanges: unknown;
    decisions: Record<string, unknown>;
    status: "proposed" | "applied" | "verified" | "failed";
    createdRoutineId?: string | null;
  }): Promise<string | null> {
    const now = new Date().toISOString();
    const rows = (await this.request("/prescriptions", {
      method: "POST",
      prefer: "return=representation",
      body: {
        user_id: input.dbUserId,
        source_routine_id: input.sourceRoutineId,
        source_routine_title: input.sourceRoutineTitle,
        proposed_changes: input.proposedChanges,
        decisions: input.decisions,
        status: input.status,
        created_routine_id: input.createdRoutineId ?? null,
        decided_at: now,
        applied_at: input.status === "applied" || input.status === "verified" ? now : null,
        verified_at: input.status === "verified" ? now : null,
      },
    })) as Array<{ id?: string }> | null;
    return rows?.[0]?.id ?? null;
  }

  async updatePrescription(
    prescriptionId: string,
    patch: {
      status: "applied" | "verified" | "failed";
      createdRoutineId?: string | null;
    },
  ): Promise<void> {
    const now = new Date().toISOString();
    await this.request(`/prescriptions?id=eq.${encodeURIComponent(prescriptionId)}`, {
      method: "PATCH",
      prefer: "return=minimal",
      body: {
        status: patch.status,
        created_routine_id: patch.createdRoutineId ?? null,
        applied_at: patch.status === "failed" ? null : now,
        verified_at: patch.status === "verified" ? now : null,
      },
    });
  }
}

export function createSupabaseStore(): SupabaseStore | null {
  const config = getSupabaseConfig();
  return config ? new SupabaseStore(config) : null;
}

/** Best-effort audit: persistence failures must not break the user flow. */
export async function auditBestEffort(
  store: SupabaseStore | null,
  dbUserId: string | null,
  action: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  if (!store) return;
  try {
    await store.insertAudit(dbUserId, action, metadata);
  } catch {
    // Audit is observability, not a gate. No body/secret is logged.
  }
}

export interface ResolvedSession {
  bundle: HevyTokenBundle;
  store: SupabaseStore | null;
  /** True when the cookie should be rewritten (migration, db ref, newer DB tokens). */
  cookieStale: boolean;
}

/**
 * Resolve the effective session from the encrypted cookie.
 *
 * - No Supabase configured: cookie bundle as-is (existing behaviour).
 * - Cookie has dbUserId: DB is source of truth; use DB tokens when they are
 *   at least as fresh as the cookie's, otherwise push cookie tokens to DB.
 * - Legacy cookie (tokens only): look the user up, migrate cookie tokens to
 *   DB on first use, and pin dbUserId into the rewritten cookie.
 * DB errors fall back to the cookie bundle so import keeps working.
 */
export async function resolveSession(
  cookieBundle: HevyTokenBundle,
  encryptionKey: string,
  store: SupabaseStore | null = createSupabaseStore(),
): Promise<ResolvedSession> {
  if (!store) return { bundle: cookieBundle, store: null, cookieStale: false };
  try {
    let dbUserId = cookieBundle.dbUserId ?? null;
    if (!dbUserId) {
      const identity = cookieBundle.userId ?? cookieBundle.username;
      if (identity) dbUserId = await store.findUserId(identity);
    }
    if (dbUserId) {
      const dbBundle = await store.loadBundle(dbUserId, encryptionKey);
      if (dbBundle) {
        const dbFreshness = Date.parse(dbBundle.expiresAt);
        const cookieFreshness = Date.parse(cookieBundle.expiresAt);
        if (dbFreshness >= cookieFreshness) {
          return {
            bundle: { ...cookieBundle, ...dbBundle, dbUserId },
            store,
            cookieStale: cookieBundle.dbUserId !== dbUserId || dbFreshness > cookieFreshness,
          };
        }
        // Cookie rotated after the last DB write: push it back.
        await store.upsertTokens(dbUserId, cookieBundle, encryptionKey);
        return {
          bundle: { ...cookieBundle, dbUserId },
          store,
          cookieStale: cookieBundle.dbUserId !== dbUserId,
        };
      }
    }
    // No DB row yet: migrate the legacy cookie session.
    const migratedId = await store.persistBundle(cookieBundle, encryptionKey);
    if (migratedId) {
      return {
        bundle: { ...cookieBundle, dbUserId: migratedId },
        store,
        cookieStale: true,
      };
    }
    return { bundle: cookieBundle, store, cookieStale: false };
  } catch {
    return { bundle: cookieBundle, store: null, cookieStale: false };
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface RefreshOptions {
  config: HevyConfig;
  bundle: HevyTokenBundle;
  store: SupabaseStore | null;
  /** Force refresh even if not near expiry (401 from Hevy). */
  force?: boolean;
  refreshFn?: (config: HevyConfig, refreshToken: string) => Promise<HevyTokenBundle>;
  /** Poll attempts while another holder refreshes. */
  waitAttempts?: number;
  waitMs?: number;
}

/**
 * Rotate Hevy tokens, serialized per user when Supabase is available.
 *
 * Hevy refresh tokens are single-use: two concurrent refreshes with the same
 * token can invalidate the session. With a store we claim
 * oauth_tokens.refresh_locked_until conditionally; contenders poll the DB for
 * the rotated bundle instead of refreshing themselves, and only retry the
 * claim a bounded number of times before raising RefreshContendedError
 * (retryable, session cookie untouched). Without a store/dbUserId this is
 * the previous plain cookie refresh.
 */
export async function refreshBundle(options: RefreshOptions): Promise<HevyTokenBundle> {
  const { config, store } = options;
  const refreshFn = options.refreshFn ?? refreshAccessToken;
  let bundle = options.bundle;
  const dbUserId = bundle.dbUserId;

  const plainRefresh = async (current: HevyTokenBundle): Promise<HevyTokenBundle> => {
    const refreshed = await refreshFn(config, current.refreshToken);
    return {
      ...current,
      ...refreshed,
      userId: refreshed.userId ?? current.userId,
      username: refreshed.username ?? current.username,
      profilePicture: refreshed.profilePicture ?? current.profilePicture,
      scope: refreshed.scope ?? current.scope,
      dbUserId: current.dbUserId,
    };
  };

  if (!store || !dbUserId) return plainRefresh(bundle);

  const waitAttempts = options.waitAttempts ?? 12;
  const waitMs = options.waitMs ?? 250;

  for (let claimAttempt = 0; claimAttempt < 3; claimAttempt += 1) {
    let lockValue: string | null;
    try {
      lockValue = await store.claimRefreshLock(dbUserId);
    } catch {
      // DB unreachable: availability over strict serialization (documented).
      return plainRefresh(bundle);
    }

    if (lockValue) {
      try {
        // Another process may have rotated just before we claimed.
        const latest = await store.loadBundle(dbUserId, config.encryptionKey).catch(() => null);
        if (latest && latest.accessToken !== bundle.accessToken) {
          bundle = { ...bundle, ...latest, dbUserId };
          if (!options.force || !needsRefresh(bundle)) return bundle;
        }
        const rotated = await plainRefresh(bundle);
        await store.upsertTokens(dbUserId, rotated, config.encryptionKey);
        return rotated;
      } finally {
        await store.releaseRefreshLock(dbUserId, lockValue).catch(() => undefined);
      }
    }

    // Contended: wait for the holder to publish rotated tokens.
    for (let i = 0; i < waitAttempts; i += 1) {
      await sleep(waitMs);
      const latest = await store.loadBundle(dbUserId, config.encryptionKey).catch(() => null);
      if (latest && latest.accessToken !== bundle.accessToken) {
        return { ...bundle, ...latest, dbUserId };
      }
    }
    // Holder may have died; loop retries the claim (lock TTL bounds this).
  }
  throw new RefreshContendedError();
}

export type DisconnectMode = "disconnect" | "delete";

/**
 * Validate a disconnect/delete request body. Only `mode` + explicit
 * `confirm: true` are honoured; any client-supplied user id is ignored —
 * identity always comes from the encrypted session cookie.
 */
export function parseDisconnectRequest(body: unknown): { mode: DisconnectMode } | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  if (record.confirm !== true) return null;
  if (record.mode !== "disconnect" && record.mode !== "delete") return null;
  return { mode: record.mode };
}

/**
 * Disconnect or delete the session user's NextRep data.
 *
 * - disconnect: stored OAuth tokens are deleted and users.disconnected_at is
 *   set; historical NextRep data (snapshots, prescriptions, audit) is kept.
 * - delete: audit rows and webhook events are removed first (audit FK is
 *   ON DELETE SET NULL), then the users row, cascading tokens, snapshots,
 *   exercise states and prescriptions. Hevy itself is never touched.
 * - No Supabase configured: nothing persisted, caller just clears the cookie
 *   and reports persisted:false honestly.
 *
 * Every step is idempotent, so retrying after a partial failure (or with a
 * session whose data is already gone) succeeds instead of erroring.
 * DB failures propagate as SupabaseError (status only) so the caller can
 * keep the session cookie and let the user retry.
 */
export async function performDisconnect(options: {
  bundle: HevyTokenBundle;
  mode: DisconnectMode;
  store: SupabaseStore | null;
}): Promise<{ persisted: boolean }> {
  const { bundle, mode, store } = options;
  if (!store) return { persisted: false };

  const identities = new Set<string>();
  if (bundle.userId) identities.add(bundle.userId);
  if (bundle.username) identities.add(bundle.username);

  let dbUserId = bundle.dbUserId ?? null;
  if (!dbUserId) {
    for (const identity of identities) {
      dbUserId = await store.findUserId(identity);
      if (dbUserId) break;
    }
  }
  if (dbUserId) {
    const row = await store.getUserIdentity(dbUserId).catch(() => null);
    if (row?.hevyUserId) identities.add(row.hevyUserId);
    if (row?.username) identities.add(row.username);
  }

  if (mode === "disconnect") {
    if (dbUserId) {
      await store.deleteTokens(dbUserId);
      await store.markDisconnected(dbUserId);
      await store.insertAudit(dbUserId, "disconnect", {});
    }
    return { persisted: true };
  }

  // delete: audit + webhook rows first, then the users row (cascade).
  if (dbUserId) await store.deleteAuditForUser(dbUserId);
  for (const identity of identities) {
    await store.deleteWebhookEventsForHevyUser(identity);
  }
  if (dbUserId) await store.deleteUser(dbUserId);
  return { persisted: true };
}

export interface DisconnectOutcome {
  status: number;
  body: Record<string, unknown>;
  clearCookie: boolean;
}

/**
 * Full disconnect/delete decision logic, kept pure for tests: the route only
 * supplies the parsed body, the session bundle (null without a valid cookie)
 * and the store, then applies status/body/cookie clearing.
 */
export async function handleDisconnectRequest(options: {
  body: unknown;
  bundle: HevyTokenBundle | null;
  store: SupabaseStore | null;
}): Promise<DisconnectOutcome> {
  const parsed = parseDisconnectRequest(options.body);
  if (!parsed) {
    return { status: 400, body: { ok: false, error: "invalid-request" }, clearCookie: false };
  }
  if (!options.bundle) {
    return { status: 401, body: { ok: false, error: "no-session" }, clearCookie: false };
  }
  try {
    const { persisted } = await performDisconnect({
      bundle: options.bundle,
      mode: parsed.mode,
      store: options.store,
    });
    return {
      status: 200,
      body: { ok: true, mode: parsed.mode, persisted },
      clearCookie: true,
    };
  } catch {
    // Keep the session cookie so the user can retry; steps are idempotent.
    return { status: 502, body: { ok: false, error: "disconnect-failed" }, clearCookie: false };
  }
}

/** Webhook idempotency: Supabase unique insert, local store fallback. */
export async function recordWebhookEventPersistent(
  event: { type: string; userId: string; workoutId: string },
  store: SupabaseStore | null = createSupabaseStore(),
): Promise<{ duplicate: boolean; key: string }> {
  if (store) {
    try {
      return await store.insertWebhookEvent(event);
    } catch {
      // Fall through to the local store so Hevy still gets a fast 200.
    }
  }
  return recordWebhookEvent(event);
}
