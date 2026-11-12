# Wallet tools

Open **Wallet → Insights & tools**. Existing PayNow QR codes, peer settlement confirmation and group balances remain in Wallet.

## Included beta features

- Search descriptions and filter by group, category or Singapore calendar month.
- Personal-share totals and category/month charts computed from the complete matching ledger. The on-screen expense list and CSV export are capped at 5,000 matching records; narrow the filters for larger histories.
- Personal, group, event and category budgets, with a chosen month and warning percentage. Personal budgets use your share; group/event budgets use full expense totals. Edit the budget to change its warning threshold.
- Equal, exact, percentage, weighted, adjusted and itemised splitting. Save named split templates and reuse them from tools.
- Recurring weekly/monthly reminders that create a review draft. They never create an expense automatically. Month-end reminders keep their original day where possible and clamp to shorter months.
- Device drafts scoped to the signed-in account and expired after 30 days. Previously fetched group/member context can be used while offline. The server checks current membership again before accepting any expense. Saving a device draft never starts background financial writes.
- Private PNG/JPEG receipt uploads and background English OCR. Edit item labels, prices and sharing participants; choose service charge and GST percentages. The server recomputes tax, service charge and every share, then stores the reviewed itemisation with the immutable expense.
- CSV import with preview, row selection and duplicate prevention. Columns are `date,description,amount`; dates use `YYYY-MM-DD`, amounts are positive SGD decimals, and a batch contains at most 200 rows. The importing member is the payer; selected group members share each bill equally. A preview expires after 24 hours.
- Dated foreign-currency conversion into a locked SGD expense. Original minor units, the exact published rate ratio, its publication date and source remain attached to the expense. Supported currencies explicitly declare their ISO minor units, including JPY/KRW/VND and three-decimal BHD/KWD.
- Correction history with mandatory reasons in the new composer. A correction supersedes the original expense; confirmed settlements stay confirmed and continue to count.

## Money and privacy rules

The existing `expenses`, `expense_shares` and confirmed `settlements` remain the only balance authority. Money is integer cents; conversion and receipt allocation use integer ratios. PostgreSQL enforces that shares exactly equal the total. The new expense save path uses an account-scoped idempotency key, a transaction and a membership check inside that transaction. Reusing a key with different details is rejected.

Receipt bytes live in private PostgreSQL `wallet_receipts.image_bytes`, separate from public social images. Only the uploader can fetch the image, extracted text or OCR status. Sharing an expense does not publish the receipt. Responses use `Cache-Control: private, no-store`. Images are bounded to 5 MB, 20 megapixels and 8,192 pixels per side; SVG, PDF, URLs and mismatched image types are rejected. The beta retains at most 50 images per person and accepts at most 20 scans per Singapore day. Daily quota counters survive image deletion, and concurrent uploads are serialized. Deleted accounts' private receipt images are purged by the worker.

Device drafts and cached composer context use AsyncStorage. They are account scoped, but are not an encrypted document vault. Device drafts are never automatically uploaded. Revoked or forbidden API responses cannot fall back to cached composer context.

CSV exports neutralize spreadsheet formula prefixes. Duplicate imports use a stable user/group/date/description/amount fingerprint and a transactional lock, so repeated confirmations cannot create duplicate expenses. The import does not connect to a bank, issue a card or move funds.

## Services and deployment

1. Apply migrations `0017_wallet_plus` and `0021_wallet_receipt_usage` through the normal migration runner.
2. Run the API and the separate worker. `processWalletJobs()` generates recurring review drafts, queues budget alerts and processes one receipt scan per tick. Durable PostgreSQL state and row locks make pending work recoverable after a restart.
3. The worker requires `tesseract.js` and outbound access to its trusted English model download on first use. OCR is local CPU work after the model is cached, with a 90-second bound covering initialization and recognition. The cache uses `OCR_CACHE_DIR` or the OS temporary directory (`wibez-ocr`), so a nonroot worker can run with a read-only application directory. Failed scans support manual item entry.
4. Budget, recurring and receipt alerts pass through the normal notification preferences, quiet hours and device push controls. A missing push credential does not stop the in-app notification inbox.
5. Currency lookup calls the public [Frankfurter API](https://frankfurter.dev/). It needs no API key. The amount and bank data are never sent: only a currency pair and date are queried. Daily reference rates can differ from the rate a bank actually charged.

For production growth, move receipt bytes behind a private object-store adapter with authenticated, short-lived access; add a database backup/retention policy and monitor CPU, storage and job failures. PostgreSQL private bytes keep the beta deployable without a public receipt bucket.

## Verification

```bash
corepack pnpm@9.14.4 --filter @wibez/core exec vitest run src/wallet-plus.test.ts
node scripts/test.mjs --api src/__tests__/wallet-plus.test.ts
corepack pnpm@9.14.4 --filter @wibez/mobile exec vitest run src/lib/wallet-drafts.test.ts
corepack pnpm@9.14.4 --filter @wibez/mobile exec vitest run src/lib/wallet-cache.test.ts
```

API tests use isolated test users/groups in the separate local test database, prepared automatically by the API test command. They cover access checks, exact allocation, idempotency, verified itemisation, correction history and confirmed settlements, FX validation, budget alerts, recurring drafts, import deduplication, literal search, receipt privacy and concurrent quota enforcement. Pure tests cover integer conversion, cent conservation, CSV validation and formula-safe export. Native photo permissions and physical-device push still need device testing.

An actual CPU OCR smoke test on 19 October 2026 also passed through authenticated image upload, private PostgreSQL bytes, the worker, English model initialization and the receipt-status API. A generated synthetic receipt produced `Coffee 12.50` and `Sandwich 8.90`, with reviewed suggestions of 1,250 and 890 cents, status `ready`, and zero expense rows. Worker processing took approximately 0.9 seconds on the development machine; this is not a mobile or production latency guarantee. Temporary receipt data and the synthetic image fixture were removed after verification.
