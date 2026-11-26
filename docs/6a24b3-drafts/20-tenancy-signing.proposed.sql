BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public."TenancySigning" (
  id uuid PRIMARY KEY,
  "tenancyId" uuid NOT NULL,
  "roomId" uuid NOT NULL,
  "tenantId" uuid NOT NULL,
  "ownerId" uuid NOT NULL REFERENCES public."User"(id) ON DELETE RESTRICT,
  "signerId" uuid NOT NULL REFERENCES public."User"(id) ON DELETE RESTRICT,
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY ("tenancyId", "roomId", "tenantId")
    REFERENCES public."Tenancy"(id, "roomId", "tenantId") ON DELETE RESTRICT,
  CONSTRAINT "TenancySigning_distinct_parties" CHECK ("ownerId" <> "signerId"),
  UNIQUE ("tenancyId", "ownerId", "signerId")
);

CREATE TABLE public."TenancySigningChoice" (
  id uuid PRIMARY KEY,
  "signingId" uuid NOT NULL REFERENCES public."TenancySigning"(id) ON DELETE RESTRICT,
  sequence bigint GENERATED ALWAYS AS IDENTITY,
  party text NOT NULL CHECK (party IN ('host', 'tenant')),
  choice text NOT NULL CHECK (choice IN ('SIGNED', 'NOT_SIGNED')),
  "actorId" uuid NOT NULL REFERENCES public."User"(id) ON DELETE RESTRICT,
  "createdAt" timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX "TenancySigning_room_idx" ON public."TenancySigning"("roomId");
CREATE INDEX "TenancySigningChoice_latest_idx"
  ON public."TenancySigningChoice"("signingId", party, sequence DESC);

CREATE FUNCTION public.trohome_guard_tenancy_signing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Signing history is immutable' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public."TenancySigning" s
    JOIN public."Tenancy" t ON t.id = s."tenancyId"
    JOIN public."Room" r ON r.id = t."roomId"
    JOIN public."Property" p ON p.id = r."propertyId"
    JOIN public."User" u ON u.id = s."signerId" AND u."tenantId" = t."tenantId"
    WHERE s.id = NEW."signingId" AND t."endedAt" IS NULL AND t."startedAt" <= clock_timestamp()
      AND p."ownerId" = s."ownerId" AND NOT u.disabled AND u.role = 'tenant'
      AND NEW."actorId" = CASE WHEN NEW.party = 'host' THEN s."ownerId" ELSE s."signerId" END
  ) THEN
    RAISE EXCEPTION 'The signing party or tenancy no longer matches' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "TenancySigning_immutable"
  BEFORE UPDATE OR DELETE ON public."TenancySigning"
  FOR EACH ROW EXECUTE FUNCTION public.trohome_guard_tenancy_signing();
CREATE TRIGGER "TenancySigningChoice_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON public."TenancySigningChoice"
  FOR EACH ROW EXECUTE FUNCTION public.trohome_guard_tenancy_signing();
COMMIT;
