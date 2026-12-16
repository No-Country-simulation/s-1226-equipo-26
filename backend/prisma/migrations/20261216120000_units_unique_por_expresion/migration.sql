-- Unicidad de unidades por (edificio, torre, código), tratando "sin torre" como un valor más.
--
-- La migración inicial lo resolvía con UNIQUE NULLS NOT DISTINCT, que Prisma no sabe representar:
-- `prisma migrate dev` lo detectaba como drift y generaba un DROP del índice.
-- Un índice único por expresión da la misma garantía y Prisma lo ignora al comparar.
-- No borrar este índice aunque no figure en schema.prisma.
ALTER TABLE public.units DROP CONSTRAINT units_building_tower_code_unique;

CREATE UNIQUE INDEX units_building_tower_code_unique
  ON public.units (
    building_id,
    COALESCE(tower_id, '00000000-0000-0000-0000-000000000000'::uuid),
    code
  );
