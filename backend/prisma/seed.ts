// Seed de datos de desarrollo y demo.
// Se ejecuta con `npx prisma db seed` (configurado en prisma.config.ts).

async function main() {
  // Pendiente: se completa cuando el ERD esté aprobado (Gate G0).
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
