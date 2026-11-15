-- Existing rows retain local OCR. Google receives bytes only after recorded consent.
ALTER TABLE wallet_receipts DROP CONSTRAINT wallet_receipts_mime_type_check;
ALTER TABLE wallet_receipts ADD CONSTRAINT wallet_receipts_mime_type_check CHECK(mime_type IN ('image/png','image/jpeg','application/pdf'));
ALTER TABLE wallet_receipts ADD COLUMN provider text NOT NULL DEFAULT 'local' CHECK(provider IN ('local','google_document_ai'));
ALTER TABLE wallet_receipts ADD COLUMN cloud_consented_at timestamptz;
ALTER TABLE wallet_receipts ADD COLUMN structured jsonb;
ALTER TABLE wallet_receipts ADD CONSTRAINT wallet_receipts_cloud_consent_check CHECK(provider <> 'google_document_ai' OR cloud_consented_at IS NOT NULL);
ALTER TABLE wallet_receipts ADD CONSTRAINT wallet_receipts_pdf_provider_check CHECK(mime_type <> 'application/pdf' OR provider='google_document_ai');
