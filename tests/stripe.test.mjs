import assert from "node:assert/strict";
import { createHmac, webcrypto } from "node:crypto";
import test from "node:test";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const {
  FANTASY_PASS,
  fantasyCheckoutForm,
  fantasyCheckoutIdempotencyKey,
  fantasyPassFulfillment,
  verifyStripeSignature,
} = await import("../src/utils/stripe.js");

const user = {
  email: "supporter@example.com",
  id: "123e4567-e89b-12d3-a456-426614174000",
};

function checkoutEvent(overrides = {}) {
  const session = {
    amount_total: FANTASY_PASS.amount,
    client_reference_id: user.id,
    currency: FANTASY_PASS.currency,
    customer: "cus_LastSeason123",
    id: "cs_test_LastSeason123",
    metadata: {
      purchase_kind: FANTASY_PASS.kind,
      season: FANTASY_PASS.season,
      user_id: user.id,
    },
    mode: "payment",
    object: "checkout.session",
    payment_status: "paid",
    ...overrides,
  };
  return {
    data: { object: session },
    id: "evt_LastSeason123",
    type: "checkout.session.completed",
  };
}

test("builds a one-time Checkout Session from an existing Price", () => {
  const form = fantasyCheckoutForm({
    origin: "https://lastseason.co.uk",
    priceId: "price_LastSeason123",
    user,
  });

  assert.equal(form.get("mode"), "payment");
  assert.equal(form.get("line_items[0][price]"), "price_LastSeason123");
  assert.equal(form.get("line_items[0][quantity]"), "1");
  assert.equal(form.get("customer_creation"), "always");
  assert.equal(form.get("customer_email"), user.email);
  assert.equal(form.get("metadata[purchase_kind]"), FANTASY_PASS.kind);
  assert.equal(form.get("metadata[season]"), FANTASY_PASS.season);
  assert.equal(form.get("metadata[user_id]"), user.id);
  assert.equal(form.has("subscription_data[metadata][user_id]"), false);
});

test("reuses a stored Stripe Customer without overriding its email", () => {
  const form = fantasyCheckoutForm({
    origin: "https://lastseason.co.uk",
    priceId: "price_LastSeason123",
    user: { ...user, stripe_customer_id: "cus_LastSeason123" },
  });

  assert.equal(form.get("customer"), "cus_LastSeason123");
  assert.equal(form.has("customer_creation"), false);
  assert.equal(form.has("customer_email"), false);
});

test("keeps Checkout retries idempotent within an hour", () => {
  const start = Date.UTC(2026, 6, 24, 10, 5);
  assert.equal(
    fantasyCheckoutIdempotencyKey(user.id, start),
    fantasyCheckoutIdempotencyKey(user.id, start + 50 * 60 * 1000),
  );
  assert.notEqual(
    fantasyCheckoutIdempotencyKey(user.id, start),
    fantasyCheckoutIdempotencyKey(user.id, start + 60 * 60 * 1000),
  );
});

test("accepts any valid v1 signature during webhook-secret rotation", async () => {
  const secret = "whsec_test_only";
  const payload = JSON.stringify(checkoutEvent());
  const timestamp = 1784887200;
  const signature = createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");

  assert.equal(
    await verifyStripeSignature(
      payload,
      `t=${timestamp},v1=invalid,v1=${signature}`,
      secret,
      timestamp * 1000,
    ),
    true,
  );
  assert.equal(
    await verifyStripeSignature(payload, `t=${timestamp},v1=${signature}`, secret, (timestamp + 301) * 1000),
    false,
  );
});

test("fulfills only the exact paid 2026/27 season pass", () => {
  const accepted = fantasyPassFulfillment(checkoutEvent());
  assert.equal(accepted.eligible, true);
  assert.equal(accepted.userId, user.id);
  assert.equal(accepted.customerId, "cus_LastSeason123");

  for (const [overrides, reason] of [
    [{ amount_total: 0 }, "invalid_amount"],
    [{ currency: "usd" }, "invalid_currency"],
    [{ mode: "subscription" }, "invalid_mode"],
    [{ payment_status: "unpaid" }, "payment_not_settled"],
    [{ metadata: { purchase_kind: FANTASY_PASS.kind, season: "2027-28", user_id: user.id } }, "invalid_season"],
    [{ metadata: { purchase_kind: "club_invoice", season: FANTASY_PASS.season, user_id: user.id } }, "invalid_purchase_kind"],
  ]) {
    assert.deepEqual(fantasyPassFulfillment(checkoutEvent(overrides)), {
      eligible: false,
      reason,
    });
  }
});

test("fulfills a settled delayed payment but ignores unrelated events", () => {
  const delayed = checkoutEvent();
  delayed.type = "checkout.session.async_payment_succeeded";
  assert.equal(fantasyPassFulfillment(delayed).eligible, true);
  assert.deepEqual(fantasyPassFulfillment({ type: "invoice.paid" }), {
    eligible: false,
    reason: "unhandled_event",
  });
});
