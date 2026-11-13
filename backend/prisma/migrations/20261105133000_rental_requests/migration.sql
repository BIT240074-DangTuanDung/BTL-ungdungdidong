BEGIN;

CREATE TYPE "RentalRequestType" AS ENUM ('renewal', 'move_out');
CREATE TYPE "RentalRequestStatus" AS ENUM ('pending', 'accepted', 'rejected', 'cancelled');

CREATE UNIQUE INDEX "Contract_id_tenantId_key" ON "Contract"("id", "tenantId");

CREATE TABLE "RentalRequest" (
    "id" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "type" "RentalRequestType" NOT NULL,
    "requestedEndDate" DATE NOT NULL,
    "reason" VARCHAR(2000) NOT NULL DEFAULT '',
    "status" "RentalRequestStatus" NOT NULL DEFAULT 'pending',
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMPTZ(3),
    "decisionNote" VARCHAR(2000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "RentalRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RentalRequest_contract_tenant_fkey" FOREIGN KEY ("contractId", "tenantId") REFERENCES "Contract"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "RentalRequest_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "RentalRequest_reviewedBy_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "RentalRequest_review_state_check" CHECK (("reviewedAt" IS NULL AND "reviewedById" IS NULL) OR ("reviewedAt" IS NOT NULL AND "reviewedById" IS NOT NULL))
);

CREATE INDEX "RentalRequest_tenantId_status_createdAt_idx" ON "RentalRequest"("tenantId", "status", "createdAt");
CREATE INDEX "RentalRequest_contractId_createdAt_idx" ON "RentalRequest"("contractId", "createdAt");
CREATE INDEX "RentalRequest_reviewedById_idx" ON "RentalRequest"("reviewedById");
CREATE UNIQUE INDEX "RentalRequest_one_pending_per_contract" ON "RentalRequest"("contractId") WHERE "status" = 'pending';

COMMIT;
