import assert from "node:assert/strict";
import test from "node:test";

import { cleanEvent, safeOrigin } from "../src/worker.js";

test("accepts same-origin production, preview and local requests", () => {
  for (const url of [
    "https://lastseason.co.uk/api/fantasy-checkout",
    "https://preview.lastseason.workers.dev/api/fantasy-checkout",
    "http://127.0.0.1:8799/api/fantasy-checkout",
  ]) {
    const origin = new URL(url).origin;
    assert.equal(safeOrigin(new Request(url, { headers: { origin } })), true);
  }
});

test("accepts the canonical www/apex pair and rejects cross-site origins", () => {
  assert.equal(
    safeOrigin(new Request("https://lastseason.co.uk/api/fantasy-checkout", {
      headers: { origin: "https://www.lastseason.co.uk" },
    })),
    true,
  );
  assert.equal(
    safeOrigin(new Request("https://lastseason.co.uk/api/fantasy-checkout", {
      headers: { origin: "https://example.com" },
    })),
    false,
  );
});

test("allows requests without an Origin header for Stripe and server-to-server calls", () => {
  assert.equal(
    safeOrigin(new Request("https://lastseason.co.uk/api/stripe-webhook")),
    true,
  );
});

test("omits implausible provider round numbers from score cards", () => {
  const baseEvent = {
    idEvent: "123",
    strHomeTeam: "Hull City",
    strAwayTeam: "Middlesbrough",
    intHomeScore: "1",
    intAwayScore: "0",
    dateEvent: "2026-05-23",
    intRound: "180",
  };

  assert.equal(cleanEvent(baseEvent, 46).round, null);
  assert.equal(cleanEvent({ ...baseEvent, intRound: "46" }, 46).round, 46);
});
