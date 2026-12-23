import { cookies } from "next/headers";
import { DemoDashboard } from "@/components/DemoDashboard";
import { HEVY_SESSION_COOKIE } from "@/lib/hevy-session";

export const dynamic = "force-dynamic";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ oauth?: string }>;
}) {
  const params = await searchParams;
  const cookieStore = await cookies();
  const hasSession = Boolean(cookieStore.get(HEVY_SESSION_COOKIE)?.value);
  return <DemoDashboard oauthStatus={params.oauth} hasSession={hasSession} />;
}
