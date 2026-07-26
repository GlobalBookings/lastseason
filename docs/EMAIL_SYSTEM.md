# Last Season email system

## Production setup

- Signup endpoint: `POST /api/fantasy-interest`
- Consent source of truth: Cloudflare D1, table `fantasy_interests`
- Delivery provider: Resend
- Sender: `Last Season <briefing@lastseason.co.uk>`
- Reply-to: `jack@lastseason.co.uk`
- Worker secret: `RESEND_API_KEY` in Cloudflare (never commit the value)
- Account sign-in endpoint: `POST /api/fantasy-auth/request`
- Sign-in sender: `Last Season <briefing@lastseason.co.uk>`

Every valid signup is written to D1 first, then synced to Resend. The Resend contact receives explicit topic preferences for:

- Fantasy gameweek briefing
- Pro season-pass updates

Both topics default to opt-out, so a contact only receives a topic after choosing it on the site. A first-time signup receives one transactional welcome email. Repeat submissions update the existing contact and topic choices without sending another welcome.

The welcome email spells out the exact topics selected, expected frequency, editorial-independence promise, privacy position and unsubscribe controls. Passwordless sign-in emails separately explain why the message arrived, what the link does, its 15-minute expiry and one-use limit, and that the message does not create a marketing subscription.

## Sending a briefing

1. Create a Broadcast in Resend.
2. Select the **Fantasy gameweek briefing** topic.
3. Send from `Last Season <briefing@lastseason.co.uk>`.
4. Use `jack@lastseason.co.uk` as the reply-to address.
5. Send a test, check desktop and mobile rendering, then schedule or send.

Resend Broadcasts provide unsubscribe and preference-management links. Never send a briefing as a loop of transactional API calls.

## Daily owner report

The production Worker sends an operational performance report to
`jack@spiresdigital.com` every morning. Cloudflare Cron runs at 08:00 GMT
(08:00 UTC) and reports both the previous Europe/London calendar day and the
seven complete calendar days ending on that date.

The report combines:

- consented first-party page views and unique browser identifiers;
- fantasy name and squad-planning actions;
- affiliate exits, Pro page visitors, Pro CTA clicks and checkout starts;
- authoritative D1 account, plan, newsletter and Stripe fulfilment totals;
- top pages and affiliate partners.

The email separates yesterday from the trailing seven-day view. Both periods
include audience, tool usage, commercial funnel, account activity, revenue,
top pages and affiliate exits. Registered-user and active-Pro totals are
current production snapshots.

Client interaction events are written to `analytics_events` only after the
visitor has allowed analytics. Generated names, typed keywords, email
addresses and IP addresses are not stored in this table. Events are deleted
after 120 days. Delivery is idempotent by report date and recorded in
`daily_report_deliveries`, so scheduled retries do not create duplicate
emails.

The first report after launch can contain only the part of that day recorded
after deployment. Following reports cover a complete day.

An owner-only test can be sent with `POST /api/admin/daily-report/test` and a
Bearer token matching the `DAILY_REPORT_ADMIN_TOKEN` Worker secret. The JSON
body may contain a `date` in `YYYY-MM-DD` format; otherwise it uses the
previous Europe/London date. Test messages are visibly labelled and do not
write to `daily_report_deliveries`, so they never consume or suppress the
scheduled report.

## Fantasy account sign-in

Fantasy accounts are passwordless. A sign-in request creates a cryptographically random, one-use link which expires after 15 minutes. Only a SHA-256 hash is stored in D1. The email is sent through Resend as a transactional message and does not subscribe the recipient to marketing. Successful verification creates a secure HttpOnly session lasting up to 30 days.

Do not include sign-in emails in a Broadcast or marketing topic. Keep account messages functional and separate from optional briefings.

## Data and deletion

D1 retains the signup source, consent time, last update, status and the two selected interests. Resend stores the delivery contact and topic state. A deletion request must remove the address from both systems. A global Resend unsubscribe must not be silently reversed except by a new explicit signup from that address.

## Operational checks

- Confirm `lastseason.co.uk` remains verified in Resend.
- Keep DKIM and SPF records in Cloudflare DNS.
- Review Resend bounces and complaints before each campaign.
- Keep the Cloudflare Email Routing destination for `jack@lastseason.co.uk` active so replies are received.
