# One public gateway fronts three backends and four data stores

The browser only ever talks to the gateway. The backends reject any request that lacks the gateway's `X-Internal-Secret` header.

Solid boxes run your code. Pink pills are databases. Dashed boxes are third-party APIs. Everything inside the green dashed line has a public URL on Render's free plan, so the internal-secret check is what keeps it reachable only through the gateway.

## How three requests travel

### Log in

1. **Browser** sends `POST /v1/api/auth/login`.
2. **Gateway** applies the general limit (100/min) and the login limit (50 per 30 min), adds the secret, and proxies.
3. **identity-service** finds the user in MongoDB and checks the password with bcrypt.
4. It signs a JWT (15 days) and returns it as an HttpOnly `token` cookie.
5. Every later request carries the cookie. expense-service verifies it with the shared `JWT_SECRET` and never looks up the user.

### Send a chat message

1. **Browser** emits `sendDirectMessage` over the Socket.IO connection.
2. **Gateway** proxies the WebSocket to messaging-service.
3. **messaging-service** finds or creates the conversation and saves the message in MongoDB.
4. If the recipient is online, it emits `newDirectMessage` to them and marks it delivered.
5. It confirms to the sender with `messageSent`. If the recipient is offline, it sends an FCM push instead.

### Scan a payment slip

1. **Browser** uploads the photo to `POST /v1/api/expenses/scan`.
2. **Gateway** matches the `/expenses` prefix and proxies to expense-service.
3. **expense-service** checks the JWT and sends the image to Gemini.
4. It parses Gemini's reply into an expense draft and returns it. Nothing is saved yet.
5. The user reviews the draft, and the browser saves it with `POST /v1/api/expenses` into PostgreSQL.

## What each part owns

| Part | Stack | Owns | Stores |
| --- | --- | --- | --- |
| Gateway | Go | Routing, CORS, rate limits, internal secret | Rate-limit counts in memory |
| identity-service | Node, Express, Mongoose | Sign-up with email OTP, login, password reset (email OTP) and change, users, friends | MongoDB users and friends, Redis (OTP codes, 60s profile cache) |
| messaging-service | Go, Socket.IO | Live messages, message history REST, typing, read receipts, online status, push | MongoDB conversations and messages, Redis (connected users, last seen) |
| expense-service | Node, Express, Prisma | Expenses, income, budgets, recurring rules, reports, slip scan | PostgreSQL |
| Client | React, Vite, Tailwind | Chat and expense screens | None |

Every collection has exactly one writer. The only cross-service access left is messaging-service reading `users.fcmtoken`, `users.banned` and accepted `friends`, which it never writes.