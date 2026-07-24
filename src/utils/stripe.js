export const FANTASY_PASS = Object.freeze({
  amount: 1900,
  currency: "gbp",
  kind: "fantasy_season_pass",
  season: "2026-27",
});

const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;

export function fantasyCheckoutForm({ origin, priceId, user }) {
  const form = new URLSearchParams({
    mode: "payment",
    success_url: `${origin}/fantasy-football/my-plan/?upgraded=1`,
    cancel_url: `${origin}/fantasy-football/pro/?checkout=cancelled`,
    client_reference_id: user.id,
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    "metadata[purchase_kind]": FANTASY_PASS.kind,
    "metadata[season]": FANTASY_PASS.season,
    "metadata[user_id]": user.id,
    "payment_intent_data[metadata][purchase_kind]": FANTASY_PASS.kind,
    "payment_intent_data[metadata][season]": FANTASY_PASS.season,
    "payment_intent_data[metadata][user_id]": user.id,
  });

  if (user.stripe_customer_id) {
    form.set("customer", user.stripe_customer_id);
  } else {
    form.set("customer_creation", "always");
    form.set("customer_email", user.email);
  }

  return form;
}

export function fantasyCheckoutIdempotencyKey(userId, now = Date.now()) {
  const hour = Math.floor(now / (60 * 60 * 1000));
  return `fantasy-pass:${FANTASY_PASS.season}:${userId}:${hour}`;
}

function parseStripeSignature(signature) {
  const values = new Map();
  for (const entry of String(signature || "").split(",")) {
    const separator = entry.indexOf("=");
    if (separator < 1) continue;
    const key = entry.slice(0, separator).trim();
    const value = entry.slice(separator + 1).trim();
    if (!key || !value) continue;
    values.set(key, [...(values.get(key) || []), value]);
  }
  return values;
}

function timingSafeEqual(left, right) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return mismatch === 0;
}

export async function verifyStripeSignature(
  payload,
  signature,
  secret,
  now = Date.now(),
) {
  const values = parseStripeSignature(signature);
  const timestamp = Number(values.get("t")?.[0]);
  const providedSignatures = values.get("v1") || [];
  if (
    !Number.isFinite(timestamp)
    || !providedSignatures.length
    || Math.abs(now / 1000 - timestamp) > STRIPE_SIGNATURE_TOLERANCE_SECONDS
  ) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${payload}`),
  );
  const expected = [...new Uint8Array(signed)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return providedSignatures.some((provided) => timingSafeEqual(expected, provided));
}

export function fantasyPassFulfillment(event) {
  if (!["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event?.type)) {
    return { eligible: false, reason: "unhandled_event" };
  }
  if (!/^evt_[A-Za-z0-9]+$/.test(String(event.id || ""))) {
    return { eligible: false, reason: "invalid_event_id" };
  }

  const session = event.data?.object || {};
  const userId = String(session.metadata?.user_id || session.client_reference_id || "");
  const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
  const checks = [
    [session.object === "checkout.session", "invalid_object"],
    [/^cs_(?:test_|live_)?[A-Za-z0-9]+$/.test(String(session.id || "")), "invalid_session_id"],
    [session.mode === "payment", "invalid_mode"],
    [session.payment_status === "paid", "payment_not_settled"],
    [session.metadata?.purchase_kind === FANTASY_PASS.kind, "invalid_purchase_kind"],
    [session.metadata?.season === FANTASY_PASS.season, "invalid_season"],
    [Number(session.amount_total) === FANTASY_PASS.amount, "invalid_amount"],
    [String(session.currency || "").toLowerCase() === FANTASY_PASS.currency, "invalid_currency"],
    [/^[0-9a-f-]{36}$/i.test(userId), "invalid_user_id"],
    [!customerId || /^cus_[A-Za-z0-9]+$/.test(customerId), "invalid_customer_id"],
  ];
  const failed = checks.find(([valid]) => !valid);
  if (failed) return { eligible: false, reason: failed[1] };

  return {
    eligible: true,
    customerId: customerId || null,
    session,
    userId,
  };
}
