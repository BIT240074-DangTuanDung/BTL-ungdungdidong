-- REVIEW ONLY. Do not apply before explicit approval and rehearsal.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."RequestReplay" (
    "actorId" UUID NOT NULL,
    "operation" VARCHAR(60) NOT NULL,
    "key" UUID NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "hashKeyVersion" INTEGER NOT NULL,
    "resourceId" UUID NOT NULL,
    "httpStatus" SMALLINT NOT NULL,
    "completedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "di01_actor_operation_key" PRIMARY KEY ("actorId", "operation", "key"),
    CONSTRAINT "RequestReplay_actorId_fkey"
      FOREIGN KEY ("actorId") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "di01_request_result" CHECK (
      "operation" ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'
      AND "key"::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      AND "requestHash" ~ '^[0-9a-f]{64}$' AND "hashKeyVersion" > 0
      AND "httpStatus" IN (200, 201, 204)
      AND "expiresAt" > "completedAt"
    )
);

CREATE INDEX "di01_expiry_idx" ON public."RequestReplay"("expiresAt");

COMMIT;
