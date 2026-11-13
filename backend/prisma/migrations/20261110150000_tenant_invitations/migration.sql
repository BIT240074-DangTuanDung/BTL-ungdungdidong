BEGIN;
CREATE TABLE "TenantInvitation" (
  id uuid PRIMARY KEY, "codeHash" char(64) NOT NULL UNIQUE,
  "roomId" uuid NOT NULL REFERENCES "Room"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "ownerId" uuid NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "tenantId" uuid REFERENCES "Tenant"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','approved','rejected','revoked')),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(), "expiresAt" timestamptz(3) NOT NULL,
  CHECK (status NOT IN ('pending','approved','rejected') OR "tenantId" IS NOT NULL)
);
CREATE INDEX "TenantInvitation_roomId_createdAt_idx" ON "TenantInvitation" ("roomId","createdAt");
CREATE TABLE "Tenancy" (
  id uuid PRIMARY KEY, "roomId" uuid NOT NULL REFERENCES "Room"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "tenantId" uuid NOT NULL REFERENCES "Tenant"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "invitationId" uuid UNIQUE REFERENCES "TenantInvitation"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "startedAt" timestamptz(3) NOT NULL DEFAULT now(), "endedAt" timestamptz(3),
  CHECK ("endedAt" IS NULL OR "endedAt" >= "startedAt")
);
CREATE INDEX "Tenancy_roomId_endedAt_idx" ON "Tenancy" ("roomId","endedAt");
CREATE UNIQUE INDEX "Tenancy_one_active_tenant" ON "Tenancy" ("tenantId") WHERE "endedAt" IS NULL;
-- Reuse the source contract UUID for historical traceability. An inactive
-- contract without an end date must never create an active residency.
INSERT INTO "Tenancy" (id,"roomId","tenantId","startedAt","endedAt")
SELECT id,"roomId","tenantId","startDate"::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh',
  CASE WHEN active THEN NULL ELSE COALESCE("endDate"::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh',
    GREATEST("updatedAt","startDate"::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')) END
FROM "Contract";
COMMIT;
