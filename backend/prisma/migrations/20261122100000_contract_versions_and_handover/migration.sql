BEGIN;

-- CreateEnum
CREATE TYPE "ContractChangeKind" AS ENUM ('TERMS', 'RENEWAL', 'TERMINATION');

-- CreateEnum
CREATE TYPE "ContractChangeStatus" AS ENUM ('PENDING', 'ACCEPTED', 'APPLIED', 'REJECTED', 'WITHDRAWN', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ContractParty" AS ENUM ('HOST', 'TENANT');

-- CreateEnum
CREATE TYPE "ContractHandoverKind" AS ENUM ('CHECK_IN', 'CHECK_OUT');

-- CreateEnum
CREATE TYPE "ContractHandoverDecision" AS ENUM ('CONFIRMED', 'DISPUTED');

-- CreateTable
CREATE TABLE "ContractVersion" (
    "id" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "contentHash" VARCHAR(64) NOT NULL,
    "publishedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractVersionReceipt" (
    "versionId" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractVersionReceipt_pkey" PRIMARY KEY ("versionId")
);

-- CreateTable
CREATE TABLE "ContractChangeRequest" (
    "id" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "baseVersionId" UUID NOT NULL,
    "proposedById" UUID NOT NULL,
    "proposedBy" "ContractParty" NOT NULL,
    "kind" "ContractChangeKind" NOT NULL,
    "proposal" JSONB NOT NULL,
    "requestKey" VARCHAR(100) NOT NULL,
    "status" "ContractChangeStatus" NOT NULL DEFAULT 'PENDING',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "decidedById" UUID,
    "decisionNote" VARCHAR(1000),
    "documentRef" VARCHAR(200),
    "decidedAt" TIMESTAMPTZ(3),
    "appliedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractHandover" (
    "id" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "tenancyId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "changeId" UUID,
    "createdById" UUID NOT NULL,
    "kind" "ContractHandoverKind" NOT NULL,
    "number" INTEGER NOT NULL,
    "actualOn" DATE NOT NULL,
    "condition" VARCHAR(2000) NOT NULL,
    "items" JSONB NOT NULL,
    "keys" VARCHAR(500) NOT NULL,
    "electricity" DECIMAL(14,3) NOT NULL,
    "water" DECIMAL(14,3) NOT NULL,
    "requestKey" VARCHAR(100) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractHandover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractHandoverConfirmation" (
    "handoverId" UUID NOT NULL,
    "party" "ContractParty" NOT NULL,
    "actorId" UUID NOT NULL,
    "decision" "ContractHandoverDecision" NOT NULL,
    "note" VARCHAR(1000) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractHandoverConfirmation_pkey" PRIMARY KEY ("handoverId","party")
);

-- CreateIndex
CREATE UNIQUE INDEX "ContractVersion_contractId_number_key" ON "ContractVersion"("contractId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "ContractVersion_id_contractId_key" ON "ContractVersion"("id", "contractId");

-- CreateIndex
CREATE INDEX "ContractChangeRequest_contractId_createdAt_idx" ON "ContractChangeRequest"("contractId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ContractChangeRequest_contractId_requestKey_key" ON "ContractChangeRequest"("contractId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "ContractChangeRequest_id_contractId_key" ON "ContractChangeRequest"("id", "contractId");

-- CreateIndex
CREATE UNIQUE INDEX "ContractHandover_contractId_requestKey_key" ON "ContractHandover"("contractId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "ContractHandover_contractId_kind_number_key" ON "ContractHandover"("contractId", "kind", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Tenancy_id_roomId_tenantId_key" ON "Tenancy"("id", "roomId", "tenantId");

-- AddForeignKey
ALTER TABLE "ContractVersion" ADD CONSTRAINT "ContractVersion_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractVersion" ADD CONSTRAINT "ContractVersion_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractVersionReceipt" ADD CONSTRAINT "ContractVersionReceipt_versionId_contractId_fkey" FOREIGN KEY ("versionId", "contractId") REFERENCES "ContractVersion"("id", "contractId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractVersionReceipt" ADD CONSTRAINT "ContractVersionReceipt_contractId_tenantId_fkey" FOREIGN KEY ("contractId", "tenantId") REFERENCES "Contract"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractVersionReceipt" ADD CONSTRAINT "ContractVersionReceipt_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractVersionReceipt" ADD CONSTRAINT "ContractVersionReceipt_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractChangeRequest" ADD CONSTRAINT "ContractChangeRequest_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractChangeRequest" ADD CONSTRAINT "ContractChangeRequest_baseVersionId_contractId_fkey" FOREIGN KEY ("baseVersionId", "contractId") REFERENCES "ContractVersion"("id", "contractId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractChangeRequest" ADD CONSTRAINT "ContractChangeRequest_proposedById_fkey" FOREIGN KEY ("proposedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractChangeRequest" ADD CONSTRAINT "ContractChangeRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractHandover" ADD CONSTRAINT "ContractHandover_contractId_roomId_tenantId_fkey" FOREIGN KEY ("contractId", "roomId", "tenantId") REFERENCES "Contract"("id", "roomId", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractHandover" ADD CONSTRAINT "ContractHandover_tenancyId_roomId_tenantId_fkey" FOREIGN KEY ("tenancyId", "roomId", "tenantId") REFERENCES "Tenancy"("id", "roomId", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractHandover" ADD CONSTRAINT "ContractHandover_versionId_contractId_fkey" FOREIGN KEY ("versionId", "contractId") REFERENCES "ContractVersion"("id", "contractId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractHandover" ADD CONSTRAINT "ContractHandover_changeId_contractId_fkey" FOREIGN KEY ("changeId", "contractId") REFERENCES "ContractChangeRequest"("id", "contractId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractHandover" ADD CONSTRAINT "ContractHandover_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractHandoverConfirmation" ADD CONSTRAINT "ContractHandoverConfirmation_handoverId_fkey" FOREIGN KEY ("handoverId") REFERENCES "ContractHandover"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractHandoverConfirmation" ADD CONSTRAINT "ContractHandoverConfirmation_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "ContractChangeRequest_one_open" ON "ContractChangeRequest" ("contractId")
  WHERE "status" IN ('PENDING', 'ACCEPTED');

ALTER TABLE "ContractVersion" ADD CONSTRAINT "ContractVersion_content" CHECK (
  "number" >= 1 AND jsonb_typeof("content") = 'object' AND "contentHash" ~ '^[a-f0-9]{64}$'
);
ALTER TABLE "ContractChangeRequest" ADD CONSTRAINT "ContractChangeRequest_state" CHECK (
  jsonb_typeof("proposal") = 'object' AND ("proposal"->>'kind') IS NOT DISTINCT FROM "kind"::text
  AND length(btrim("requestKey")) >= 8 AND "revision" >= 1
  AND (("status" = 'PENDING' AND "decidedAt" IS NULL AND "decidedById" IS NULL AND "decisionNote" IS NULL AND "documentRef" IS NULL)
    OR ("status" <> 'PENDING' AND "decidedAt" IS NOT NULL AND "decidedById" IS NOT NULL AND "decisionNote" IS NOT NULL))
  AND (("status" = 'APPLIED') = ("appliedAt" IS NOT NULL))
  AND ("status" <> 'ACCEPTED' OR "kind" = 'TERMINATION')
  AND ("status" NOT IN ('ACCEPTED', 'APPLIED') OR "kind" = 'TERMS'
    OR ("documentRef" IS NOT NULL AND length(btrim("documentRef")) >= 3))
);
ALTER TABLE "ContractHandover" ADD CONSTRAINT "ContractHandover_values" CHECK (
  "number" >= 1 AND length(btrim("condition")) >= 3 AND length(btrim("keys")) >= 1
  AND length(btrim("requestKey")) >= 8 AND jsonb_typeof("items") = 'array'
  AND "electricity" <> 'NaN'::numeric AND "electricity" >= 0
  AND "water" <> 'NaN'::numeric AND "water" >= 0
  AND ("kind" = 'CHECK_OUT' OR "changeId" IS NULL)
);
ALTER TABLE "ContractHandoverConfirmation" ADD CONSTRAINT "ContractHandoverConfirmation_note" CHECK (
  "decision" <> 'DISPUTED' OR length(btrim("note")) >= 3
);

CREATE TRIGGER "ContractVersion_append_only" BEFORE UPDATE OR DELETE ON "ContractVersion"
  FOR EACH ROW EXECUTE FUNCTION trohome_reject_history_mutation();
CREATE TRIGGER "ContractVersionReceipt_append_only" BEFORE UPDATE OR DELETE ON "ContractVersionReceipt"
  FOR EACH ROW EXECUTE FUNCTION trohome_reject_history_mutation();
CREATE TRIGGER "ContractHandover_append_only" BEFORE UPDATE OR DELETE ON "ContractHandover"
  FOR EACH ROW EXECUTE FUNCTION trohome_reject_history_mutation();
CREATE TRIGGER "ContractHandoverConfirmation_append_only" BEFORE UPDATE OR DELETE ON "ContractHandoverConfirmation"
  FOR EACH ROW EXECUTE FUNCTION trohome_reject_history_mutation();

CREATE FUNCTION trohome_protect_contract_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Submitted contract changes cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF ROW(NEW.id, NEW."contractId", NEW."baseVersionId", NEW."proposedById", NEW."proposedBy",
      NEW.kind, NEW.proposal, NEW."requestKey", NEW."createdAt")
    IS DISTINCT FROM ROW(OLD.id, OLD."contractId", OLD."baseVersionId", OLD."proposedById", OLD."proposedBy",
      OLD.kind, OLD.proposal, OLD."requestKey", OLD."createdAt")
    OR NEW.revision <> OLD.revision + 1
    OR NOT (
      (OLD.status = 'PENDING' AND NEW.status IN ('ACCEPTED', 'APPLIED', 'REJECTED', 'WITHDRAWN', 'CANCELLED'))
      OR (OLD.status = 'ACCEPTED' AND NEW.status = 'APPLIED'
        AND ROW(NEW."decidedById", NEW."decidedAt", NEW."decisionNote", NEW."documentRef")
          IS NOT DISTINCT FROM ROW(OLD."decidedById", OLD."decidedAt", OLD."decisionNote", OLD."documentRef"))
    )
  THEN
    RAISE EXCEPTION 'Submitted contract content and completed decisions cannot be changed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ContractChangeRequest_protect_history" BEFORE UPDATE OR DELETE ON "ContractChangeRequest"
  FOR EACH ROW EXECUTE FUNCTION trohome_protect_contract_change();

COMMIT;
