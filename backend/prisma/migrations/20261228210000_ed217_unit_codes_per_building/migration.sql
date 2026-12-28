BEGIN;

-- Los 30 registros de prueba de Torre B usan los mismos códigos que Torre A.
-- Se conservan sus UUID y vínculos; solo se distingue su código con el prefijo B-.
UPDATE public.units
SET code = 'B-' || code
WHERE building_id = 'ed1f1000-0000-4000-8000-000000000010'::uuid
  AND tower_id = 'ed1f1000-0000-4000-8000-000000000021'::uuid
  AND id BETWEEN 'ed1f1000-0000-4000-8000-000000000131'::uuid
             AND 'ed1f1000-0000-4000-8000-000000000160'::uuid
  AND code ~ '^[0-9]+$';

-- Otros duplicados requieren una decisión humana sobre el código definitivo.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.units
    GROUP BY building_id, code
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'ED-217: hay códigos de unidad repetidos dentro de un edificio; corríjalos antes de aplicar la migración';
  END IF;
END $$;

DROP INDEX public.units_building_tower_code_unique;
CREATE UNIQUE INDEX units_building_code_unique
  ON public.units (building_id, code);

COMMIT;
