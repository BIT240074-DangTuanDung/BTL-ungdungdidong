BEGIN;

CREATE TABLE "TenancyDepartureRequest" (
    "id" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "requesterTenantId" UUID NOT NULL,
    "departingTenantId" UUID NOT NULL,
    "reason" VARCHAR(1000) NOT NULL DEFAULT '',
    "status" VARCHAR(20) NOT NULL DEFAULT 'pending',
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMPTZ(3),
    "decisionNote" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TenancyDepartureRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TenancyDepartureRequest_room_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TenancyDepartureRequest_requesterTenant_fkey" FOREIGN KEY ("requesterTenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TenancyDepartureRequest_departingTenant_fkey" FOREIGN KEY ("departingTenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TenancyDepartureRequest_reviewer_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TenancyDepartureRequest_status_check" CHECK ("status" IN ('pending', 'accepted', 'rejected')),
    CONSTRAINT "TenancyDepartureRequest_review_state_check" CHECK (("reviewedAt" IS NULL AND "reviewedById" IS NULL) OR ("reviewedAt" IS NOT NULL AND "reviewedById" IS NOT NULL))
);

CREATE INDEX "TenancyDepartureRequest_roomId_status_createdAt_idx" ON "TenancyDepartureRequest"("roomId", "status", "createdAt");
CREATE INDEX "TenancyDepartureRequest_requesterTenantId_status_createdAt_idx" ON "TenancyDepartureRequest"("requesterTenantId", "status", "createdAt");
CREATE INDEX "TenancyDepartureRequest_departingTenantId_status_idx" ON "TenancyDepartureRequest"("departingTenantId", "status");
CREATE INDEX "TenancyDepartureRequest_reviewedById_idx" ON "TenancyDepartureRequest"("reviewedById");
CREATE UNIQUE INDEX "TenancyDepartureRequest_one_pending_idx" ON "TenancyDepartureRequest"("roomId", "requesterTenantId", "departingTenantId") WHERE "status" = 'pending';

COMMIT;
