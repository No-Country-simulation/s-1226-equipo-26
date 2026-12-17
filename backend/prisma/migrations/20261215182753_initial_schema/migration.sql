-- ED-112: migración inicial personalizada. Aplicar únicamente después de revisar.
BEGIN;

-- CreateEnum
CREATE TYPE "membership_role" AS ENUM ('owner', 'tenant');

-- CreateEnum
CREATE TYPE "visit_status" AS ENUM ('programada', 'en_curso', 'finalizada', 'vencida', 'cancelada');

-- CreateEnum
CREATE TYPE "qr_pass_status" AS ENUM ('emitido', 'usado', 'vencido', 'revocado');

-- CreateEnum
CREATE TYPE "access_direction" AS ENUM ('in', 'out');

-- CreateEnum
CREATE TYPE "reservation_status" AS ENUM ('confirmada', 'cancelada', 'completada');

-- CreateEnum
CREATE TYPE "delivery_status" AS ENUM ('recibido', 'notificado', 'retirado');

-- CreateEnum
CREATE TYPE "pickup_method" AS ENUM ('code', 'signature');

-- CreateEnum
CREATE TYPE "ticket_type" AS ENUM ('incidente', 'mantenimiento', 'solicitud');

-- CreateEnum
CREATE TYPE "ticket_priority" AS ENUM ('baja', 'media', 'alta');

-- CreateEnum
CREATE TYPE "ticket_status" AS ENUM ('nuevo', 'asignado', 'en_progreso', 'resuelto', 'cerrado');

-- CreateEnum
CREATE TYPE "attachment_kind" AS ENUM ('photo', 'signature', 'document');

-- CreateEnum
CREATE TYPE "actor_kind" AS ENUM ('user', 'system');

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "buildings" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "buildings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "units" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "tower_id" UUID,
    "code" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "people" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "people_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unit_memberships" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "role" "membership_role" NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,

    CONSTRAINT "unit_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "position" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shifts" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visits" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "authorized_by_person_id" UUID NOT NULL,
    "visitor_name" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3) NOT NULL,
    "recurrence" JSONB,
    "status" "visit_status" NOT NULL DEFAULT 'programada',

    CONSTRAINT "visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qr_passes" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "visit_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "manual_code_hash" TEXT NOT NULL,
    "valid_from" TIMESTAMPTZ(3) NOT NULL,
    "valid_to" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "status" "qr_pass_status" NOT NULL DEFAULT 'emitido',

    CONSTRAINT "qr_passes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_events" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "pass_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "direction" "access_direction" NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "access_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "spaces" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "capacity" INTEGER NOT NULL,
    "min_advance_minutes" INTEGER NOT NULL,
    "max_duration_minutes" INTEGER NOT NULL,
    "cancellation_limit_minutes" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "spaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reservations" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "reserved_by_person_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "guest_count" INTEGER NOT NULL,
    "status" "reservation_status" NOT NULL DEFAULT 'confirmada',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMPTZ(3),

    CONSTRAINT "reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deliveries" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "received_by_staff_id" UUID NOT NULL,
    "picked_up_by_staff_id" UUID,
    "description" TEXT,
    "carrier" TEXT,
    "tracking_number" TEXT,
    "status" "delivery_status" NOT NULL DEFAULT 'recibido',
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notified_at" TIMESTAMPTZ(3),
    "picked_up_at" TIMESTAMPTZ(3),
    "pickup_code_hash" TEXT,
    "pickup_method" "pickup_method",

    CONSTRAINT "deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tickets" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "created_by_person_id" UUID NOT NULL,
    "assigned_to_person_id" UUID,
    "type" "ticket_type" NOT NULL,
    "priority" "ticket_priority" NOT NULL,
    "status" "ticket_status" NOT NULL DEFAULT 'nuevo',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "sla_due_at" TIMESTAMPTZ(3),
    "resolved_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_comments" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "author_person_id" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attachments" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "ticket_id" UUID,
    "delivery_id" UUID,
    "uploaded_by_person_id" UUID NOT NULL,
    "kind" "attachment_kind" NOT NULL,
    "bucket" TEXT NOT NULL,
    "storage_path" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "events" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID,
    "unit_id" UUID,
    "actor_person_id" UUID,
    "actor_kind" "actor_kind" NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "auth_user_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "account_roles" (
    "org_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "role_code" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_roles_pkey" PRIMARY KEY ("org_id","account_id","role_code")
);

-- CreateTable
CREATE TABLE "towers" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "towers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organizations_name_key" ON "organizations"("name");

-- CreateIndex
CREATE UNIQUE INDEX "buildings_org_id_id_key" ON "buildings"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "buildings_org_id_name_key" ON "buildings"("org_id", "name");

-- CreateIndex
CREATE INDEX "units_org_id_building_id_tower_id_idx" ON "units"("org_id", "building_id", "tower_id");

-- CreateIndex
CREATE UNIQUE INDEX "units_org_id_building_id_id_key" ON "units"("org_id", "building_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "people_org_id_id_key" ON "people"("org_id", "id");

-- CreateIndex
CREATE INDEX "unit_memberships_org_id_building_id_unit_id_idx" ON "unit_memberships"("org_id", "building_id", "unit_id");

-- CreateIndex
CREATE INDEX "unit_memberships_org_id_person_id_idx" ON "unit_memberships"("org_id", "person_id");

-- CreateIndex
CREATE INDEX "staff_org_id_person_id_idx" ON "staff"("org_id", "person_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_org_id_building_id_id_key" ON "staff"("org_id", "building_id", "id");

-- CreateIndex
CREATE INDEX "shifts_org_id_building_id_starts_at_idx" ON "shifts"("org_id", "building_id", "starts_at");

-- CreateIndex
CREATE INDEX "shifts_staff_id_starts_at_idx" ON "shifts"("staff_id", "starts_at");

-- CreateIndex
CREATE INDEX "visits_org_id_building_id_valid_from_idx" ON "visits"("org_id", "building_id", "valid_from");

-- CreateIndex
CREATE INDEX "visits_unit_id_status_idx" ON "visits"("unit_id", "status");

-- CreateIndex
CREATE INDEX "visits_org_id_authorized_by_person_id_idx" ON "visits"("org_id", "authorized_by_person_id");

-- CreateIndex
CREATE UNIQUE INDEX "visits_org_id_building_id_unit_id_id_key" ON "visits"("org_id", "building_id", "unit_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "qr_passes_token_hash_key" ON "qr_passes"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "qr_passes_nonce_key" ON "qr_passes"("nonce");

-- CreateIndex
CREATE INDEX "qr_passes_visit_id_idx" ON "qr_passes"("visit_id");

-- CreateIndex
CREATE INDEX "qr_passes_org_id_building_id_status_idx" ON "qr_passes"("org_id", "building_id", "status");

-- CreateIndex
CREATE INDEX "qr_passes_org_id_building_id_manual_code_hash_idx" ON "qr_passes"("org_id", "building_id", "manual_code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "qr_passes_org_id_building_id_unit_id_id_key" ON "qr_passes"("org_id", "building_id", "unit_id", "id");

-- CreateIndex
CREATE INDEX "access_events_org_id_building_id_occurred_at_idx" ON "access_events"("org_id", "building_id", "occurred_at");

-- CreateIndex
CREATE INDEX "access_events_unit_id_occurred_at_idx" ON "access_events"("unit_id", "occurred_at");

-- CreateIndex
CREATE INDEX "access_events_staff_id_occurred_at_idx" ON "access_events"("staff_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "access_events_pass_id_direction_key" ON "access_events"("pass_id", "direction");

-- CreateIndex
CREATE UNIQUE INDEX "spaces_org_id_building_id_id_key" ON "spaces"("org_id", "building_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "spaces_building_id_name_key" ON "spaces"("building_id", "name");

-- CreateIndex
CREATE INDEX "reservations_org_id_building_id_starts_at_idx" ON "reservations"("org_id", "building_id", "starts_at");

-- CreateIndex
CREATE INDEX "reservations_space_id_starts_at_ends_at_idx" ON "reservations"("space_id", "starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "reservations_unit_id_status_idx" ON "reservations"("unit_id", "status");

-- CreateIndex
CREATE INDEX "reservations_org_id_reserved_by_person_id_idx" ON "reservations"("org_id", "reserved_by_person_id");

-- CreateIndex
CREATE INDEX "deliveries_org_id_building_id_status_idx" ON "deliveries"("org_id", "building_id", "status");

-- CreateIndex
CREATE INDEX "deliveries_unit_id_received_at_idx" ON "deliveries"("unit_id", "received_at");

-- CreateIndex
CREATE INDEX "deliveries_received_by_staff_id_idx" ON "deliveries"("received_by_staff_id");

-- CreateIndex
CREATE INDEX "deliveries_picked_up_by_staff_id_idx" ON "deliveries"("picked_up_by_staff_id");

-- CreateIndex
CREATE UNIQUE INDEX "deliveries_org_id_building_id_unit_id_id_key" ON "deliveries"("org_id", "building_id", "unit_id", "id");

-- CreateIndex
CREATE INDEX "tickets_org_id_building_id_status_idx" ON "tickets"("org_id", "building_id", "status");

-- CreateIndex
CREATE INDEX "tickets_unit_id_created_at_idx" ON "tickets"("unit_id", "created_at");

-- CreateIndex
CREATE INDEX "tickets_org_id_created_by_person_id_idx" ON "tickets"("org_id", "created_by_person_id");

-- CreateIndex
CREATE INDEX "tickets_org_id_assigned_to_person_id_idx" ON "tickets"("org_id", "assigned_to_person_id");

-- CreateIndex
CREATE INDEX "tickets_org_id_status_sla_due_at_idx" ON "tickets"("org_id", "status", "sla_due_at");

-- CreateIndex
CREATE UNIQUE INDEX "tickets_org_id_building_id_unit_id_id_key" ON "tickets"("org_id", "building_id", "unit_id", "id");

-- CreateIndex
CREATE INDEX "ticket_comments_ticket_id_created_at_idx" ON "ticket_comments"("ticket_id", "created_at");

-- CreateIndex
CREATE INDEX "ticket_comments_org_id_building_id_unit_id_idx" ON "ticket_comments"("org_id", "building_id", "unit_id");

-- CreateIndex
CREATE INDEX "ticket_comments_org_id_author_person_id_idx" ON "ticket_comments"("org_id", "author_person_id");

-- CreateIndex
CREATE INDEX "attachments_org_id_building_id_unit_id_idx" ON "attachments"("org_id", "building_id", "unit_id");

-- CreateIndex
CREATE INDEX "attachments_ticket_id_idx" ON "attachments"("ticket_id");

-- CreateIndex
CREATE INDEX "attachments_delivery_id_idx" ON "attachments"("delivery_id");

-- CreateIndex
CREATE INDEX "attachments_org_id_uploaded_by_person_id_idx" ON "attachments"("org_id", "uploaded_by_person_id");

-- CreateIndex
CREATE UNIQUE INDEX "attachments_bucket_storage_path_key" ON "attachments"("bucket", "storage_path");

-- CreateIndex
CREATE INDEX "events_org_id_occurred_at_idx" ON "events"("org_id", "occurred_at");

-- CreateIndex
CREATE INDEX "events_org_id_building_id_occurred_at_idx" ON "events"("org_id", "building_id", "occurred_at");

-- CreateIndex
CREATE INDEX "events_org_id_building_id_unit_id_occurred_at_idx" ON "events"("org_id", "building_id", "unit_id", "occurred_at");

-- CreateIndex
CREATE INDEX "events_org_id_entity_type_entity_id_occurred_at_idx" ON "events"("org_id", "entity_type", "entity_id", "occurred_at");

-- CreateIndex
CREATE INDEX "events_org_id_actor_person_id_occurred_at_idx" ON "events"("org_id", "actor_person_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_auth_user_id_key" ON "accounts"("auth_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_org_id_id_key" ON "accounts"("org_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_org_id_person_id_key" ON "accounts"("org_id", "person_id");

-- CreateIndex
CREATE INDEX "account_roles_role_code_idx" ON "account_roles"("role_code");

-- CreateIndex
CREATE UNIQUE INDEX "towers_org_id_building_id_id_key" ON "towers"("org_id", "building_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "towers_building_id_name_key" ON "towers"("building_id", "name");

-- AddForeignKey
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_org_id_building_id_fkey" FOREIGN KEY ("org_id", "building_id") REFERENCES "buildings"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_org_id_building_id_tower_id_fkey" FOREIGN KEY ("org_id", "building_id", "tower_id") REFERENCES "towers"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "people" ADD CONSTRAINT "people_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "unit_memberships" ADD CONSTRAINT "unit_memberships_org_id_building_id_unit_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id") REFERENCES "units"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "unit_memberships" ADD CONSTRAINT "unit_memberships_org_id_person_id_fkey" FOREIGN KEY ("org_id", "person_id") REFERENCES "people"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "staff" ADD CONSTRAINT "staff_org_id_building_id_fkey" FOREIGN KEY ("org_id", "building_id") REFERENCES "buildings"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "staff" ADD CONSTRAINT "staff_org_id_person_id_fkey" FOREIGN KEY ("org_id", "person_id") REFERENCES "people"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_org_id_building_id_staff_id_fkey" FOREIGN KEY ("org_id", "building_id", "staff_id") REFERENCES "staff"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_org_id_building_id_unit_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id") REFERENCES "units"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_org_id_authorized_by_person_id_fkey" FOREIGN KEY ("org_id", "authorized_by_person_id") REFERENCES "people"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "qr_passes" ADD CONSTRAINT "qr_passes_org_id_building_id_unit_id_visit_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id", "visit_id") REFERENCES "visits"("org_id", "building_id", "unit_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "qr_passes" ADD CONSTRAINT "qr_passes_org_id_building_id_unit_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id") REFERENCES "units"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_org_id_building_id_unit_id_pass_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id", "pass_id") REFERENCES "qr_passes"("org_id", "building_id", "unit_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_org_id_building_id_staff_id_fkey" FOREIGN KEY ("org_id", "building_id", "staff_id") REFERENCES "staff"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "access_events" ADD CONSTRAINT "access_events_org_id_building_id_unit_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id") REFERENCES "units"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_org_id_building_id_fkey" FOREIGN KEY ("org_id", "building_id") REFERENCES "buildings"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_org_id_building_id_space_id_fkey" FOREIGN KEY ("org_id", "building_id", "space_id") REFERENCES "spaces"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_org_id_building_id_unit_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id") REFERENCES "units"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_org_id_reserved_by_person_id_fkey" FOREIGN KEY ("org_id", "reserved_by_person_id") REFERENCES "people"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_org_id_building_id_unit_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id") REFERENCES "units"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_org_id_building_id_received_by_staff_id_fkey" FOREIGN KEY ("org_id", "building_id", "received_by_staff_id") REFERENCES "staff"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_org_id_building_id_picked_up_by_staff_id_fkey" FOREIGN KEY ("org_id", "building_id", "picked_up_by_staff_id") REFERENCES "staff"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_org_id_building_id_unit_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id") REFERENCES "units"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_org_id_created_by_person_id_fkey" FOREIGN KEY ("org_id", "created_by_person_id") REFERENCES "people"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_org_id_assigned_to_person_id_fkey" FOREIGN KEY ("org_id", "assigned_to_person_id") REFERENCES "people"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ticket_comments" ADD CONSTRAINT "ticket_comments_org_id_building_id_unit_id_ticket_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id", "ticket_id") REFERENCES "tickets"("org_id", "building_id", "unit_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "ticket_comments" ADD CONSTRAINT "ticket_comments_org_id_author_person_id_fkey" FOREIGN KEY ("org_id", "author_person_id") REFERENCES "people"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_org_id_building_id_unit_id_ticket_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id", "ticket_id") REFERENCES "tickets"("org_id", "building_id", "unit_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_org_id_building_id_unit_id_delivery_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id", "delivery_id") REFERENCES "deliveries"("org_id", "building_id", "unit_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_org_id_uploaded_by_person_id_fkey" FOREIGN KEY ("org_id", "uploaded_by_person_id") REFERENCES "people"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_org_id_building_id_fkey" FOREIGN KEY ("org_id", "building_id") REFERENCES "buildings"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_org_id_building_id_unit_id_fkey" FOREIGN KEY ("org_id", "building_id", "unit_id") REFERENCES "units"("org_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_org_id_actor_person_id_fkey" FOREIGN KEY ("org_id", "actor_person_id") REFERENCES "people"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_org_id_person_id_fkey" FOREIGN KEY ("org_id", "person_id") REFERENCES "people"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_roles" ADD CONSTRAINT "account_roles_org_id_account_id_fkey" FOREIGN KEY ("org_id", "account_id") REFERENCES "accounts"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_roles" ADD CONSTRAINT "account_roles_role_code_fkey" FOREIGN KEY ("role_code") REFERENCES "roles"("code") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "towers" ADD CONSTRAINT "towers_org_id_building_id_fkey" FOREIGN KEY ("org_id", "building_id") REFERENCES "buildings"("org_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ED-112: restricciones adicionales (después del DDL generado por Prisma).
-- Los intervalos se interpretan como [inicio, fin); fin NULL = sin vencimiento.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Estructura y membresías.
ALTER TABLE public.units
  ADD CONSTRAINT units_building_tower_code_unique
  UNIQUE NULLS NOT DISTINCT (building_id, tower_id, code);

-- Debe coincidir con @@unique([orgId, buildingId, personId]) en Staff.
CREATE UNIQUE INDEX "staff_org_id_building_id_person_id_key"
  ON public.staff (org_id, building_id, person_id);

ALTER TABLE public.unit_memberships
  ADD CONSTRAINT unit_memberships_valid_period
  CHECK (valid_to IS NULL OR valid_to > valid_from);
ALTER TABLE public.unit_memberships
  ADD CONSTRAINT unit_memberships_no_overlap
  EXCLUDE USING gist (
    unit_id WITH =, person_id WITH =, role WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

ALTER TABLE public.shifts
  ADD CONSTRAINT shifts_valid_period CHECK (ends_at > starts_at);

-- Visitas y accesos.
ALTER TABLE public.visits
  ADD CONSTRAINT visits_valid_period CHECK (valid_to > valid_from),
  ADD CONSTRAINT visits_reason_not_blank CHECK (btrim(reason) <> '');

ALTER TABLE public.qr_passes
  ADD CONSTRAINT qr_passes_valid_period CHECK (valid_to > valid_from),
  ADD CONSTRAINT qr_passes_used_status CHECK (
    (status = 'usado' AND used_at IS NOT NULL)
    OR (status <> 'usado' AND used_at IS NULL)
  ),
  ADD CONSTRAINT qr_passes_used_in_period CHECK (
    used_at IS NULL OR (used_at >= valid_from AND used_at < valid_to)
  );

ALTER TABLE public.access_events
  ADD CONSTRAINT access_events_valid_closure CHECK (
    closed_at IS NULL OR (direction = 'in' AND closed_at >= occurred_at)
  );

-- Espacios y reservas.
ALTER TABLE public.spaces
  ADD CONSTRAINT spaces_valid_rules CHECK (
    capacity > 0 AND min_advance_minutes >= 0
    AND max_duration_minutes > 0 AND cancellation_limit_minutes >= 0
  );

ALTER TABLE public.reservations
  ADD CONSTRAINT reservations_valid_period CHECK (ends_at > starts_at),
  ADD CONSTRAINT reservations_guest_count_positive CHECK (guest_count > 0),
  ADD CONSTRAINT reservations_cancelled_consistency CHECK (
    (status = 'cancelada' AND cancelled_at IS NOT NULL)
    OR (status <> 'cancelada' AND cancelled_at IS NULL)
  );
ALTER TABLE public.reservations
  ADD CONSTRAINT reservations_no_overlap
  EXCLUDE USING gist (
    space_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status <> 'cancelada');

-- Entregas: los datos de retiro son obligatorios al retirar.
-- La comprobación real de código/firma se realiza en el servicio del módulo.
ALTER TABLE public.deliveries
  ADD CONSTRAINT deliveries_pickup_consistency CHECK (
    (status = 'retirado' AND picked_up_by_staff_id IS NOT NULL
      AND picked_up_at IS NOT NULL AND pickup_method IS NOT NULL)
    OR (status <> 'retirado' AND picked_up_by_staff_id IS NULL
      AND picked_up_at IS NULL AND pickup_method IS NULL)
  ),
  ADD CONSTRAINT deliveries_notification_consistency CHECK (
    status <> 'notificado' OR notified_at IS NOT NULL
  ),
  ADD CONSTRAINT deliveries_valid_dates CHECK (
    (notified_at IS NULL OR notified_at >= received_at)
    AND (picked_up_at IS NULL OR picked_up_at >= received_at)
    AND (notified_at IS NULL OR picked_up_at IS NULL OR picked_up_at >= notified_at)
  );

-- Tickets y adjuntos.
CREATE FUNCTION public.prevent_ticket_type_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.type IS DISTINCT FROM OLD.type THEN
    RAISE EXCEPTION 'Ticket type is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER tickets_type_immutable
  BEFORE UPDATE OF type ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION public.prevent_ticket_type_change();

ALTER TABLE public.attachments
  ADD CONSTRAINT attachments_single_parent CHECK (
    (ticket_id IS NOT NULL AND delivery_id IS NULL)
    OR (ticket_id IS NULL AND delivery_id IS NOT NULL)
  ),
  ADD CONSTRAINT attachments_positive_size CHECK (size_bytes > 0);

-- Auditoría: el actor de sistema se identifica explícitamente por actor_kind.
ALTER TABLE public.events
  ADD CONSTRAINT events_actor_consistency CHECK (
    (actor_kind = 'user' AND actor_person_id IS NOT NULL)
    OR (actor_kind = 'system' AND actor_person_id IS NULL)
  ),
  ADD CONSTRAINT events_unit_requires_building CHECK (
    unit_id IS NULL OR building_id IS NOT NULL
  );

CREATE FUNCTION public.prevent_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Events are append-only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER events_append_only
  BEFORE UPDATE OR DELETE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_event_mutation();
CREATE TRIGGER events_no_truncate
  BEFORE TRUNCATE ON public.events
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_event_mutation();

-- Base segura de RLS: sin políticas, el acceso normal queda denegado.
-- ED-113 añadirá los GRANT, políticas, roles de conexión y funciones de ámbito.
-- postgres/superusuarios y BYPASSRLS siguen fuera de RLS; no son el rol final de API.
DO $$
DECLARE
  t text;
  r text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'organizations', 'buildings', 'units', 'people', 'unit_memberships',
    'staff', 'shifts', 'visits', 'qr_passes', 'access_events', 'spaces',
    'reservations', 'deliveries', 'tickets', 'ticket_comments', 'attachments',
    'events', 'accounts', 'roles', 'account_roles', 'towers'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
  -- Revocación adicional para roles Supabase presentes; el rol dedicado de API
  -- se creará con permisos mínimos en ED-113, sin UPDATE/DELETE/TRUNCATE de events.
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.events FROM %I', r);
    END IF;
  END LOOP;
END;
$$;

-- Publicación de cambios de Postgres (no levanta el servicio Realtime por sí sola).
-- Se crea si no existe, también para bases de prueba nuevas.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime') THEN
    EXECUTE 'CREATE PUBLICATION supabase_realtime FOR TABLE public.events, public.access_events';
  ELSE
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'events') THEN
      EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.events';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'access_events') THEN
      EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.access_events';
    END IF;
  END IF;
END;
$$;

COMMIT;
