import { ResidentPreauthorizationForm } from '@/features/resident/components/resident-preauthorization-form';

export const instant = false;

export default function NewVisitPage() {
  return <ResidentPreauthorizationForm mode="single" />;
}
