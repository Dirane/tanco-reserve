# @tanco/sdk

Typed TypeScript client for the Tanco Reserve API and a webhook signature verifier. No runtime dependencies;
works in browsers (public booking API) and Node ≥ 18 (admin API, webhooks).

```ts
import { TancoClient, isTancoError } from '@tanco/sdk';

const tanco = new TancoClient({ baseUrl: 'https://api.example.com', publicKey: 'pk_live_…' });

const { services } = await tanco.public.catalog('luxe-hair-studio');
const day = await tanco.public.serviceAvailability(services[0].id, { tenant: 'luxe-hair-studio', date: '2027-01-12' });
const hold = await tanco.public.hold({ tenant: 'luxe-hair-studio', service_id: services[0].id, start: day.slots[0].start });
const booking = await tanco.public.confirm({
  hold_token: hold.hold_token,
  guest: { name: 'Alex', email: 'alex@example.com' },
  policy_accepted: true,
  consent_version: '2026-11-v1',
});
if (booking.paymentPending) location.href = booking.checkout_url!; // HTTP 202: deposit or prepayment due
```

| Area | Methods |
|---|---|
| Public (browser-safe) | `catalog`, `tableAvailability`, `serviceAvailability`, `sessions`, `stayCalendar`, `hold`, `confirm`, `booking`, `reschedule`, `cancel`, `requestBookingLinks`, `joinWaitlist`, `waitlistStatus` |
| Admin (server only) | `login`, `verifyMfa`, `restaurant`, `bookings` (search + cursor), `services`, `createService`, `updateService`, `setServiceResources`, `resources`, `createResource`, `bookingReport`, webhook endpoints (`create`, `list`, `rotate`, `test`, `deliveries`, `replay`) |
| Anything else | `tanco.request(method, path, { query, body, idempotencyKey, admin })` |

**Idempotency.** `hold`, `confirm` and `reschedule` send an `Idempotency-Key` (generated if you don't pass one).
Retrying with the same key replays the original response instead of booking twice.

**Errors.** Every failure throws `TancoApiError`: `status`, stable `code` (use it in logic and as a translation key),
`message`, `details`, `requestId` (quote it to support), `retryable`, `retryAfterSeconds`, `fieldErrors()`.
`SLOT_UNAVAILABLE` (409) and `HOLD_EXPIRED` (410) need a new choice, not a retry.

```ts
try { await tanco.public.hold(input); }
catch (e) {
  if (isTancoError(e, 'SLOT_UNAVAILABLE')) showAlternatives(e.details?.alternatives);
  else if (isTancoError(e) && e.retryable) retryLater(e.retryAfterSeconds);
  else throw e;
}
```

## Webhooks (server)

```ts
import express from 'express';
import { constructEvent } from '@tanco/sdk/webhooks';

app.post('/tanco-webhooks', express.raw({ type: 'application/json' }), async (req, res) => {
  let event;
  try { event = constructEvent(req.body, req.headers, process.env.TANCO_WEBHOOK_SECRET!); }
  catch { return res.sendStatus(400); }
  if (await alreadyProcessed(event.id)) return res.sendStatus(200); // at-least-once delivery
  await handle(event.type, event.data);
  res.sendStatus(200);
});
```

Verification checks `X-Tanco-Signature` (`v1=` HMAC-SHA256 of `"<timestamp>.<raw body>"`), rejects timestamps
older than 5 minutes, and accepts any of several `v1=` values during secret rotation. Always pass the **raw** body.

Tests: `pnpm --filter @tanco/sdk test` (unit) and `apps/api/test/sdk-contract.test.ts` (against the real API).
