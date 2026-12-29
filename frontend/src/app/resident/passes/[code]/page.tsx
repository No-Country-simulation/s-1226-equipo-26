import { ResidentPass } from '@/features/resident/components/resident-pass';

export const instant = false;

export default async function ResidentPassPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <ResidentPass code={code} />;
}
