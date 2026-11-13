BEGIN;

CREATE TYPE "EmailTokenPurpose" AS ENUM ('password_reset', 'email_verification');

ALTER TABLE "PasswordReset"
ADD COLUMN "purpose" "EmailTokenPurpose" NOT NULL DEFAULT 'password_reset';

CREATE INDEX "PasswordReset_purpose_expiresAt_idx"
ON "PasswordReset"("purpose", "expiresAt");

COMMIT;
