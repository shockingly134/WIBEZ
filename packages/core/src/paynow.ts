/**
 * PayNow QR — EMVCo merchant-presented QR, as used by SGQR.
 *
 * The whole payload is generated locally. PayNow QR is a data format, not an
 * API: a payer's bank app reads the code, and the money moves bank-to-bank.
 * Nothing here talks to a payment provider, and nothing here can confirm that a
 * payment arrived — see `apps/api/src/routes/payments.ts` for how that gap is
 * handled honestly rather than papered over.
 *
 * PayNow is push-based and cannot do authorisation holds (DECISIONS, 2026-08-24),
 * which is why deposits stay on card pre-auth and only the activity payment and
 * the S$2 fee go over PayNow.
 */

/** EMVCo tag ids, named so the payload reads as something other than magic numbers. */
const TAG = {
  PAYLOAD_FORMAT: "00",
  POINT_OF_INITIATION: "01",
  MERCHANT_ACCOUNT: "26",
  MERCHANT_CATEGORY: "52",
  CURRENCY: "53",
  AMOUNT: "54",
  COUNTRY: "58",
  MERCHANT_NAME: "59",
  MERCHANT_CITY: "60",
  ADDITIONAL_DATA: "62",
  CRC: "63",
} as const;

/** Inside tag 26. */
const PAYNOW = {
  IDENTIFIER: "00",
  PROXY_TYPE: "01",
  PROXY_VALUE: "02",
  AMOUNT_EDITABLE: "03",
  EXPIRY: "04",
} as const;

export const SGD = "702";
export const SG = "SG";

export type PayNowProxy =
  /** A mobile number in +65XXXXXXXX form. */
  | { kind: "mobile"; value: string }
  /** A UEN — the business identifier PayNow pays into. */
  | { kind: "uen"; value: string };

export type PayNowRequest = {
  proxy: PayNowProxy;
  /** Integer cents. Money is never a float — CLAUDE.md rule 2. */
  amount_cents: number;
  /** Shown in the payer's bank app. Keep it short; banks truncate. */
  reference: string;
  merchant_name: string;
  merchant_city?: string;
  /** When the QR stops being valid. Banks enforce this. */
  expires_at?: Date;
  /**
   * A fixed amount is the point: an editable one invites a payer to type
   * something else and makes reconciliation guesswork.
   */
  editable_amount?: boolean;
};

/** One EMVCo tag-length-value field. Length is two digits, so 99 chars max. */
export function tlv(id: string, value: string): string {
  if (value.length > 99) {
    throw new Error(`EMVCo field ${id} is ${value.length} characters; the limit is 99`);
  }
  return `${id}${String(value.length).padStart(2, "0")}${value}`;
}

/**
 * CRC-16/CCITT-FALSE: polynomial 0x1021, initial value 0xFFFF, no reflection
 * and no final XOR. Computed over the whole payload including the literal
 * "6304" that introduces the checksum field itself.
 */
export function crc16(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** `1234` cents becomes `"12.34"` — EMVCo wants a plain decimal string. */
export function amountField(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new Error("Amount must be a non-negative whole number of cents");
  }
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/** Singapore mobile numbers are +65 followed by eight digits starting 6, 8 or 9. */
export function normaliseMobile(raw: string): string {
  const digits = raw.replace(/[^\d]/g, "");
  const local = digits.startsWith("65") && digits.length === 10 ? digits.slice(2) : digits;
  if (!/^[689]\d{7}$/.test(local)) {
    throw new Error(`${raw} is not a Singapore mobile number`);
  }
  return `+65${local}`;
}

/** A UEN is 9 or 10 characters, letters and digits. */
export function normaliseUen(raw: string): string {
  const uen = raw.trim().toUpperCase();
  if (!/^[0-9A-Z]{9,10}$/.test(uen)) {
    throw new Error(`${raw} is not a UEN`);
  }
  return uen;
}

const yyyymmdd = (d: Date) =>
  `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;

/**
 * Bank apps show the reference back to the payer, and several truncate or
 * reject punctuation. Uppercase alphanumerics and dashes only, 25 characters.
 */
export function normaliseReference(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^0-9A-Z-]/g, "").slice(0, 25);
  if (cleaned.length === 0) throw new Error("Reference cannot be empty");
  return cleaned;
}

export function buildPayNowPayload(req: PayNowRequest): string {
  const proxyValue =
    req.proxy.kind === "mobile"
      ? normaliseMobile(req.proxy.value)
      : normaliseUen(req.proxy.value);

  const merchantAccount =
    tlv(PAYNOW.IDENTIFIER, "SG.PAYNOW") +
    tlv(PAYNOW.PROXY_TYPE, req.proxy.kind === "mobile" ? "0" : "2") +
    tlv(PAYNOW.PROXY_VALUE, proxyValue) +
    tlv(PAYNOW.AMOUNT_EDITABLE, req.editable_amount ? "1" : "0") +
    (req.expires_at ? tlv(PAYNOW.EXPIRY, yyyymmdd(req.expires_at)) : "");

  const body =
    // "12" marks a dynamic QR: one code per transaction, which is what makes
    // the reference meaningful when reconciling.
    tlv(TAG.PAYLOAD_FORMAT, "01") +
    tlv(TAG.POINT_OF_INITIATION, "12") +
    tlv(TAG.MERCHANT_ACCOUNT, merchantAccount) +
    tlv(TAG.MERCHANT_CATEGORY, "0000") +
    tlv(TAG.CURRENCY, SGD) +
    tlv(TAG.AMOUNT, amountField(req.amount_cents)) +
    tlv(TAG.COUNTRY, SG) +
    tlv(TAG.MERCHANT_NAME, req.merchant_name.slice(0, 25)) +
    tlv(TAG.MERCHANT_CITY, (req.merchant_city ?? "Singapore").slice(0, 15)) +
    tlv(TAG.ADDITIONAL_DATA, tlv("01", normaliseReference(req.reference)));

  // The checksum covers its own tag and length, hence the trailing "6304".
  const withCrcTag = `${body}${TAG.CRC}04`;
  return `${withCrcTag}${crc16(withCrcTag)}`;
}

/** Reads a payload back into its fields. Used by the tests and by the console. */
export function parseEmvQr(payload: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i + 4 <= payload.length) {
    const id = payload.slice(i, i + 2);
    const len = Number(payload.slice(i + 2, i + 4));
    if (!Number.isFinite(len)) break;
    out[id] = payload.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return out;
}

export function verifyPayNowPayload(payload: string): boolean {
  if (payload.length < 8) return false;
  const body = payload.slice(0, -4);
  const given = payload.slice(-4).toUpperCase();
  return crc16(body) === given;
}

/**
 * The reference a group sees and the admin reconciles against.
 *
 * Built from the receipt-style request id rather than a running counter, so two
 * groups paying at once can never collide, and short enough that a bank app
 * shows all of it.
 */
export function paymentReference(requestId: string, kind: "activity" | "deposit" = "activity"): string {
  const short = requestId.replace(/-/g, "").slice(0, 8).toUpperCase();
  return normaliseReference(`WIBEZ-${kind === "deposit" ? "D" : "A"}${short}`);
}

/**
 * The reference on a member-to-member transfer.
 *
 * A distinct prefix from `paymentReference`, and deliberately so: that one
 * marks money WIBEZ receives and reconciles against a bank statement. This
 * marks money WIBEZ never sees. A `WIBEZ-` reference sitting against a transfer
 * WIBEZ did not receive would make the admin's statement unreadable.
 */
export function settlementReference(settlementId: string): string {
  const short = settlementId.replace(/-/g, "").slice(0, 8).toUpperCase();
  return normaliseReference(`SPLIT-${short}`);
}

/**
 * The reference on one member's share, when the group has chosen to each pay
 * WIBEZ directly rather than nominate a payer.
 *
 * Keyed on the payment row, not the request: `paymentReference` derives purely
 * from the request id, and `payments.reference` is uniquely indexed, so six
 * members paying one request would collide on insert.
 */
export function shareReference(paymentId: string): string {
  const short = paymentId.replace(/-/g, "").slice(0, 8).toUpperCase();
  return normaliseReference(`WIBEZ-S${short}`);
}
