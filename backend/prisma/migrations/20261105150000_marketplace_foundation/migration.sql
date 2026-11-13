BEGIN;
-- CreateEnum
CREATE TYPE "LandlordStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "ListingStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'REJECTED', 'HIDDEN', 'EXPIRED');

-- CreateTable
CREATE TABLE "LandlordProfile" (
    "userId" UUID NOT NULL,
    "displayName" VARCHAR(200) NOT NULL,
    "bio" VARCHAR(2000) NOT NULL DEFAULT '',
    "publicPhone" VARCHAR(30),
    "status" "LandlordStatus" NOT NULL DEFAULT 'PENDING',
    "statusReason" VARCHAR(2000) NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "LandlordProfile_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "RoomListing" (
    "id" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(5000) NOT NULL DEFAULT '',
    "price" DECIMAL(18,2) NOT NULL,
    "address" VARCHAR(500) NOT NULL,
    "area" DECIMAL(10,2) NOT NULL,
    "images" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "amenities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "ListingStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "submittedAt" TIMESTAMPTZ(3),
    "publishedAt" TIMESTAMPTZ(3),
    "expiresAt" TIMESTAMPTZ(3),
    "decisionNote" VARCHAR(2000) NOT NULL DEFAULT '',
    "legacyKey" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RoomListing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ListingDecision" (
    "id" UUID NOT NULL,
    "listingId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "ListingStatus" NOT NULL,
    "reason" VARCHAR(2000) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ListingDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoomImage" (
    "id" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "assetId" UUID,
    "url" VARCHAR(2048) NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RoomImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LandlordProfile_status_createdAt_idx" ON "LandlordProfile"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RoomListing_legacyKey_key" ON "RoomListing"("legacyKey");

-- CreateIndex
CREATE INDEX "RoomListing_roomId_createdAt_idx" ON "RoomListing"("roomId", "createdAt");

-- CreateIndex
CREATE INDEX "RoomListing_status_publishedAt_id_idx" ON "RoomListing"("status", "publishedAt", "id");

-- CreateIndex
CREATE INDEX "RoomListing_price_idx" ON "RoomListing"("price");

-- CreateIndex
CREATE INDEX "ListingDecision_listingId_createdAt_idx" ON "ListingDecision"("listingId", "createdAt");

-- CreateIndex
CREATE INDEX "RoomImage_assetId_idx" ON "RoomImage"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "RoomImage_roomId_position_key" ON "RoomImage"("roomId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "RoomImage_roomId_url_key" ON "RoomImage"("roomId", "url");

-- AddForeignKey
ALTER TABLE "LandlordProfile" ADD CONSTRAINT "LandlordProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomListing" ADD CONSTRAINT "RoomListing_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ListingDecision" ADD CONSTRAINT "ListingDecision_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "RoomListing"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ListingDecision" ADD CONSTRAINT "ListingDecision_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomImage" ADD CONSTRAINT "RoomImage_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoomImage" ADD CONSTRAINT "RoomImage_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "RoomListing_one_published_room" ON "RoomListing" ("roomId") WHERE status = 'PUBLISHED';
ALTER TABLE "RoomListing" ADD CONSTRAINT "RoomListing_valid_values" CHECK (price >= 0 AND area > 0 AND version > 0 AND length(btrim(title)) > 0 AND (status <> 'PUBLISHED' OR ("publishedAt" IS NOT NULL AND "submittedAt" IS NOT NULL)));
ALTER TABLE "RoomImage" ADD CONSTRAINT "RoomImage_position" CHECK (position >= 0);
ALTER TABLE "LandlordProfile" ADD CONSTRAINT "LandlordProfile_version" CHECK (version > 0 AND length(btrim("displayName")) > 0);
CREATE TRIGGER "ListingDecision_append_only" BEFORE UPDATE OR DELETE ON "ListingDecision" FOR EACH ROW EXECUTE FUNCTION trohome_reject_history_mutation();
-- Correct the old constraint to permit documented move-out amendments too.
ALTER TABLE "ContractAmendment" DROP CONSTRAINT "ContractAmendment_values";
ALTER TABLE "ContractAmendment" ADD CONSTRAINT "ContractAmendment_values" CHECK (("previousEndDate" IS NULL OR "newEndDate" <> "previousEndDate") AND length(btrim(reason)) > 0);
COMMIT;
