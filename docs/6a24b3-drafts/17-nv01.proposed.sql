-- REVIEW ONLY. Do not apply before explicit approval and rehearsal.
-- Requires the 16 existing migrations and the public schema.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE public."ContractSigningDecision" AS ENUM ('CONFIRMED', 'DISPUTED');

CREATE TABLE public."ContractSigningRecord" (
    "id" UUID PRIMARY KEY,
    "contractId" UUID NOT NULL,
    "roomId" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "tenancyId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "respondentId" UUID NOT NULL,
    "versionId" UUID,
    "versionHash" VARCHAR(64),
    "previousRecordId" UUID,
    "revision" INTEGER NOT NULL,
    "requestKey" UUID NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "signedOn" DATE NOT NULL,
    "signedStartOn" DATE NOT NULL,
    "signedEndOn" DATE,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reference" VARCHAR(200),
    "note" VARCHAR(1000) NOT NULL DEFAULT '',
    "supersedeReason" VARCHAR(1000),
    "snapshot" JSONB NOT NULL,
    "snapshotHash" VARCHAR(64) NOT NULL,
    "declarationHash" VARCHAR(64) NOT NULL,
    "documentSha256" VARCHAR(64),
    CONSTRAINT "nv01_current_revision" UNIQUE ("contractId", "revision"),
    CONSTRAINT "nv01_request_key" UNIQUE ("contractId", "ownerId", "requestKey"),
    CONSTRAINT "nv01_record_contract" UNIQUE ("id", "contractId"),
    CONSTRAINT "nv01_record_response_scope" UNIQUE ("id", "tenantId", "respondentId", "declarationHash"),
    CONSTRAINT "ContractSigningRecord_contractId_roomId_tenantId_fkey"
      FOREIGN KEY ("contractId", "roomId", "tenantId") REFERENCES public."Contract"("id", "roomId", "tenantId")
      ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "ContractSigningRecord_tenancyId_roomId_tenantId_fkey"
      FOREIGN KEY ("tenancyId", "roomId", "tenantId") REFERENCES public."Tenancy"("id", "roomId", "tenantId")
      ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "ContractSigningRecord_tenantId_fkey"
      FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "ContractSigningRecord_versionId_contractId_fkey"
      FOREIGN KEY ("versionId", "contractId") REFERENCES public."ContractVersion"("id", "contractId")
      ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "ContractSigningRecord_ownerId_fkey"
      FOREIGN KEY ("ownerId") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "ContractSigningRecord_respondentId_fkey"
      FOREIGN KEY ("respondentId") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "ContractSigningRecord_previousRecordId_contractId_fkey"
      FOREIGN KEY ("previousRecordId", "contractId") REFERENCES public."ContractSigningRecord"("id", "contractId")
      ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "nv01_valid_record" CHECK (
      "ownerId" <> "respondentId"
      AND ("signedEndOn" IS NULL OR "signedEndOn" >= "signedStartOn")
      AND jsonb_typeof("snapshot") = 'object' AND "snapshot" <> '{}'::jsonb
      AND "requestHash" ~ '^[0-9a-f]{64}$' AND "snapshotHash" ~ '^[0-9a-f]{64}$'
      AND "declarationHash" ~ '^[0-9a-f]{64}$'
      AND (("versionId" IS NULL AND "versionHash" IS NULL)
        OR ("versionId" IS NOT NULL AND "versionHash" IS NOT NULL AND "versionHash" ~ '^[0-9a-f]{64}$'))
      AND ("documentSha256" IS NULL OR "documentSha256" ~ '^[0-9a-f]{64}$')
      AND ("reference" IS NULL OR length(btrim("reference")) BETWEEN 3 AND 200)
      AND ("reference" IS NOT NULL OR "documentSha256" IS NOT NULL)
      AND (("revision" = 1 AND "previousRecordId" IS NULL AND "supersedeReason" IS NULL)
        OR ("revision" > 1 AND "previousRecordId" IS NOT NULL AND "supersedeReason" IS NOT NULL
          AND length(btrim("supersedeReason")) >= 3))
    )
);

CREATE INDEX "nv01_previous_idx" ON public."ContractSigningRecord"("previousRecordId", "contractId");
CREATE INDEX "nv01_version_idx" ON public."ContractSigningRecord"("versionId", "contractId");
CREATE INDEX "nv01_tenancy_idx" ON public."ContractSigningRecord"("tenancyId", "roomId", "tenantId");
CREATE INDEX "nv01_owner_idx" ON public."ContractSigningRecord"("ownerId", "recordedAt");
CREATE INDEX "nv01_respondent_idx" ON public."ContractSigningRecord"("respondentId", "recordedAt");
CREATE INDEX "nv01_tenant_idx" ON public."ContractSigningRecord"("tenantId", "recordedAt");

CREATE TABLE public."ContractSigningResponse" (
    "recordId" UUID PRIMARY KEY,
    "tenantId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "recordHash" VARCHAR(64) NOT NULL,
    "decision" public."ContractSigningDecision" NOT NULL,
    "reason" VARCHAR(1000),
    "respondedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "nv01_response_relation" UNIQUE ("recordId", "tenantId", "actorId", "recordHash"),
    CONSTRAINT "nv01_response_record_fkey"
      FOREIGN KEY ("recordId", "tenantId", "actorId", "recordHash")
      REFERENCES public."ContractSigningRecord"("id", "tenantId", "respondentId", "declarationHash")
      ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "nv01_response_reason" CHECK (
      ("decision" = 'CONFIRMED' AND "reason" IS NULL)
      OR ("decision" = 'DISPUTED' AND "reason" IS NOT NULL AND length(btrim("reason")) >= 3)
    )
);

CREATE TABLE public."ContractSigningDocument" (
    "recordId" UUID PRIMARY KEY,
    "storageKey" UUID NOT NULL,
    "mimeType" VARCHAR(32) NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "nv01_document_storage_key" UNIQUE ("storageKey"),
    CONSTRAINT "ContractSigningDocument_recordId_fkey"
      FOREIGN KEY ("recordId") REFERENCES public."ContractSigningRecord"("id")
      ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "nv01_valid_document" CHECK (
      "sha256" ~ '^[0-9a-f]{64}$' AND "byteSize" > 0
      AND (("mimeType" = 'application/pdf' AND "byteSize" <= 10485760)
        OR ("mimeType" IN ('image/jpeg', 'image/png') AND "byteSize" <= 5242880))
    )
);

-- Lock the same room row as 5B's lockedContract before reading current state.
-- The API also verifies the authenticated actor and validates the snapshot.
CREATE FUNCTION public.trohome_nv01_guard_write() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    rec public."ContractSigningRecord"%ROWTYPE;
    current_record UUID;
    current_revision INTEGER;
    current_version UUID;
    current_version_hash VARCHAR(64);
    business_day DATE := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
BEGIN
    IF TG_TABLE_NAME = 'ContractSigningResponse' THEN
        SELECT * INTO STRICT rec FROM public."ContractSigningRecord" WHERE "id" = NEW."recordId";
    ELSE
        rec := NEW;
    END IF;

    PERFORM 1 FROM public."Room" WHERE "id" = rec."roomId" FOR UPDATE;
    PERFORM 1 FROM public."Contract" c
      JOIN public."Room" r ON r."id" = c."roomId"
      JOIN public."Property" p ON p."id" = r."propertyId"
      JOIN public."User" h ON h."id" = p."ownerId"
      JOIN public."LandlordProfile" lp ON lp."userId" = h."id"
      JOIN public."User" t ON t."id" = rec."respondentId" AND t."tenantId" = c."tenantId"
      JOIN public."Tenancy" stay ON stay."id" = rec."tenancyId"
        AND stay."tenantId" = c."tenantId" AND stay."roomId" = r."id"
      WHERE c."id" = rec."contractId" AND c."roomId" = rec."roomId" AND c."tenantId" = rec."tenantId"
        AND c."active" AND c."startDate" <= business_day AND (c."endDate" IS NULL OR c."endDate" >= business_day)
        AND h."id" = rec."ownerId" AND h."role" = 'host' AND NOT h."disabled"
        AND lp."status" = 'APPROVED' AND t."role" = 'tenant' AND NOT t."disabled"
        AND stay."endedAt" IS NULL AND stay."startedAt" <= CURRENT_TIMESTAMP
      FOR SHARE OF c, p, h, lp, t, stay;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Signing parties or active tenancy no longer match' USING ERRCODE = '23514';
    END IF;

    SELECT "id", "contentHash" INTO current_version, current_version_hash
      FROM public."ContractVersion" WHERE "contractId" = rec."contractId" ORDER BY "number" DESC LIMIT 1;
    IF rec."versionId" IS DISTINCT FROM current_version
       OR rec."versionHash" IS DISTINCT FROM current_version_hash THEN
        RAISE EXCEPTION 'Signing contract version has changed' USING ERRCODE = '23514';
    END IF;

    -- Legacy contracts have no immutable version. Store an allowlisted source
    -- object using the existing column scale for rent and deposit strings.
    IF current_version IS NULL AND NOT EXISTS (
        SELECT 1 FROM public."Contract" c WHERE c."id" = rec."contractId"
          AND rec."snapshot"->'legacySource' = jsonb_build_object(
              'contractId', c."id",
              'roomId', c."roomId",
              'tenantId', c."tenantId",
              'startDate', to_char(c."startDate", 'YYYY-MM-DD'),
              'endDate', to_char(c."endDate", 'YYYY-MM-DD'),
              'monthlyRent', c."monthlyRent"::text,
              'deposit', c."deposit"::text
          )
    ) THEN
        RAISE EXCEPTION 'Legacy contract terms have changed' USING ERRCODE = '23514';
    END IF;

    SELECT "id", "revision" INTO current_record, current_revision
      FROM public."ContractSigningRecord" WHERE "contractId" = rec."contractId" ORDER BY "revision" DESC LIMIT 1;
    IF TG_TABLE_NAME = 'ContractSigningResponse' THEN
        IF current_record IS DISTINCT FROM rec."id" THEN
            RAISE EXCEPTION 'Signing record has been superseded' USING ERRCODE = '23514';
        END IF;
    ELSE
        IF rec."revision" <> COALESCE(current_revision, 0) + 1
           OR rec."previousRecordId" IS DISTINCT FROM current_record
           OR rec."signedOn" > business_day THEN
            RAISE EXCEPTION 'Invalid signing revision or signature date' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "nv01_guard_record" BEFORE INSERT ON public."ContractSigningRecord"
FOR EACH ROW EXECUTE FUNCTION public.trohome_nv01_guard_write();
CREATE TRIGGER "nv01_guard_response" BEFORE INSERT ON public."ContractSigningResponse"
FOR EACH ROW EXECUTE FUNCTION public.trohome_nv01_guard_write();

CREATE FUNCTION public.trohome_nv01_guard_document() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public."ContractSigningRecord"
        WHERE "id" = NEW."recordId" AND "documentSha256" = NEW."sha256") THEN
        RAISE EXCEPTION 'Signing document digest does not match its declaration' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "nv01_document_digest" BEFORE INSERT ON public."ContractSigningDocument"
FOR EACH ROW EXECUTE FUNCTION public.trohome_nv01_guard_document();

CREATE FUNCTION public.trohome_nv01_require_document() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."documentSha256" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public."ContractSigningDocument"
        WHERE "recordId" = NEW."id" AND "sha256" = NEW."documentSha256") THEN
        RAISE EXCEPTION 'The declared signing document is missing' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER "nv01_require_document" AFTER INSERT ON public."ContractSigningRecord"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.trohome_nv01_require_document();

CREATE FUNCTION public.trohome_nv01_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Signing history is append-only' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "nv01_record_immutable" BEFORE UPDATE OR DELETE ON public."ContractSigningRecord"
FOR EACH ROW EXECUTE FUNCTION public.trohome_nv01_immutable();
CREATE TRIGGER "nv01_response_immutable" BEFORE UPDATE OR DELETE ON public."ContractSigningResponse"
FOR EACH ROW EXECUTE FUNCTION public.trohome_nv01_immutable();
CREATE TRIGGER "nv01_document_immutable" BEFORE UPDATE OR DELETE ON public."ContractSigningDocument"
FOR EACH ROW EXECUTE FUNCTION public.trohome_nv01_immutable();

CREATE TRIGGER "nv01_record_no_truncate" BEFORE TRUNCATE ON public."ContractSigningRecord"
FOR EACH STATEMENT EXECUTE FUNCTION public.trohome_nv01_immutable();
CREATE TRIGGER "nv01_response_no_truncate" BEFORE TRUNCATE ON public."ContractSigningResponse"
FOR EACH STATEMENT EXECUTE FUNCTION public.trohome_nv01_immutable();
CREATE TRIGGER "nv01_document_no_truncate" BEFORE TRUNCATE ON public."ContractSigningDocument"
FOR EACH STATEMENT EXECUTE FUNCTION public.trohome_nv01_immutable();

COMMIT;
