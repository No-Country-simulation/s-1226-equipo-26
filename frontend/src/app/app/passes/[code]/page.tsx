import { ResidentPass } from '@/features/resident/components/resident-pass';

export const instant = false;

export default async function ResidentPassPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  return (
    <ResidentPass
      visitId={typeof query.visitId === 'string' ? query.visitId : undefined}
      passId={typeof query.passId === 'string' ? query.passId : undefined}
    />
  );
}
