# Last Season Fantasy Assistant

## Product

- Free tools remain available without an account.
- A free passwordless account syncs one fantasy plan across devices.
- Founding Pro is a one-off £19 season pass with no automatic renewal.
- The current pass expires on 30 June 2027.
- Last Season is an independent decision-support product, not a fantasy game.

## Storage and authentication

Cloudflare D1 stores users, hashed one-use sign-in tokens, hashed sessions, plans and billing events. Resend delivers transactional sign-in links. Passwords are not collected or stored.

Apply D1 migrations before deploying a worker which depends on them:

```sh
npx --yes wrangler@4.110.0 d1 migrations apply lastseason-community --remote
```

## Stripe activation

Create a one-time GBP product priced at £19, then configure these encrypted Cloudflare Worker secrets:

- `STRIPE_SECRET_KEY`
- `STRIPE_FANTASY_PRICE_ID`
- `STRIPE_WEBHOOK_SECRET`

Use `https://lastseason.co.uk/api/stripe-webhook` as the webhook endpoint and subscribe it to `checkout.session.completed`. The checkout code attaches the Last Season user ID and season to Stripe metadata. The webhook verifies Stripe's signature before upgrading the account.

Also subscribe the endpoint to `checkout.session.async_payment_succeeded` if delayed payment methods are enabled. A completed Checkout Session only grants Pro access when it is a paid, one-time GBP 1900 session carrying the expected `fantasy_season_pass` and `2026-27` metadata. Checkout creates a Stripe Customer on the first successful purchase and reuses that Customer for later Checkout sessions.

Do not configure the Customer Portal for this non-renewing pass alone. Add it when a separately approved recurring product exists, save the Checkout Session's Customer ID, and create portal sessions server-side for the signed-in account only.

Until all three values are configured, the Pro page safely keeps the product in launch-list mode and does not take payment.

Apply `migrations/0004_stripe_customers.sql` before deploying the worker changes.

## Later B2B invoicing

League and club packages are a separate commercial path from the consumer season pass. Start with Stripe Dashboard invoices, a reusable league/club rendering template, and the Hosted Invoice Page. Configure branding and any bank-transfer payment method in Stripe only after the package, terms, tax treatment and collection process are approved. Add API-created invoices only when a real application event or billing schedule exists; use idempotency keys and handle `invoice.paid`, `invoice.payment_failed`, `charge.refunded` and `credit_note.created` before automating fulfilment or reconciliation.

## Release checks

Run:

```sh
node --check src/worker.js
npm test
npm run check
npm run build
npm run audit:release
```

After deployment, verify the account endpoint returns a signed-out JSON response without a cookie, request one sign-in email from a controlled address, use it once, save a plan, and confirm a second browser can load the same plan.
