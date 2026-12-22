-- Capture links can be shown again: the token, encrypted by the API with a key the database never
-- sees. Links made before this stay null and are regenerated to be shown.
ALTER TABLE "access_links" ADD COLUMN "token_ciphertext" TEXT;
