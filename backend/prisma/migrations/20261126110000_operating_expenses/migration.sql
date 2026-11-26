BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE public."OperatingExpenseCategory" AS ENUM ('OPERATING', 'REPAIR', 'OTHER');

CREATE TABLE public."OperatingExpense" (
    id uuid PRIMARY KEY,
    "propertyId" uuid NOT NULL REFERENCES public."Property"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "roomId" uuid REFERENCES public."Room"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "repairRequestId" uuid REFERENCES public."RepairRequest"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "createdById" uuid NOT NULL REFERENCES public."User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    title varchar(160) NOT NULL,
    amount numeric(18,2) NOT NULL,
    "spentOn" date NOT NULL,
    category public."OperatingExpenseCategory" NOT NULL,
    note varchar(1000) NOT NULL DEFAULT '',
    version integer NOT NULL DEFAULT 1,
    "requestKey" varchar(100) NOT NULL,
    "requestHash" varchar(64) NOT NULL,
    "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" timestamptz(3) NOT NULL,
    "deletedAt" timestamptz(3),
    CONSTRAINT "OperatingExpense_values_check" CHECK (
      amount > 0 AND amount <> 'NaN'::numeric AND char_length(btrim(title)) > 0 AND version >= 1
      AND ("repairRequestId" IS NULL OR ("roomId" IS NOT NULL AND category = 'REPAIR'))
    )
);

CREATE UNIQUE INDEX "OperatingExpense_createdById_requestKey_key" ON public."OperatingExpense" ("createdById", "requestKey");
CREATE INDEX "OperatingExpense_propertyId_spentOn_id_idx" ON public."OperatingExpense" ("propertyId", "spentOn", id);
CREATE INDEX "OperatingExpense_roomId_spentOn_id_idx" ON public."OperatingExpense" ("roomId", "spentOn", id);
CREATE INDEX "OperatingExpense_repairRequestId_idx" ON public."OperatingExpense" ("repairRequestId");
CREATE UNIQUE INDEX "OperatingExpense_active_repair_key" ON public."OperatingExpense" ("repairRequestId")
  WHERE "repairRequestId" IS NOT NULL AND "deletedAt" IS NULL;

CREATE FUNCTION public.trohome_guard_expense_scope() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."roomId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."Room" r WHERE r.id = NEW."roomId" AND r."propertyId" = NEW."propertyId"
  ) THEN
    RAISE EXCEPTION 'Room does not belong to the expense property' USING ERRCODE = '23514';
  END IF;
  IF NEW."repairRequestId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."RepairRequest" r WHERE r.id = NEW."repairRequestId" AND r."roomId" = NEW."roomId"
  ) THEN
    RAISE EXCEPTION 'Repair request does not belong to the expense room' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "OperatingExpense_scope_guard"
BEFORE INSERT OR UPDATE OF "propertyId", "roomId", "repairRequestId" ON public."OperatingExpense"
FOR EACH ROW EXECUTE FUNCTION public.trohome_guard_expense_scope();

COMMIT;
