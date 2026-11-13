-- Reference copy included in 20261104103000_step2_foundation; do not execute separately.
-- Extra database invariants not expressible in Prisma 6.
ALTER TABLE "User" ADD CONSTRAINT "User_email_normalized"
  CHECK (email IS NULL OR (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254 AND position('@' in email) > 1));
ALTER TABLE "User" ADD CONSTRAINT "User_verified_email_present"
  CHECK ("emailVerifiedAt" IS NULL OR email IS NOT NULL);
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_values"
  CHECK ("expiresAt" > "createdAt" AND "tokenHash" ~ '^[a-f0-9]{64}$' AND "credentialVersion" ~ '^[a-f0-9]{64}$');
ALTER TABLE "PasswordReset" ADD CONSTRAINT "PasswordReset_values"
  CHECK ("expiresAt" > "createdAt" AND "tokenHash" ~ '^[a-f0-9]{64}$' AND ("usedAt" IS NULL OR "usedAt" BETWEEN "createdAt" AND "expiresAt"));
CREATE UNIQUE INDEX "HostApplication_one_pending" ON "HostApplication" ("userId") WHERE status = 'pending';
ALTER TABLE "HostApplication" ADD CONSTRAINT "HostApplication_decision"
  CHECK ((status = 'pending' AND "reviewedAt" IS NULL AND "reviewedById" IS NULL)
    OR (status <> 'pending' AND "reviewedAt" IS NOT NULL AND "reviewedById" IS NOT NULL AND "reviewedById" <> "userId"));
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_values"
  CHECK ("byteSize" > 0 AND width > 0 AND height > 0
    AND "mimeType" IN ('image/jpeg','image/png','image/webp','image/heic','image/heif')
    AND length("storageKey") <= 500
    AND "storageKey" ~ '^[a-zA-Z0-9][a-zA-Z0-9/_.-]*$'
    AND position('..' in "storageKey") = 0);
CREATE UNIQUE INDEX "Viewing_one_open_per_user_room" ON "Viewing" ("userId", "roomId") WHERE status IN ('pending','confirmed');
ALTER TABLE "Viewing" ADD CONSTRAINT "Viewing_values"
  CHECK ("scheduledAt" > "createdAt"
    AND ((status = 'cancelled' AND "cancelledAt" IS NOT NULL) OR (status <> 'cancelled' AND "cancelledAt" IS NULL))
    AND ((status = 'completed' AND "completedAt" >= "scheduledAt") OR (status <> 'completed' AND "completedAt" IS NULL))
    AND (status <> 'completed' OR "completedAt" IS NOT NULL));
ALTER TABLE "Review" ADD CONSTRAINT "Review_rating" CHECK (rating BETWEEN 1 AND 5);
CREATE UNIQUE INDEX "ViolationReport_one_open" ON "ViolationReport" ("reporterId", "roomId") WHERE status IN ('pending','investigating');
ALTER TABLE "ViolationReport" ADD CONSTRAINT "ViolationReport_values"
  CHECK (length(btrim(reason)) > 0 AND
    ((status IN ('pending','investigating') AND "resolvedAt" IS NULL AND "resolvedById" IS NULL)
     OR (status IN ('resolved','dismissed') AND "resolvedAt" IS NOT NULL AND "resolvedById" IS NOT NULL)));
ALTER TABLE "Amenity" ADD CONSTRAINT "Amenity_values" CHECK (code ~ '^[a-z][a-z0-9_]{0,63}$' AND length(btrim(name)) > 0);
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_values" CHECK (platform IN ('android','ios','web') AND length(btrim(token)) > 0);
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_values" CHECK (length(btrim("eventKey")) > 0 AND length(btrim(title)) > 0 AND length(btrim(type)) > 0);
ALTER TABLE "ServiceCharge" ADD CONSTRAINT "ServiceCharge_values" CHECK ("unitPrice" >= 0 AND length(btrim(name)) > 0 AND length(btrim(unit)) > 0);
ALTER TABLE "InvoiceCharge" ADD CONSTRAINT "InvoiceCharge_values" CHECK ("unitPrice" >= 0 AND quantity > 0 AND length(btrim(name)) > 0 AND length(btrim(unit)) > 0);
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_values"
  CHECK (amount > 0 AND length(btrim("idempotencyKey")) >= 16
    AND ((status = 'confirmed' AND "confirmedAt" IS NOT NULL) OR (status <> 'confirmed' AND "confirmedAt" IS NULL)));
ALTER TABLE "ContractAmendment" ADD CONSTRAINT "ContractAmendment_values"
  CHECK (("previousEndDate" IS NULL OR "newEndDate" > "previousEndDate") AND length(btrim(reason)) > 0);
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_values"
  CHECK (length(btrim(action)) > 0 AND length(btrim("entityType")) > 0 AND jsonb_typeof(details) = 'object');

-- Preserve historical records through ordinary application DML.
CREATE FUNCTION trohome_reject_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Historical records are append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "AuditLog_append_only" BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION trohome_reject_history_mutation();
CREATE TRIGGER "ContractAmendment_append_only" BEFORE UPDATE OR DELETE ON "ContractAmendment"
  FOR EACH ROW EXECUTE FUNCTION trohome_reject_history_mutation();
CREATE FUNCTION trohome_protect_confirmed_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'confirmed' THEN
    RAISE EXCEPTION 'Confirmed payments cannot be changed or deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Payment_protect_confirmed" BEFORE UPDATE OR DELETE ON "Payment"
  FOR EACH ROW EXECUTE FUNCTION trohome_protect_confirmed_payment();
