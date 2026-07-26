import assert from "node:assert/strict";
import test from "node:test";

import {
  dailyReportEmail,
  reportDateInLondon,
  utcBoundsForLondonDate,
} from "../src/worker.js";

test("uses the Europe/London calendar date", () => {
  assert.equal(reportDateInLondon(new Date("2026-07-25T22:59:59Z")), "2026-07-25");
  assert.equal(reportDateInLondon(new Date("2026-07-25T23:00:00Z")), "2026-07-26");
  assert.equal(reportDateInLondon(new Date("2026-12-15T23:30:00Z")), "2026-12-15");
});

test("builds UTC query bounds across GMT, BST and clock changes", () => {
  assert.deepEqual(utcBoundsForLondonDate("2026-07-26"), {
    start: "2026-07-25T23:00:00.000Z",
    end: "2026-07-26T23:00:00.000Z",
  });
  assert.deepEqual(utcBoundsForLondonDate("2026-12-15"), {
    start: "2026-12-15T00:00:00.000Z",
    end: "2026-12-16T00:00:00.000Z",
  });
  assert.deepEqual(utcBoundsForLondonDate("2026-03-29"), {
    start: "2026-03-29T00:00:00.000Z",
    end: "2026-03-29T23:00:00.000Z",
  });
  assert.deepEqual(utcBoundsForLondonDate("2026-10-25"), {
    start: "2026-10-24T23:00:00.000Z",
    end: "2026-10-26T00:00:00.000Z",
  });
});

test("renders a useful owner report with consent and source notes", () => {
  const message = dailyReportEmail({
    date: "2026-07-26",
    activity: {
      visitors: 68,
      pageViews: 73,
      nameUsers: 9,
      nameActions: 182,
      teamUsers: 2,
      teamActions: 4,
      affiliateClicks: 3,
      proPageUsers: 2,
      proClicks: 1,
      checkoutStarts: 1,
    },
    accounts: {
      newAccounts: 1,
      signInRequests: 2,
      plansUpdated: 1,
      newsletterSignups: 1,
      proSales: 1,
      revenuePence: 1900,
      registeredUsers: 4,
      activeProUsers: 1,
    },
    topPages: [{ page_path: "/fantasy-football/team-names/leeds/", users: 15, views: 16 }],
    affiliatePartners: [{ partner: "classic-football-shirts", clicks: 3 }],
  });

  assert.match(message.subject, /68 users · 9 name planners · 1 Pro clicks/);
  assert.match(message.text, /£19\.00 revenue/);
  assert.match(message.html, /classic-football-shirts/);
  assert.match(message.html, /only visitors who allowed analytics/);
  assert.deepEqual(message.to, ["jack@spiresdigital.com"]);
});
