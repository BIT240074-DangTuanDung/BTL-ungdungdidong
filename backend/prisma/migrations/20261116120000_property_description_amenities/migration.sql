BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE "public"."Property"
  ADD COLUMN "description" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "amenities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

COMMIT;
