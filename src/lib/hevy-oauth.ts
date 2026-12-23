import { HEVY_SCOPES, type HevyConfig } from "./config";

export interface HevyTokenBundle {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  userId?: string;
  username?: string;
  profilePicture?: string;
  scope?: string;
  /** Supabase users.id once persisted; absent in legacy cookie sessions. */
  dbUserId?: string;
}

interface HevyTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  user_id?: string;
  username?: string;
  profile_picture?: string;
  profile_pic?: string;
  scope?: string;
}

export function buildAuthorizeUrl(config: HevyConfig, state: string): string {
  const url = new URL("https://hevy.com/oauth/authorize");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("scope", HEVY_SCOPES.join(" "));
  return url.toString();
}

async function requestTokens(config: HevyConfig, body: URLSearchParams): Promise<HevyTokenBundle> {
  const response = await fetch("https://hevy.com/api/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });

  if (!response.ok) {
    // Do not include provider response bodies in logs: they may contain sensitive detail.
    throw new Error(`Hevy token request failed with status ${response.status}.`);
  }

  const data = (await response.json()) as HevyTokenResponse;
  if (!data.access_token || !data.refresh_token) {
    throw new Error("Hevy token response did not include both access and refresh tokens.");
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: new Date(Date.now() + (data.expires_in ?? 3600) * 1000).toISOString(),
    userId: data.user_id,
    username: data.username,
    profilePicture: data.profile_picture ?? data.profile_pic,
    scope: data.scope,
  };
}

export function exchangeAuthorizationCode(config: HevyConfig, code: string): Promise<HevyTokenBundle> {
  return requestTokens(
    config,
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
    }),
  );
}

/**
 * Refresh tokens rotate and are single-use. Production code must serialize
 * refreshes per user with a database lock and persist the new bundle atomically
 * before using the new access token.
 */
export function refreshAccessToken(config: HevyConfig, refreshToken: string): Promise<HevyTokenBundle> {
  return requestTokens(
    config,
    new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }),
  );
}
