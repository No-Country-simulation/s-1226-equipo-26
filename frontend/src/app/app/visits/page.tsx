import { ResidentVisits } from '@/features/resident/components/resident-visits';

export const instant = false;

export default async function ResidentVisitsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  return <ResidentVisits created={params.created === '1'} />;
}
