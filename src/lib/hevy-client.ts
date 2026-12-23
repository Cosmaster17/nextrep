/**
 * Server-only Hevy API client for OAuth access tokens.
 * Never import this from a client component: tokens stay on the server and
 * error messages never include provider response bodies.
 */

export class HevyApiError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Hevy API request failed with status ${status}.`);
    this.name = "HevyApiError";
    this.status = status;
  }
}

export interface HevyClientOptions {
  accessToken: string;
  /** Called at most once, on the first 401, to rotate tokens. */
  refresh?: () => Promise<string>;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  baseUrl?: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;

export class HevyApiClient {
  private accessToken: string;
  private readonly refresh?: () => Promise<string>;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;
  private refreshed = false;
  /** True when a refresh happened, so the caller can persist rotated tokens. */
  didRefresh = false;

  constructor(options: HevyClientOptions) {
    this.accessToken = options.accessToken;
    this.refresh = options.refresh;
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.baseUrl = (options.baseUrl ?? "https://api.hevyapp.com").replace(/\/$/, "");
  }

  private async request(path: string, init?: { method?: string; body?: unknown }): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: init?.method ?? "GET",
        headers: {
          authorization: `Bearer ${this.accessToken}`,
          accept: "application/json",
          ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
        cache: "no-store",
        signal: controller.signal,
      });
      if (response.status === 401 && this.refresh && !this.refreshed) {
        this.refreshed = true;
        this.accessToken = await this.refresh();
        this.didRefresh = true;
        return this.request(path, init);
      }
      if (!response.ok) throw new HevyApiError(response.status);
      return (await response.json()) as unknown;
    } finally {
      clearTimeout(timer);
    }
  }

  private async paginate(
    resource: "workouts" | "routines",
    maxPages: number,
    pageSize: number,
  ): Promise<unknown[]> {
    const payloads: unknown[] = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const payload = await this.request(`/v1/${resource}?page=${page}&pageSize=${pageSize}`);
      payloads.push(payload);
      const record =
        typeof payload === "object" && payload !== null
          ? (payload as Record<string, unknown>)
          : {};
      const items = Array.isArray(record[resource]) ? record[resource] : [];
      const pageCount = typeof record.page_count === "number" ? record.page_count : page;
      if (items.length === 0 || page >= pageCount) break;
    }
    return payloads;
  }

  /** Up to 100 most recent workouts (10 pages × pageSize cap 10). */
  fetchWorkouts(): Promise<unknown[]> {
    return this.paginate("workouts", 10, 10);
  }

  /** Up to 50 routines (5 pages × pageSize cap 10). */
  fetchRoutines(): Promise<unknown[]> {
    return this.paginate("routines", 5, 10);
  }

  /** Create a routine. Only call after explicit user approval + confirmation. */
  createRoutine(payload: unknown): Promise<unknown> {
    return this.request("/v1/routines", { method: "POST", body: payload });
  }

  /** Read back one routine by id (wrapped { routine: {...} }). */
  getRoutine(routineId: string): Promise<unknown> {
    return this.request(`/v1/routines/${encodeURIComponent(routineId)}`);
  }
}
