import { DemoDashboard } from "@/components/DemoDashboard";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ oauth?: string }>;
}) {
  const params = await searchParams;
  return <DemoDashboard oauthStatus={params.oauth} />;
}
