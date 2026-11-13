BEGIN;

-- CreateEnum
CREATE TYPE "ViewingStatus" AS ENUM ('pending', 'confirmed', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "ApplicationStatus" AS ENUM ('pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('pending', 'investigating', 'resolved', 'dismissed');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('cash', 'bank_transfer');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('pending', 'confirmed', 'rejected');

-- CreateEnum
CREATE TYPE "ListingModerationStatus" AS ENUM ('pending', 'approved', 'rejected');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "avatarUrl" TEXT,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "emailVerifiedAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "Room" ADD COLUMN     "moderationNote" VARCHAR(2000),
ADD COLUMN     "moderationStatus" "ListingModerationStatus";

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "dueDate" DATE;

-- CreateTable
CREATE TABLE "AuthSession" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "credentialVersion" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "lastSeenAt" TIMESTAMPTZ(3),
    "deviceLabel" VARCHAR(200),

    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PasswordReset" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PasswordReset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HostApplication" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "ApplicationStatus" NOT NULL DEFAULT 'pending',
    "reason" VARCHAR(2000) NOT NULL DEFAULT '',
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMPTZ(3),
    "decisionNote" VARCHAR(2000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "HostApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LandlordTenant" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "note" VARCHAR(2000) NOT NULL DEFAULT '',
    "archivedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "LandlordTenant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaAsset" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "roomId" UUID,
    "storageKey" VARCHAR(500) NOT NULL,
    "mimeType" VARCHAR(100) NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "deletedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Viewing" (
    "id" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "scheduledAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "ViewingStatus" NOT NULL DEFAULT 'pending',
    "note" VARCHAR(2000) NOT NULL DEFAULT '',
    "cancelledAt" TIMESTAMPTZ(3),
    "cancellationReason" VARCHAR(1000),
    "completedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Viewing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Review" (
    "id" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" VARCHAR(3000) NOT NULL DEFAULT '',
    "hiddenAt" TIMESTAMPTZ(3),
    "moderationReason" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ViolationReport" (
    "id" UUID NOT NULL,
    "reporterId" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "reason" VARCHAR(2000) NOT NULL,
    "status" "ReportStatus" NOT NULL DEFAULT 'pending',
    "resolvedById" UUID,
    "resolvedAt" TIMESTAMPTZ(3),
    "resolutionNote" VARCHAR(2000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ViolationReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Amenity" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Amenity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoomAmenity" (
    "roomId" UUID NOT NULL,
    "amenityId" UUID NOT NULL,

    CONSTRAINT "RoomAmenity_pkey" PRIMARY KEY ("roomId","amenityId")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "eventKey" VARCHAR(200) NOT NULL,
    "type" VARCHAR(64) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "route" VARCHAR(500),
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushDevice" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "token" VARCHAR(512) NOT NULL,
    "platform" VARCHAR(20) NOT NULL,
    "disabledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PushDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" VARCHAR(100) NOT NULL,
    "entityType" VARCHAR(100) NOT NULL,
    "entityId" UUID NOT NULL,
    "requestId" VARCHAR(100),
    "details" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractAmendment" (
    "id" UUID NOT NULL,
    "contractId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "previousEndDate" DATE,
    "newEndDate" DATE NOT NULL,
    "reason" VARCHAR(2000) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractAmendment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceCharge" (
    "id" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "unit" VARCHAR(30) NOT NULL,
    "unitPrice" DECIMAL(18,2) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ServiceCharge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceCharge" (
    "roomId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "serviceChargeId" UUID,
    "name" VARCHAR(100) NOT NULL,
    "unit" VARCHAR(30) NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unitPrice" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceCharge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "recordedById" UUID NOT NULL,
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'pending',
    "reference" VARCHAR(200),
    "note" VARCHAR(1000) NOT NULL DEFAULT '',
    "confirmedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AuthSession_tokenHash_key" ON "AuthSession"("tokenHash");

-- CreateIndex
CREATE INDEX "AuthSession_userId_expiresAt_idx" ON "AuthSession"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "AuthSession_expiresAt_idx" ON "AuthSession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "PasswordReset_tokenHash_key" ON "PasswordReset"("tokenHash");

-- CreateIndex
CREATE INDEX "PasswordReset_userId_expiresAt_idx" ON "PasswordReset"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "PasswordReset_expiresAt_idx" ON "PasswordReset"("expiresAt");

-- CreateIndex
CREATE INDEX "HostApplication_userId_status_idx" ON "HostApplication"("userId", "status");

-- CreateIndex
CREATE INDEX "HostApplication_status_createdAt_idx" ON "HostApplication"("status", "createdAt");

-- CreateIndex
CREATE INDEX "HostApplication_reviewedById_idx" ON "HostApplication"("reviewedById");

-- CreateIndex
CREATE INDEX "LandlordTenant_tenantId_idx" ON "LandlordTenant"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "LandlordTenant_ownerId_tenantId_key" ON "LandlordTenant"("ownerId", "tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_storageKey_key" ON "MediaAsset"("storageKey");

-- CreateIndex
CREATE INDEX "MediaAsset_ownerId_createdAt_idx" ON "MediaAsset"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "MediaAsset_roomId_idx" ON "MediaAsset"("roomId");

-- CreateIndex
CREATE INDEX "MediaAsset_deletedAt_idx" ON "MediaAsset"("deletedAt");

-- CreateIndex
CREATE INDEX "Viewing_roomId_scheduledAt_idx" ON "Viewing"("roomId", "scheduledAt");

-- CreateIndex
CREATE INDEX "Viewing_userId_status_scheduledAt_idx" ON "Viewing"("userId", "status", "scheduledAt");

-- CreateIndex
CREATE UNIQUE INDEX "Review_contractId_key" ON "Review"("contractId");

-- CreateIndex
CREATE INDEX "Review_roomId_createdAt_idx" ON "Review"("roomId", "createdAt");

-- CreateIndex
CREATE INDEX "Review_tenantId_idx" ON "Review"("tenantId");

-- CreateIndex
CREATE INDEX "Review_contractId_roomId_tenantId_idx" ON "Review"("contractId", "roomId", "tenantId");

-- CreateIndex
CREATE INDEX "ViolationReport_reporterId_createdAt_idx" ON "ViolationReport"("reporterId", "createdAt");

-- CreateIndex
CREATE INDEX "ViolationReport_roomId_status_idx" ON "ViolationReport"("roomId", "status");

-- CreateIndex
CREATE INDEX "ViolationReport_status_createdAt_idx" ON "ViolationReport"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ViolationReport_resolvedById_idx" ON "ViolationReport"("resolvedById");

-- CreateIndex
CREATE UNIQUE INDEX "Amenity_code_key" ON "Amenity"("code");

-- CreateIndex
CREATE INDEX "RoomAmenity_amenityId_idx" ON "RoomAmenity"("amenityId");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_createdAt_idx" ON "Notification"("userId", "readAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_userId_eventKey_key" ON "Notification"("userId", "eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "PushDevice_token_key" ON "PushDevice"("token");

-- CreateIndex
CREATE INDEX "PushDevice_userId_idx" ON "PushDevice"("userId");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_createdAt_idx" ON "AuditLog"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_createdAt_idx" ON "AuditLog"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "ContractAmendment_contractId_createdAt_idx" ON "ContractAmendment"("contractId", "createdAt");

-- CreateIndex
CREATE INDEX "ContractAmendment_actorId_idx" ON "ContractAmendment"("actorId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCharge_id_roomId_key" ON "ServiceCharge"("id", "roomId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCharge_roomId_name_key" ON "ServiceCharge"("roomId", "name");

-- CreateIndex
CREATE INDEX "InvoiceCharge_serviceChargeId_idx" ON "InvoiceCharge"("serviceChargeId");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceCharge_invoiceId_name_key" ON "InvoiceCharge"("invoiceId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_idempotencyKey_key" ON "Payment"("idempotencyKey");

-- CreateIndex
CREATE INDEX "Payment_invoiceId_status_idx" ON "Payment"("invoiceId", "status");

-- CreateIndex
CREATE INDEX "Payment_recordedById_idx" ON "Payment"("recordedById");

-- CreateIndex
CREATE INDEX "Payment_status_confirmedAt_idx" ON "Payment"("status", "confirmedAt");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_id_roomId_key" ON "Invoice"("id", "roomId");

-- AddForeignKey
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordReset" ADD CONSTRAINT "PasswordReset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HostApplication" ADD CONSTRAINT "HostApplication_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HostApplication" ADD CONSTRAINT "HostApplication_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LandlordTenant" ADD CONSTRAINT "LandlordTenant_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LandlordTenant" ADD CONSTRAINT "LandlordTenant_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Viewing" ADD CONSTRAINT "Viewing_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Viewing" ADD CONSTRAINT "Viewing_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_contractId_roomId_tenantId_fkey" FOREIGN KEY ("contractId", "roomId", "tenantId") REFERENCES "Contract"("id", "roomId", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ViolationReport" ADD CONSTRAINT "ViolationReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ViolationReport" ADD CONSTRAINT "ViolationReport_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ViolationReport" ADD CONSTRAINT "ViolationReport_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomAmenity" ADD CONSTRAINT "RoomAmenity_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomAmenity" ADD CONSTRAINT "RoomAmenity_amenityId_fkey" FOREIGN KEY ("amenityId") REFERENCES "Amenity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractAmendment" ADD CONSTRAINT "ContractAmendment_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractAmendment" ADD CONSTRAINT "ContractAmendment_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCharge" ADD CONSTRAINT "ServiceCharge_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceCharge" ADD CONSTRAINT "InvoiceCharge_invoiceId_roomId_fkey" FOREIGN KEY ("invoiceId", "roomId") REFERENCES "Invoice"("id", "roomId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceCharge" ADD CONSTRAINT "InvoiceCharge_serviceChargeId_roomId_fkey" FOREIGN KEY ("serviceChargeId", "roomId") REFERENCES "ServiceCharge"("id", "roomId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Extra database invariants not expressible in Prisma 6.
ALTER TABLE "User" ADD CONSTRAINT "User_email_normalized"
  CHECK (email IS NULL OR (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254 AND position('@' in email) > 1));
ALTER TABLE "User" ADD CONSTRAINT "User_verified_email_present"
  CHECK ("emailVerifiedAt" IS NULL OR email IS NOT NULL);
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_values"
  CHECK ("expiresAt" > "createdAt" AND "tokenHash" ~ '^[a-f0-9]{64}$' AND "credentialVersion" ~ '^[a-f0-9]{64}$');
ALTER TABLE "PasswordReset" ADD CONSTRAINT "PasswordReset_values"
  CHECK ("expiresAt" > "createdAt" AND "tokenHash" ~ '^[a-f0-9]{64}$' AND ("usedAt" IS NULL OR "usedAt" BETWEEN "createdAt" AND "expiresAt"));
CREATE UNIQUE INDEX "HostApplication_one_pending" ON "HostApplication" ("userId") WHERE status = 'pending';
ALTER TABLE "HostApplication" ADD CONSTRAINT "HostApplication_decision"
  CHECK ((status = 'pending' AND "reviewedAt" IS NULL AND "reviewedById" IS NULL)
    OR (status <> 'pending' AND "reviewedAt" IS NOT NULL AND "reviewedById" IS NOT NULL AND "reviewedById" <> "userId"));
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_values"
  CHECK ("byteSize" > 0 AND width > 0 AND height > 0
    AND "mimeType" IN ('image/jpeg','image/png','image/webp','image/heic','image/heif')
    AND length("storageKey") <= 500
    AND "storageKey" ~ '^[a-zA-Z0-9][a-zA-Z0-9/_.-]*$'
    AND position('..' in "storageKey") = 0);
CREATE UNIQUE INDEX "Viewing_one_open_per_user_room" ON "Viewing" ("userId", "roomId") WHERE status IN ('pending','confirmed');
ALTER TABLE "Viewing" ADD CONSTRAINT "Viewing_values"
  CHECK ("scheduledAt" > "createdAt"
    AND ((status = 'cancelled' AND "cancelledAt" IS NOT NULL) OR (status <> 'cancelled' AND "cancelledAt" IS NULL))
    AND ((status = 'completed' AND "completedAt" >= "scheduledAt") OR (status <> 'completed' AND "completedAt" IS NULL))
    AND (status <> 'completed' OR "completedAt" IS NOT NULL));
ALTER TABLE "Review" ADD CONSTRAINT "Review_rating" CHECK (rating BETWEEN 1 AND 5);
CREATE UNIQUE INDEX "ViolationReport_one_open" ON "ViolationReport" ("reporterId", "roomId") WHERE status IN ('pending','investigating');
ALTER TABLE "ViolationReport" ADD CONSTRAINT "ViolationReport_values"
  CHECK (length(btrim(reason)) > 0 AND
    ((status IN ('pending','investigating') AND "resolvedAt" IS NULL AND "resolvedById" IS NULL)
     OR (status IN ('resolved','dismissed') AND "resolvedAt" IS NOT NULL AND "resolvedById" IS NOT NULL)));
ALTER TABLE "Amenity" ADD CONSTRAINT "Amenity_values" CHECK (code ~ '^[a-z][a-z0-9_]{0,63}$' AND length(btrim(name)) > 0);
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_values" CHECK (platform IN ('android','ios','web') AND length(btrim(token)) > 0);
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_values" CHECK (length(btrim("eventKey")) > 0 AND length(btrim(title)) > 0 AND length(btrim(type)) > 0);
ALTER TABLE "ServiceCharge" ADD CONSTRAINT "ServiceCharge_values" CHECK ("unitPrice" >= 0 AND length(btrim(name)) > 0 AND length(btrim(unit)) > 0);
ALTER TABLE "InvoiceCharge" ADD CONSTRAINT "InvoiceCharge_values" CHECK ("unitPrice" >= 0 AND quantity > 0 AND length(btrim(name)) > 0 AND length(btrim(unit)) > 0);
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_values"
  CHECK (amount > 0 AND length(btrim("idempotencyKey")) >= 16
    AND ((status = 'confirmed' AND "confirmedAt" IS NOT NULL) OR (status <> 'confirmed' AND "confirmedAt" IS NULL)));
ALTER TABLE "ContractAmendment" ADD CONSTRAINT "ContractAmendment_values"
  CHECK (("previousEndDate" IS NULL OR "newEndDate" > "previousEndDate") AND length(btrim(reason)) > 0);
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_values"
  CHECK (length(btrim(action)) > 0 AND length(btrim("entityType")) > 0 AND jsonb_typeof(details) = 'object');

-- Preserve historical records through ordinary application DML.
CREATE FUNCTION trohome_reject_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Historical records are append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "AuditLog_append_only" BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION trohome_reject_history_mutation();
CREATE TRIGGER "ContractAmendment_append_only" BEFORE UPDATE OR DELETE ON "ContractAmendment"
  FOR EACH ROW EXECUTE FUNCTION trohome_reject_history_mutation();
CREATE FUNCTION trohome_protect_confirmed_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'confirmed' THEN
    RAISE EXCEPTION 'Confirmed payments cannot be changed or deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Payment_protect_confirmed" BEFORE UPDATE OR DELETE ON "Payment"
  FOR EACH ROW EXECUTE FUNCTION trohome_protect_confirmed_payment();

COMMIT;
