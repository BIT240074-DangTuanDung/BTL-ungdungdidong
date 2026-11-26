BEGIN;

-- CreateEnum
CREATE TYPE "ReferralProgramStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'PAUSED', 'HIDDEN');

-- CreateEnum
CREATE TYPE "ReferralRateType" AS ENUM ('FIXED', 'PERCENT');

-- CreateEnum
CREATE TYPE "ReferralStatus" AS ENUM ('AWAITING_CONTRACT', 'AWAITING_PAYMENT', 'ELIGIBLE', 'CANCELLED', 'PAID');

-- CreateTable
CREATE TABLE "ReferralProgram" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "propertyId" UUID NOT NULL,
    "roomId" UUID,
    "title" VARCHAR(200) NOT NULL,
    "conditions" VARCHAR(2000) NOT NULL,
    "rateType" "ReferralRateType" NOT NULL,
    "rateValue" DECIMAL(18,2) NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "ReferralProgramStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "approvedVersion" INTEGER,
    "reason" VARCHAR(2000) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ReferralProgram_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralCode" (
    "id" UUID NOT NULL,
    "programId" UUID NOT NULL,
    "referrerTenantId" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferralCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Referral" (
    "id" UUID NOT NULL,
    "programId" UUID NOT NULL,
    "codeId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "referrerTenantId" UUID NOT NULL,
    "referredTenantId" UUID NOT NULL,
    "inquiryId" UUID NOT NULL,
    "contractId" UUID,
    "invoiceId" UUID,
    "paymentId" UUID,
    "approvedVersion" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "rateType" "ReferralRateType" NOT NULL,
    "rateValue" DECIMAL(18,2) NOT NULL,
    "rentBasis" DECIMAL(18,2),
    "amount" DECIMAL(18,2),
    "status" "ReferralStatus" NOT NULL DEFAULT 'AWAITING_CONTRACT',
    "reviewRequired" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "committedAt" TIMESTAMPTZ(3),
    "eligibleAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Referral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReferralPayout" (
    "referralId" UUID NOT NULL,
    "recordedById" UUID NOT NULL,
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "paidOn" DATE NOT NULL,
    "reference" VARCHAR(200) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReferralPayout_pkey" PRIMARY KEY ("referralId")
);

-- CreateIndex
CREATE INDEX "ReferralProgram_ownerId_status_updatedAt_idx" ON "ReferralProgram"("ownerId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "ReferralProgram_propertyId_roomId_status_endsAt_idx" ON "ReferralProgram"("propertyId", "roomId", "status", "endsAt");

-- CreateIndex
CREATE INDEX "ReferralProgram_status_updatedAt_idx" ON "ReferralProgram"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralCode_code_key" ON "ReferralCode"("code");

-- CreateIndex
CREATE INDEX "ReferralCode_referrerTenantId_idx" ON "ReferralCode"("referrerTenantId");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralCode_id_programId_referrerTenantId_key" ON "ReferralCode"("id", "programId", "referrerTenantId");

-- CreateIndex
CREATE UNIQUE INDEX "Referral_inquiryId_key" ON "Referral"("inquiryId");

-- CreateIndex
CREATE UNIQUE INDEX "Referral_contractId_key" ON "Referral"("contractId");

-- CreateIndex
CREATE UNIQUE INDEX "Referral_invoiceId_key" ON "Referral"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "Referral_paymentId_key" ON "Referral"("paymentId");

-- CreateIndex
CREATE INDEX "Referral_ownerId_status_updatedAt_idx" ON "Referral"("ownerId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "Referral_referrerTenantId_createdAt_idx" ON "Referral"("referrerTenantId", "createdAt");

-- CreateIndex
CREATE INDEX "Referral_reviewRequired_updatedAt_idx" ON "Referral"("reviewRequired", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralPayout_recordedById_idempotencyKey_key" ON "ReferralPayout"("recordedById", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralPayout_recordedById_method_reference_key" ON "ReferralPayout"("recordedById", "method", "reference");

-- AddForeignKey
ALTER TABLE "ReferralProgram" ADD CONSTRAINT "ReferralProgram_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralProgram" ADD CONSTRAINT "ReferralProgram_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralProgram" ADD CONSTRAINT "ReferralProgram_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralCode" ADD CONSTRAINT "ReferralCode_programId_fkey" FOREIGN KEY ("programId") REFERENCES "ReferralProgram"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralCode" ADD CONSTRAINT "ReferralCode_referrerTenantId_fkey" FOREIGN KEY ("referrerTenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_programId_fkey" FOREIGN KEY ("programId") REFERENCES "ReferralProgram"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_codeId_programId_referrerTenantId_fkey" FOREIGN KEY ("codeId", "programId", "referrerTenantId") REFERENCES "ReferralCode"("id", "programId", "referrerTenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_referrerTenantId_fkey" FOREIGN KEY ("referrerTenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_referredTenantId_fkey" FOREIGN KEY ("referredTenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "Inquiry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Referral" ADD CONSTRAINT "Referral_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralPayout" ADD CONSTRAINT "ReferralPayout_referralId_fkey" FOREIGN KEY ("referralId") REFERENCES "Referral"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReferralPayout" ADD CONSTRAINT "ReferralPayout_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ReferralProgram" ADD CONSTRAINT "ReferralProgram_values" CHECK (
  "endsAt" > "startsAt" AND "version" > 0 AND "rateValue" <> 'NaN'::numeric AND "rateValue" > 0
  AND (("rateType" = 'FIXED' AND "rateValue" = trunc("rateValue")) OR ("rateType" = 'PERCENT' AND "rateValue" <= 100))
  AND (("approvedVersion" IS NOT NULL) = ("status" IN ('APPROVED', 'PAUSED', 'HIDDEN')))
  AND ("approvedVersion" IS NULL OR "approvedVersion" BETWEEN 1 AND "version")
);

ALTER TABLE "ReferralCode" ADD CONSTRAINT "ReferralCode_format" CHECK ("code" ~ '^[A-F0-9]{32}$');
CREATE UNIQUE INDEX "ReferralCode_one_active_per_tenant" ON "ReferralCode"("programId", "referrerTenantId") WHERE "revokedAt" IS NULL;
CREATE UNIQUE INDEX "Referral_one_first_lease" ON "Referral"("ownerId", "referredTenantId")
  WHERE "status" <> 'CANCELLED' OR "contractId" IS NOT NULL;

ALTER TABLE "Referral" ADD CONSTRAINT "Referral_state" CHECK (
  "referrerTenantId" <> "referredTenantId" AND "version" > 0 AND "approvedVersion" > 0
  AND "rateValue" <> 'NaN'::numeric AND "rateValue" > 0
  AND (("contractId" IS NULL) = ("committedAt" IS NULL))
  AND ("status" <> 'AWAITING_CONTRACT' OR "contractId" IS NULL)
  AND ("status" NOT IN ('AWAITING_PAYMENT', 'ELIGIBLE', 'PAID') OR "contractId" IS NOT NULL)
  AND ("status" NOT IN ('ELIGIBLE', 'PAID') OR
    ("invoiceId" IS NOT NULL AND "paymentId" IS NOT NULL AND "eligibleAt" IS NOT NULL AND "amount" IS NOT NULL AND "rentBasis" IS NOT NULL))
  AND ("amount" IS NULL OR ("amount" <> 'NaN'::numeric AND "amount" = trunc("amount") AND "amount" > 0 AND "amount" <= "rentBasis"))
  AND ("rentBasis" IS NULL OR ("rentBasis" <> 'NaN'::numeric AND "rentBasis" >= 0))
);

ALTER TABLE "ReferralPayout" ADD CONSTRAINT "ReferralPayout_values" CHECK (
  "amount" <> 'NaN'::numeric AND "amount" = trunc("amount") AND "amount" > 0
  AND length(btrim("reference")) >= 3 AND length("idempotencyKey") >= 16
);
CREATE TRIGGER "ReferralPayout_append_only" BEFORE UPDATE OR DELETE ON "ReferralPayout"
  FOR EACH ROW EXECUTE FUNCTION trohome_reject_history_mutation();

COMMIT;
