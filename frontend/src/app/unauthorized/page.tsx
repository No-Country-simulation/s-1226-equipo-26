import { AccessDenied } from '@/features/auth/components/access-denied';

export const metadata = {
  title: '403 Acceso Denegado | EdiFlow',
  description: 'Sin permisos para acceder a esta superficie',
};

export default function UnauthorizedPage() {
  return <AccessDenied />;
}
