-- Proposal only. Review and rehearse before adding to Prisma migration history.
BEGIN;

ALTER TABLE public."Campaign"
  ADD COLUMN "discountPeriods" integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT "Campaign_discount_periods_check"
    CHECK ("discountPeriods" BETWEEN 1 AND 12 AND ("kind" = 'PROMOTION' OR "discountPeriods" = 1));

ALTER TABLE public."PromotionApplication"
  ADD COLUMN "discountPeriods" integer NOT NULL DEFAULT 1,
  ADD COLUMN "conditionsSnapshot" varchar(2000),
  ADD CONSTRAINT "PromotionApplication_discount_periods_check"
    CHECK ("discountPeriods" BETWEEN 1 AND 12 AND ("discountPeriods" = 1 OR "conditionsSnapshot" IS NOT NULL));

-- InvoicePromotion.invoiceId stays unique and Invoice has unique (roomId, period).
DROP INDEX public."InvoicePromotion_applicationId_key";
CREATE INDEX "InvoicePromotion_applicationId_idx" ON public."InvoicePromotion" ("applicationId");

CREATE FUNCTION public.trohome_guard_committed_promotion() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."committedAt" IS NOT NULL THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Committed promotion applications cannot be deleted' USING ERRCODE = '23514';
    END IF;
    IF NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'Committed promotion terms are immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "PromotionApplication_committed_guard"
BEFORE UPDATE OR DELETE ON public."PromotionApplication"
FOR EACH ROW EXECUTE FUNCTION public.trohome_guard_committed_promotion();

CREATE FUNCTION public.trohome_guard_invoice_promotion() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Issued invoice promotions are immutable' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public."Invoice" i
    JOIN public."PromotionApplication" p ON p.id = NEW."applicationId" AND p."contractId" = i."contractId"
    WHERE i.id = NEW."invoiceId" AND p."committedAt" IS NOT NULL
      AND i.period >= p.period
      AND (
        split_part(i.period, '-', 1)::int * 12 + split_part(i.period, '-', 2)::int
        - split_part(p.period, '-', 1)::int * 12 - split_part(p.period, '-', 2)::int
      ) < p."discountPeriods"
      AND NEW."originalRent" = p."originalRent"
      AND NEW."discountAmount" = p."discountAmount"
      AND i.rent = NEW."originalRent" - NEW."discountAmount"
  ) THEN
    RAISE EXCEPTION 'Invoice promotion does not match committed terms' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "InvoicePromotion_snapshot_guard"
BEFORE INSERT OR UPDATE OR DELETE ON public."InvoicePromotion"
FOR EACH ROW EXECUTE FUNCTION public.trohome_guard_invoice_promotion();

COMMIT;
