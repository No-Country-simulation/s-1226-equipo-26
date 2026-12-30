-- Solo para PostgreSQL LOCAL de desarrollo, ejecutado como postgres.
-- Los datos de prueba se deshacen con ROLLBACK al terminar.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  oa uuid := gen_random_uuid();
  oc uuid := gen_random_uuid();
  ba uuid := gen_random_uuid();
  bc uuid := gen_random_uuid();
  ta uuid := gen_random_uuid();
  tb uuid := gen_random_uuid();
  ua uuid := gen_random_uuid();
  un uuid := gen_random_uuid();
  pa uuid := gen_random_uuid();
  sa uuid := gen_random_uuid();
  sp uuid := gen_random_uuid();
  ev uuid := gen_random_uuid();
  t1 timestamptz := '2030-01-01 10:00:00+00';
  t2 timestamptz := '2030-01-01 12:00:00+00';
  t3 timestamptz := '2030-01-01 14:00:00+00';
  d1 date := '2030-01-01';
  d2 date := '2030-02-01';
  checked_constraint text;
BEGIN
  INSERT INTO public.organizations (id,name) VALUES (oa,'test-'||oa),(oc,'test-'||oc);
  INSERT INTO public.buildings (id,org_id,name,address) VALUES (ba,oa,'Andes','test'),(bc,oc,'C','test');
  INSERT INTO public.towers (id,org_id,building_id,name) VALUES (ta,oa,ba,'A'),(tb,oa,ba,'B');
  INSERT INTO public.units (id,org_id,building_id,tower_id,code)
    VALUES (ua,oa,ba,ta,'101'),(gen_random_uuid(),oa,ba,tb,'B-101'),(un,oa,ba,NULL,'SIN-TORRE');
  RAISE NOTICE 'OK: códigos distintos por edificio';
  BEGIN
    INSERT INTO public.units (id,org_id,building_id,tower_id,code) VALUES (gen_random_uuid(),oa,ba,NULL,'101');
    RAISE EXCEPTION 'FALLO: código duplicado sin torre aceptado';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS checked_constraint = CONSTRAINT_NAME;
    IF checked_constraint <> 'units_building_code_unique' THEN RAISE; END IF;
    RAISE NOTICE 'OK: duplicado entre torre y sin torre rechazado';
  END;
  BEGIN
    INSERT INTO public.units (id,org_id,building_id,tower_id,code) VALUES (gen_random_uuid(),oa,ba,tb,'101');
    RAISE EXCEPTION 'FALLO: código duplicado entre torres aceptado';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS checked_constraint = CONSTRAINT_NAME;
    IF checked_constraint <> 'units_building_code_unique' THEN RAISE; END IF;
    RAISE NOTICE 'OK: duplicado entre torres rechazado';
  END;
  BEGIN
    INSERT INTO public.units (id,org_id,building_id,code) VALUES (gen_random_uuid(),oa,bc,'999');
    RAISE EXCEPTION 'FALLO: cruce entre organizaciones aceptado';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS checked_constraint = CONSTRAINT_NAME;
    IF checked_constraint <> 'units_org_id_building_id_fkey' THEN RAISE; END IF;
    RAISE NOTICE 'OK: clave foranea compuesta rechaza cruce entre organizaciones';
  END;
  INSERT INTO public.people (id,org_id,full_name) VALUES (pa,oa,'Persona de prueba');
  INSERT INTO public.staff (id,org_id,building_id,person_id,position) VALUES (sa,oa,ba,pa,'porter');
  BEGIN
    INSERT INTO public.staff (id,org_id,building_id,person_id,position) VALUES (gen_random_uuid(),oa,ba,pa,'porter');
    RAISE EXCEPTION 'FALLO: asignacion staff duplicada aceptada';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS checked_constraint = CONSTRAINT_NAME;
    IF checked_constraint <> 'staff_org_id_building_id_person_id_key' THEN RAISE; END IF;
    RAISE NOTICE 'OK: staff duplicado rechazado';
  END;
  BEGIN
    INSERT INTO public.shifts (id,org_id,building_id,staff_id,starts_at,ends_at) VALUES (gen_random_uuid(),oa,ba,sa,t2,t1);
    RAISE EXCEPTION 'FALLO: turno invertido aceptado';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS checked_constraint = CONSTRAINT_NAME;
    IF checked_constraint <> 'shifts_valid_period' THEN RAISE; END IF;
    RAISE NOTICE 'OK: turno invertido rechazado';
  END;
  INSERT INTO public.unit_memberships (id,org_id,building_id,unit_id,person_id,role,valid_from,valid_to)
    VALUES (gen_random_uuid(),oa,ba,ua,pa,'owner',d1,d2),(gen_random_uuid(),oa,ba,ua,pa,'owner',d2,NULL);
  BEGIN
    INSERT INTO public.unit_memberships (id,org_id,building_id,unit_id,person_id,role,valid_from,valid_to)
      VALUES (gen_random_uuid(),oa,ba,ua,pa,'owner',d1+1,d2+1);
    RAISE EXCEPTION 'FALLO: membresia superpuesta aceptada';
  EXCEPTION WHEN exclusion_violation THEN
    GET STACKED DIAGNOSTICS checked_constraint = CONSTRAINT_NAME;
    IF checked_constraint <> 'unit_memberships_no_overlap' THEN RAISE; END IF;
    RAISE NOTICE 'OK: membresias consecutivas admitidas y superpuestas rechazadas';
  END;
  INSERT INTO public.spaces (id,org_id,building_id,name,capacity,min_advance_minutes,max_duration_minutes,cancellation_limit_minutes)
    VALUES (sp,oa,ba,'SUM',10,0,240,0);
  INSERT INTO public.reservations (id,org_id,building_id,unit_id,space_id,reserved_by_person_id,starts_at,ends_at,guest_count)
    VALUES (gen_random_uuid(),oa,ba,ua,sp,pa,t1,t2,1),(gen_random_uuid(),oa,ba,ua,sp,pa,t2,t3,1);
  BEGIN
    INSERT INTO public.reservations (id,org_id,building_id,unit_id,space_id,reserved_by_person_id,starts_at,ends_at,guest_count)
      VALUES (gen_random_uuid(),oa,ba,ua,sp,pa,t1+interval '1 hour',t2+interval '1 hour',1);
    RAISE EXCEPTION 'FALLO: reserva superpuesta aceptada';
  EXCEPTION WHEN exclusion_violation THEN
    GET STACKED DIAGNOSTICS checked_constraint = CONSTRAINT_NAME;
    IF checked_constraint <> 'reservations_no_overlap' THEN RAISE; END IF;
    RAISE NOTICE 'OK: reservas consecutivas admitidas y superpuestas rechazadas';
  END;
  INSERT INTO public.reservations (id,org_id,building_id,unit_id,space_id,reserved_by_person_id,starts_at,ends_at,guest_count,status,cancelled_at)
    VALUES (gen_random_uuid(),oa,ba,ua,sp,pa,t1,t2,1,'cancelada',t1-interval '1 day');
  RAISE NOTICE 'OK: reserva cancelada no bloquea horarios';
  BEGIN
    INSERT INTO public.events (id,org_id,unit_id,actor_kind,entity_type,entity_id,action,payload)
      VALUES (gen_random_uuid(),oa,ua,'system','unit',ua,'created','{}');
    RAISE EXCEPTION 'FALLO: evento con unidad sin edificio aceptado';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS checked_constraint = CONSTRAINT_NAME;
    IF checked_constraint <> 'events_unit_requires_building' THEN RAISE; END IF;
    RAISE NOTICE 'OK: evento con unidad sin edificio rechazado';
  END;
  INSERT INTO public.events (id,org_id,building_id,unit_id,actor_person_id,actor_kind,entity_type,entity_id,action,payload)
    VALUES (ev,oa,ba,ua,pa,'user','unit',ua,'created','{}');
  BEGIN
    UPDATE public.events SET action='changed' WHERE id=ev;
    RAISE EXCEPTION 'FALLO: UPDATE permitido';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    RAISE NOTICE 'OK: UPDATE de events rechazado';
  END;
  BEGIN
    DELETE FROM public.events WHERE id=ev;
    RAISE EXCEPTION 'FALLO: DELETE permitido';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    RAISE NOTICE 'OK: DELETE de events rechazado';
  END;
  BEGIN
    TRUNCATE TABLE public.events;
    RAISE EXCEPTION 'FALLO: TRUNCATE permitido';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    RAISE NOTICE 'OK: TRUNCATE de events rechazado';
  END;
  IF NOT EXISTS (SELECT 1 FROM public.events WHERE id=ev AND action='created') THEN
    RAISE EXCEPTION 'FALLO: evento original no existe';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=ANY(ARRAY['organizations','buildings','units','people','unit_memberships','staff','shifts','visits','qr_passes','access_events','spaces','reservations','deliveries','tickets','ticket_comments','attachments','events','accounts','roles','account_roles','towers']) AND c.relrowsecurity AND c.relforcerowsecurity) <> 21 THEN
    RAISE EXCEPTION 'FALLO: falta ENABLE/FORCE RLS en una tabla';
  END IF;
  RAISE NOTICE 'OK: 21 tablas con ENABLE y FORCE RLS (no prueba permisos efectivos)';
  IF (SELECT count(*) FROM pg_catalog.pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename IN ('events','access_events')) <> 2 THEN
    RAISE EXCEPTION 'FALLO: faltan tablas en supabase_realtime';
  END IF;
  RAISE NOTICE 'OK: events y access_events en publicacion';
  RAISE NOTICE 'PRUEBAS DE INTEGRIDAD COMPLETADAS; no equivalen a pruebas de RBAC/RLS';
END;
$$;
ROLLBACK;
