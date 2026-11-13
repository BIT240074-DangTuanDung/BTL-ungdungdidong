BEGIN;
CREATE UNIQUE INDEX "RoomListing_id_roomId_key" ON "RoomListing"("id", "roomId");
ALTER TABLE "Inquiry" ADD COLUMN "listingId" uuid,
  ADD CONSTRAINT "Inquiry_listingId_roomId_fkey" FOREIGN KEY ("listingId", "roomId") REFERENCES "RoomListing"("id", "roomId") ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE "Viewing" ADD COLUMN "listingId" uuid,
  ADD CONSTRAINT "Viewing_listingId_roomId_fkey" FOREIGN KEY ("listingId", "roomId") REFERENCES "RoomListing"("id", "roomId") ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE "ViolationReport" ADD COLUMN "listingId" uuid,
  ADD CONSTRAINT "ViolationReport_listingId_roomId_fkey" FOREIGN KEY ("listingId", "roomId") REFERENCES "RoomListing"("id", "roomId") ON UPDATE CASCADE ON DELETE RESTRICT;
CREATE TABLE "HostApplicationDocument" (
  "applicationId" uuid PRIMARY KEY REFERENCES "HostApplication"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
  "name" varchar(150) NOT NULL,
  "content" bytea NOT NULL CHECK (octet_length("content") BETWEEN 1 AND 3145728)
);
COMMIT;
