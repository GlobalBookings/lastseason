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
