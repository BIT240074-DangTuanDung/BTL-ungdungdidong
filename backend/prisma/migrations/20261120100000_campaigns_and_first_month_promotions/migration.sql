BEGIN;

-- CreateEnum
CREATE TYPE "CampaignKind" AS ENUM ('ADVERTISEMENT', 'PROMOTION');

-- CreateEnum
CREATE TYPE "CampaignDiscountType" AS ENUM ('PERCENT', 'FIXED');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'PAUSED', 'HIDDEN');

-- CreateTable
CREATE TABLE "Campaign" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "propertyId" UUID NOT NULL,
    "roomId" UUID,
    "kind" "CampaignKind" NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(2000) NOT NULL,
    "conditions" VARCHAR(2000) NOT NULL DEFAULT '',
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "discountType" "CampaignDiscountType",
    "discountValue" DECIMAL(18,2),
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "approvedVersion" INTEGER,
    "decisionReason" VARCHAR(2000) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromotionApplication" (
    "id" UUID NOT NULL,
    "inquiryId" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "approvedVersion" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "originalRent" DECIMAL(18,2) NOT NULL,
    "discountAmount" DECIMAL(18,2) NOT NULL,
    "acceptedListingVersion" INTEGER,
    "contractId" UUID,
    "period" VARCHAR(7),
    "committedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromotionApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoicePromotion" (
    "invoiceId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "originalRent" DECIMAL(18,2) NOT NULL,
    "discountAmount" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoicePromotion_pkey" PRIMARY KEY ("invoiceId")
);

-- CreateIndex
CREATE INDEX "Campaign_ownerId_status_updatedAt_idx" ON "Campaign"("ownerId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "Campaign_propertyId_roomId_status_endsAt_idx" ON "Campaign"("propertyId", "roomId", "status", "endsAt");

-- CreateIndex
CREATE INDEX "Campaign_status_updatedAt_idx" ON "Campaign"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionApplication_inquiryId_key" ON "PromotionApplication"("inquiryId");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionApplication_contractId_key" ON "PromotionApplication"("contractId");

-- CreateIndex
CREATE INDEX "PromotionApplication_campaignId_idx" ON "PromotionApplication"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoicePromotion_applicationId_key" ON "InvoicePromotion"("applicationId");

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionApplication" ADD CONSTRAINT "PromotionApplication_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "Inquiry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionApplication" ADD CONSTRAINT "PromotionApplication_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionApplication" ADD CONSTRAINT "PromotionApplication_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePromotion" ADD CONSTRAINT "InvoicePromotion_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoicePromotion" ADD CONSTRAINT "InvoicePromotion_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "PromotionApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_values" CHECK (
    "endsAt" > "startsAt" AND "version" >= 1
    AND (("approvedVersion" IS NOT NULL) = ("status" IN ('APPROVED', 'PAUSED', 'HIDDEN')))
    AND ("approvedVersion" IS NULL OR ("approvedVersion" > 0 AND "approvedVersion" <= "version"))
    AND (("kind" = 'ADVERTISEMENT' AND "discountType" IS NULL AND "discountValue" IS NULL)
         OR ("kind" = 'PROMOTION' AND "discountType" IS NOT NULL AND "discountValue" IS NOT NULL
             AND "discountValue" <> 'NaN'::numeric AND "discountValue" > 0
             AND (("discountType" = 'PERCENT' AND "discountValue" < 100)
                  OR ("discountType" = 'FIXED' AND "discountValue" = trunc("discountValue")))))
);

ALTER TABLE "PromotionApplication" ADD CONSTRAINT "PromotionApplication_values" CHECK (
    "approvedVersion" > 0
    AND ("acceptedListingVersion" IS NULL OR "acceptedListingVersion" > 0)
    AND "originalRent" <> 'NaN'::numeric
    AND "discountAmount" > 0 AND "discountAmount" = trunc("discountAmount")
    AND "originalRent" - "discountAmount" >= 1
    AND (("contractId" IS NULL AND period IS NULL AND "committedAt" IS NULL)
         OR ("contractId" IS NOT NULL AND "acceptedListingVersion" IS NOT NULL
             AND period IS NOT NULL AND period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND "committedAt" IS NOT NULL))
);

ALTER TABLE "InvoicePromotion" ADD CONSTRAINT "InvoicePromotion_values" CHECK (
    "originalRent" <> 'NaN'::numeric
    AND "discountAmount" > 0 AND "discountAmount" = trunc("discountAmount")
    AND "originalRent" - "discountAmount" >= 1
);

COMMIT;
