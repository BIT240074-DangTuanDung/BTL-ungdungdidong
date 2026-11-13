BEGIN;

UPDATE "Invoice"
SET "dueDate" = CASE
    WHEN "status" IN ('unpaid', 'overdue') THEN CURRENT_DATE
    ELSE (to_date("period" || '-01', 'YYYY-MM-DD') + interval '1 month' + interval '4 days')::date
END
WHERE "dueDate" IS NULL;

ALTER TABLE "Invoice" ALTER COLUMN "dueDate" SET NOT NULL;

CREATE TYPE "LatePaymentReasonStatus" AS ENUM ('pending', 'accepted', 'rejected');

CREATE TABLE "InvoiceLatePaymentReason" (
    "id" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "reason" VARCHAR(1500) NOT NULL,
    "status" "LatePaymentReasonStatus" NOT NULL DEFAULT 'pending',
    "submittedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMPTZ(3),
    "decisionNote" VARCHAR(1000),
    CONSTRAINT "InvoiceLatePaymentReason_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InvoiceLatePaymentReason_invoiceId_key" UNIQUE ("invoiceId"),
    CONSTRAINT "InvoiceLatePaymentReason_invoice_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InvoiceLatePaymentReason_tenant_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InvoiceLatePaymentReason_reviewer_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InvoiceLatePaymentReason_review_state_check" CHECK (("status" = 'pending' AND "reviewedAt" IS NULL AND "reviewedById" IS NULL) OR ("status" IN ('accepted', 'rejected') AND "reviewedAt" IS NOT NULL AND "reviewedById" IS NOT NULL))
);

CREATE INDEX "InvoiceLatePaymentReason_tenantId_status_submittedAt_idx" ON "InvoiceLatePaymentReason"("tenantId", "status", "submittedAt");
CREATE INDEX "InvoiceLatePaymentReason_reviewedById_idx" ON "InvoiceLatePaymentReason"("reviewedById");

COMMIT;
