import { Prisma } from '../generated/prisma/client.js';

// Detecta el SQLSTATE de un error de PostgreSQL envuelto por Prisma en una
// consulta cruda (código P2010), tanto en el formato directo como en el del
// adaptador PostgreSQL.
export function hasSqlState(
  error: unknown,
  state: string,
): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2010'
  ) {
    return false;
  }

  if (error.meta?.code === state) {
    return true;
  }

  const adapterError = error.meta?.driverAdapterError;

  if (
    typeof adapterError !== 'object' ||
    adapterError === null ||
    !('cause' in adapterError)
  ) {
    return false;
  }

  const cause = adapterError.cause;

  if (typeof cause !== 'object' || cause === null) {
    return false;
  }

  return (
    ('originalCode' in cause && cause.originalCode === state) ||
    ('code' in cause && cause.code === state)
  );
}
