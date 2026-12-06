import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_variations_attributes_type" ADD VALUE 'packaging' BEFORE 'packaging_kg';`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "variations_attributes" ALTER COLUMN "type" SET DATA TYPE text;
  DROP TYPE "public"."enum_variations_attributes_type";
  CREATE TYPE "public"."enum_variations_attributes_type" AS ENUM('thickness', 'size', 'length', 'area', 'colour', 'quantity', 'packaging_kg', 'packaging_litres', 'sheet', 'per_m2', 'door_opening', 'door_dimensions', 'eyelet', 'other');
  ALTER TABLE "variations_attributes" ALTER COLUMN "type" SET DATA TYPE "public"."enum_variations_attributes_type" USING "type"::"public"."enum_variations_attributes_type";`)
}
