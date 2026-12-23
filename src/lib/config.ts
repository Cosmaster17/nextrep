export const HEVY_SCOPES = ["read-workout", "read-routine", "modify-routine"] as const;

export interface HevyConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  encryptionKey: string;
  appUrl: string;
}

export type HevyConfigResult =
  | { ok: true; config: HevyConfig }
  | { ok: false; missing: string[] };

export function getHevyConfig(): HevyConfigResult {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const values = {
    HEVY_CLIENT_ID: process.env.HEVY_CLIENT_ID,
    HEVY_CLIENT_SECRET: process.env.HEVY_CLIENT_SECRET,
    TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY,
  };
  const missing = Object.entries(values)
    .filter(([, value]) => !value)
    .map(([name]) => name);

  if (missing.length > 0) return { ok: false, missing };

  return {
    ok: true,
    config: {
      clientId: values.HEVY_CLIENT_ID!,
      clientSecret: values.HEVY_CLIENT_SECRET!,
      redirectUri:
        process.env.HEVY_REDIRECT_URI || `${appUrl.replace(/\/$/, "")}/api/hevy/callback`,
      encryptionKey: values.TOKEN_ENCRYPTION_KEY!,
      appUrl,
    },
  };
}

export function isHevyConfigured(): boolean {
  return getHevyConfig().ok;
}
