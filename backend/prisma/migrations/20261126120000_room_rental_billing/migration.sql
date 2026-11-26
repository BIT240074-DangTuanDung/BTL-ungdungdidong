BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE public."RoomRental" (
  id uuid PRIMARY KEY,
  "roomId" uuid NOT NULL REFERENCES public."Room"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "payerTenancyId" uuid NOT NULL,
  "payerTenantId" uuid NOT NULL,
  "startDate" date NOT NULL,
  "billingThrough" date,
  "monthlyRent" decimal(18,2) NOT NULL,
  "endedAt" timestamptz(3),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "legacyPromotionId" uuid UNIQUE REFERENCES public."PromotionApplication"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RoomRental_payerTenancyId_roomId_payerTenantId_fkey"
    FOREIGN KEY ("payerTenancyId", "roomId", "payerTenantId") REFERENCES public."Tenancy"(id, "roomId", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RoomRental_id_roomId_key" UNIQUE (id, "roomId"),
  CONSTRAINT "RoomRental_values" CHECK ("monthlyRent" <> 'NaN'::numeric AND "monthlyRent" > 0
    AND ("billingThrough" IS NULL OR "billingThrough" >= "startDate"))
);
CREATE UNIQUE INDEX "RoomRental_one_open_per_room" ON public."RoomRental" ("roomId") WHERE "endedAt" IS NULL;
CREATE INDEX "RoomRental_payerTenancyId_roomId_payerTenantId_idx" ON public."RoomRental" ("payerTenancyId", "roomId", "payerTenantId");

ALTER TABLE public."Invoice"
  ALTER COLUMN "contractId" DROP NOT NULL,
  ADD COLUMN "roomRentalId" uuid,
  ADD CONSTRAINT "Invoice_roomRentalId_roomId_fkey" FOREIGN KEY ("roomRentalId", "roomId")
    REFERENCES public."RoomRental"(id, "roomId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Invoice_one_billing_source" CHECK (num_nonnulls("contractId", "roomRentalId") = 1);
CREATE INDEX "Invoice_roomRentalId_roomId_idx" ON public."Invoice" ("roomRentalId", "roomId");

ALTER TABLE public."PromotionApplication"
  ADD COLUMN "roomRentalId" uuid UNIQUE REFERENCES public."RoomRental"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  DROP CONSTRAINT "PromotionApplication_values",
  ADD CONSTRAINT "PromotionApplication_values" CHECK (
    "approvedVersion" > 0
    AND ("acceptedListingVersion" IS NULL OR "acceptedListingVersion" > 0)
    AND "originalRent" <> 'NaN'::numeric
    AND "discountAmount" > 0 AND "discountAmount" = trunc("discountAmount")
    AND "originalRent" - "discountAmount" >= 1
    AND ((num_nonnulls("contractId", "roomRentalId") = 0 AND period IS NULL AND "committedAt" IS NULL)
         OR (num_nonnulls("contractId", "roomRentalId") = 1 AND "acceptedListingVersion" IS NOT NULL
             AND period IS NOT NULL AND period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND "committedAt" IS NOT NULL))
  );

-- Existing invoices provide explicit evidence of the payer. Each room must have exactly one active source.
WITH eligible AS (
  SELECT c.*, t.id AS "payerTenancyId", p.id AS "legacyPromotionId",
    count(*) OVER (PARTITION BY c."roomId") AS candidates
  FROM public."Contract" c
  JOIN public."Room" r ON r.id = c."roomId" AND r.status = 'occupied'
  JOIN public."Tenancy" t ON t."roomId" = c."roomId" AND t."tenantId" = c."tenantId" AND t."endedAt" IS NULL
  LEFT JOIN public."PromotionApplication" p ON p."contractId" = c.id AND p."committedAt" IS NOT NULL
  WHERE c.active AND c."monthlyRent" > 0 AND c."monthlyRent" <> 'NaN'::numeric
    AND (c."endDate" IS NULL OR c."endDate" >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
    AND (SELECT count(*) FROM public."Contract" x WHERE x."roomId" = c."roomId" AND x.active) = 1
    AND EXISTS (SELECT 1 FROM public."Invoice" i WHERE i."contractId" = c.id)
)
INSERT INTO public."RoomRental" (id, "roomId", "payerTenancyId", "payerTenantId", "startDate", "billingThrough", "monthlyRent", "legacyPromotionId")
SELECT gen_random_uuid(), "roomId", "payerTenancyId", "tenantId", "startDate", "endDate", "monthlyRent", "legacyPromotionId"
FROM eligible WHERE candidates = 1;

CREATE FUNCTION public.trohome_guard_room_rental_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW."contractId", NEW."roomRentalId", NEW."roomId", NEW."tenantId")
       IS DISTINCT FROM ROW(OLD."contractId", OLD."roomRentalId", OLD."roomId", OLD."tenantId") THEN
      RAISE EXCEPTION 'Issued invoice billing source is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."roomRentalId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."RoomRental" rr JOIN public."Tenancy" t ON t.id = rr."payerTenancyId"
    WHERE rr.id = NEW."roomRentalId" AND rr."roomId" = NEW."roomId" AND rr."payerTenantId" = NEW."tenantId"
      AND rr."endedAt" IS NULL AND t."endedAt" IS NULL AND t."startedAt" <= statement_timestamp()
      AND rr."startDate" <= (statement_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
      AND NEW.period >= to_char(rr."startDate", 'YYYY-MM')
      AND (rr."billingThrough" IS NULL OR NEW.period <= to_char(rr."billingThrough", 'YYYY-MM'))
  ) THEN
    RAISE EXCEPTION 'Invoice does not match an active rental payer and period' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Invoice_room_rental_guard" BEFORE INSERT OR UPDATE OF "contractId", "roomRentalId", "roomId", "tenantId"
  ON public."Invoice" FOR EACH ROW EXECUTE FUNCTION public.trohome_guard_room_rental_invoice();

CREATE OR REPLACE FUNCTION public.trohome_guard_invoice_promotion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Issued invoice promotions are immutable' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public."Invoice" i
    JOIN public."PromotionApplication" p ON p.id = NEW."applicationId"
    LEFT JOIN public."RoomRental" rr ON rr.id = i."roomRentalId"
    WHERE i.id = NEW."invoiceId" AND p."committedAt" IS NOT NULL
      AND (p."contractId" = i."contractId" OR p."roomRentalId" = i."roomRentalId" OR p.id = rr."legacyPromotionId")
      AND i.period >= p.period
      AND (split_part(i.period, '-', 1)::int * 12 + split_part(i.period, '-', 2)::int
           - split_part(p.period, '-', 1)::int * 12 - split_part(p.period, '-', 2)::int) < p."discountPeriods"
      AND NEW."originalRent" = p."originalRent" AND NEW."discountAmount" = p."discountAmount"
      AND i.rent = NEW."originalRent" - NEW."discountAmount"
  ) THEN
    RAISE EXCEPTION 'Invoice promotion does not match committed terms' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

COMMIT;
