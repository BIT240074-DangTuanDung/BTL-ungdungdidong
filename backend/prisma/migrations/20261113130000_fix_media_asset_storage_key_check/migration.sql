ALTER TABLE "MediaAsset" DROP CONSTRAINT "MediaAsset_values";

ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_values"
  CHECK ("byteSize" > 0 AND width > 0 AND height > 0
    AND "mimeType" IN ('image/jpeg','image/png','image/webp','image/heic','image/heif')
    AND length("storageKey") <= 500
    AND "storageKey" ~ '^[a-zA-Z0-9][a-zA-Z0-9/_.-]*$'
    AND position('..' in "storageKey") = 0);
