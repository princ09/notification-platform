# Notification platform

Decides whether, when and how to notify a user. Node backend plus a static demo with a simulated clock.

- **Live demo:** https://princ09.github.io/notification-platform/ (pick "Live API" to use the Render backend)
- **API:** https://notification-platform-tmpr.onrender.com/health

## What it does
- **Templates** with `{{variables}}`; a missing variable is an error, not a blank.
- **Preferences:** channels (push, email, sms), category opt-outs, quiet hours in the user's timezone, digest categories.
- **Rules in order:** de-duplication key, opt-out (urgent security messages ignore it), channel fallback, digest batching (08:00 local), quiet hours (deferred to when they end), smart send time, daily cap of 5 non-urgent messages.
- **Smart send time:** the user's "opened a message" events build an hourly histogram; non-urgent messages wait for the most-opened local hour (10:00 until there is data).
- `tick(now)` releases due messages and digests. Delivery is a mock outbox.

## API
`POST /templates`, `PUT /users/:id`, `POST /notify`, `POST /open`, `POST /tick`, `GET /outbox`.

## Run
    npm test
    npm start

## Honest limits
- Nothing is actually delivered; there are no email, push or SMS providers, retries or bounce handling.
- "Smart" send time is a most-opened-hour histogram, not a trained model.
- State is in memory, shared by all demo visitors, and resets on restart. Render free sleeps when idle (about 50 s to wake). No auth. The demo accepts a client-supplied timestamp so you can fast-forward.
