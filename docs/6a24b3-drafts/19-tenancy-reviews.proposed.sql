-- TroHome migration proposal for approval. No existing review rows are modified.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."Review"
  ADD COLUMN "tenancyId" UUID,
  ALTER COLUMN "contractId" DROP NOT NULL;

CREATE UNIQUE INDEX "Review_tenancyId_key"
  ON public."Review" ("tenancyId");

ALTER TABLE public."Review"
  ADD CONSTRAINT "Review_tenancyId_roomId_tenantId_fkey"
    FOREIGN KEY ("tenancyId", "roomId", "tenantId")
    REFERENCES public."Tenancy" ("id", "roomId", "tenantId")
    ON UPDATE CASCADE ON DELETE RESTRICT,
  ADD CONSTRAINT "Review_source_required"
    CHECK ("contractId" IS NOT NULL OR "tenancyId" IS NOT NULL);

COMMIT;
