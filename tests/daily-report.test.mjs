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
  const day = {
    date: "2026-07-26",
    startDate: "2026-07-26",
    endDate: "2026-07-26",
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
  };
  const trailing7 = {
    ...day,
    startDate: "2026-07-20",
    activity: {
      ...day.activity,
      visitors: 240,
      pageViews: 310,
      nameUsers: 41,
      nameActions: 720,
      teamUsers: 12,
      teamActions: 31,
      affiliateClicks: 18,
      proPageUsers: 15,
      proClicks: 8,
      checkoutStarts: 3,
    },
    accounts: {
      ...day.accounts,
      newAccounts: 7,
      signInRequests: 11,
      plansUpdated: 9,
      newsletterSignups: 5,
      proSales: 3,
      revenuePence: 5700,
    },
  };
  const message = dailyReportEmail({ day, trailing7 });

  assert.match(message.subject, /68 users yesterday · 240 over 7 days/);
  assert.match(message.text, /£19\.00 revenue/);
  assert.match(message.text, /TRAILING 7 DAYS — 20 Jul–26 Jul 2026/);
  assert.match(message.text, /£57\.00 revenue/);
  assert.match(message.html, /Classic Football Shirts/);
  assert.match(message.html, /only visitors who allowed analytics/);
  assert.match(message.html, /LAST SEASON/);
  assert.match(message.html, /Football intelligence · performance pulse/);
  assert.match(message.html, /Commercial win/);
  assert.match(message.html, /Trailing 7 complete days/);
  assert.match(message.html, /Top pages over 7 days/);
  assert.deepEqual(message.to, ["jack@spiresdigital.com"]);
});

test("labels test sends without changing the recipient or scheduled subject format", () => {
  const report = {
    date: "2026-07-26",
    activity: {
      visitors: 8,
      pageViews: 10,
      nameUsers: 2,
      nameActions: 6,
      teamUsers: 0,
      teamActions: 0,
      affiliateClicks: 0,
      proPageUsers: 0,
      proClicks: 0,
      checkoutStarts: 0,
    },
    accounts: {
      newAccounts: 0,
      signInRequests: 0,
      plansUpdated: 0,
      newsletterSignups: 0,
      proSales: 0,
      revenuePence: 0,
      registeredUsers: 1,
      activeProUsers: 0,
    },
    topPages: [],
    affiliatePartners: [],
  };
  const regular = dailyReportEmail(report);
  const testMessage = dailyReportEmail(report, "jack@spiresdigital.com", { test: true });

  assert.doesNotMatch(regular.subject, /^\[TEST\]/);
  assert.match(testMessage.subject, /^\[TEST\]/);
  assert.match(testMessage.html, /scheduled delivery is unaffected/);
  assert.deepEqual(testMessage.to, regular.to);
});
