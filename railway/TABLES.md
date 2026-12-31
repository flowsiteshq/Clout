# Clout guest passes and NY Social tables

Use https://clout.events/tables?venue=ny-social&source=ny-social for partner entry. Optional table, date (YYYY-MM-DD), time (21:00 or 22:00) and party (1–12) are prefilled. The source is attribution only. Prices and venue permissions come from the server. The December 31, 2026 NYE section sale stays separate.

## Guest and host

Guests register once, set up their pass, choose a selfie or an in-person ID check and send a request. Both desks can approve requests. Approval holds the table for checkout. Only a verified live $99 payment confirms the reservation. Guests revisit My Night for their status. There is no automatic email or SMS delivery. Start checkout at least 31 minutes before arrival. Expired unpaid sessions are cancelled through NY Social and released after acknowledgment. Each seating ends two hours after the scheduled arrival in Houston. Earlier inquiries keep their existing flow.

Hosts sign in at https://clout.events/ops through the NY Social desk. Review payment status in Clout. Scan the guest pass or enter the reference. Verify government-issued photo ID and age in person. A selfie is a visual aid only. Authorized staff can view it for a paid table from one hour before arrival until check-in or the end of the seating. No document or face template is stored. A guest can remove the photo by saving the door check option. Portraits expire after 365 days. Staff handle paid changes and exceptions with the merchant. Refunds do not automatically resell a table.

## Deployment

Use the existing single-replica service and persistent SQLite volume. The guest service requires CLOUT_PROFILE_KEY, a unique 32-byte random key encoded as 64 hexadecimal characters in Railway. Keep the key outside Git and preserve it across deploys. A key change requires a data migration. Keep CLOUT_BRIDGE_KEY configured on both apps.

The request flow works with checkout disabled. Before enabling payments, confirm the Clout merchant, charges, payouts, support details and refund and credit terms. Use only Clout's own account. For reserving tables only, configure CLOUT_TABLES_ONLY=1 and CLOUT_STRIPE_ACCOUNT_ID, CLOUT_STRIPE_SECRET_KEY and CLOUT_STRIPE_WEBHOOK_SECRET as private environment variables. Use a restricted key with account read, Checkout Sessions read/write, and read access to the associated PaymentIntents and Charges. Do not enable membership subscriptions by accident. Test in a separate non-production environment with an isolated volume and simulated venue.

Use the Stripe webhook endpoint https://clout.events/api/billing/webhook. Subscribe to checkout.session.completed, checkout.session.expired, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, charge.refunded, charge.dispute.created, charge.dispute.closed, refund.updated, refund.failed and payment_intent.payment_failed. Redirects never count as proof of payment. Review unsettled, disputed and refunded payments in Stripe.

Check /health/tables for profile configuration and live checkout readiness, and /health/integration for the NY Social bridge. Run npm ci, npm run build, npm test and npm run test:flows in railway with Node 24 and Chromium installed. The tests use temporary data, simulated payments and a test camera.
