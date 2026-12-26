# Messaging Socket Data Model

The app keeps data in three stores. In MongoDB, identity-service owns users and friends, and messaging-service owns conversations and messages. The expense service owns money data in PostgreSQL. Redis holds presence (messaging-service) plus the auth cache and sign-up codes (identity-service). The stores share one key: the Mongo `User._id`, which Postgres stores as a plain `user_id` string with no foreign key.

## How the stores connect

```mermaid
flowchart LR
  C[Client :3000] --> G[Gateway]
  G -->|/v1/api/expenses/**| E[expense-service :4004]
  G -->|everything else| M[identity-service :1500]
  G -->|/socket.io, /v1/api/conversations| S[messaging-service :1600]
  M --> MU[(MongoDB<br/>users, friends)]
  M --> R[(Redis<br/>auth cache, OTP)]
  S --> MM[(MongoDB<br/>conversations, messages)]
  S -. "reads fcmtoken, banned, friends" .-> MU
  S --> RP[(Redis<br/>connectedUsers, lastSeen)]
  E --> PG[(PostgreSQL<br/>expenses, budgets, income)]
  PG -. "user_id = User._id (JWT userId)" .-> MU
```

## MongoDB

Schemas: `users` and `friends` are Mongoose models in `services/identity-service/src/models/*.ts`. `conversations` and `messages` are Go structs in `services/messaging-service/internal/store`, which creates their indexes at startup. messaging-service reads `fcmtoken` and `banned` from `users`, and accepted pairs from `friends`. It never writes either.

```mermaid
erDiagram
  User ||--o{ Friend : "requester"
  User ||--o{ Friend : "receiver"
  User }|--o{ Conversation : "participants (exactly 2)"
  Conversation ||--o{ Message : "contains"
  User ||--o{ Message : "sender"
  Conversation |o--o| Message : "lastMessage"

  User {
    ObjectId _id PK
    string username UK "3-30 chars"
    string email UK "lowercase"
    string password "bcrypt hash"
    string avatar
    string fcmtoken
    Date createdAt
    Date updatedAt
  }
  Friend {
    ObjectId _id PK
    ObjectId requester FK "User"
    ObjectId receiver FK "User"
    string status "pending | accepted | blocked"
  }
  Conversation {
    ObjectId _id PK
    ObjectId_array participants FK "User x2"
    ObjectId lastMessage FK "Message"
    Map unreadCount "userId to count"
    Date createdAt
    Date updatedAt
  }
  Message {
    ObjectId _id PK
    ObjectId sender FK "User"
    ObjectId conversation FK "Conversation"
    string content "max 1000"
    string messageType "text | image | audio | file"
    string fileUrl "required unless text"
    string fileName
    number fileSize
    string status "sent | delivered | seen"
    Date deliveredAt
    Date seenAt
    Date createdAt
  }
```

### Indexes

- **users** username, email (unique)
- **conversations** participants (created by messaging-service)
- **messages** conversation + createdAt desc (created by messaging-service)

Databases created before this split may still hold older indexes (`isOnline`, `participants.0 + participants.1`, `lastMessage`, `sender`, `status`, and the `rooms` indexes). Nothing uses them, so they can be dropped.
- **friends** none besides \_id

### Rules in code

- **Conversation** messaging-service saves participants as [sender, recipient] and looks them up with `$all`, so order doesn't matter. Reading history never creates a conversation
- **User** pre-save hashes password (bcrypt, cost 12)
- **User** JWT payload: userId, email, username

## PostgreSQL

Schema: Prisma, `services/expense-service/prisma/schema.prisma`.

```mermaid
erDiagram
  expense_categories ||--o{ expenses : "category_id"
  expense_categories |o--o{ budgets : "category_id (null = overall), cascade"
  expense_categories ||--o{ recurring_expenses : "category_id"
  recurring_expenses |o--o{ expenses : "recurring_id, set null"

  expense_categories {
    uuid id PK
    string user_id "null = global seeded"
    varchar100 name "unique per user_id"
    varchar500 description
    timestamp created_at
    timestamp updated_at
  }
  expenses {
    uuid id PK
    string user_id "Mongo User._id"
    decimal12_2 amount
    char3 currency "default MMK"
    uuid category_id FK
    PaymentMethod payment_method "CASH | KBZ_PAY | AYA_PAY | ONLINE_PAYMENT"
    varchar500 description
    date spent_at
    uuid recurring_id FK "nullable"
    timestamp created_at
    timestamp updated_at
  }
  budgets {
    uuid id PK
    string user_id "Mongo User._id"
    uuid category_id FK "nullable"
    decimal12_2 amount "monthly limit"
    char3 currency
    timestamp created_at
    timestamp updated_at
  }
  incomes {
    uuid id PK
    string user_id "Mongo User._id"
    decimal12_2 amount
    char3 currency
    varchar100 source
    varchar500 description
    date received_at
    timestamp created_at
    timestamp updated_at
  }
  recurring_expenses {
    uuid id PK
    string user_id "Mongo User._id"
    decimal12_2 amount
    char3 currency
    uuid category_id FK
    PaymentMethod payment_method
    varchar500 description
    RecurringFrequency frequency "DAILY | WEEKLY | MONTHLY | YEARLY"
    date start_date
    date end_date "nullable"
    date next_run_at
    boolean active
    timestamp created_at
    timestamp updated_at
  }
```

### Indexes and constraints

- **expenses** (user_id, spent_at), (user_id, category_id)
- **expense_categories** unique (user_id, name), plus partial unique name WHERE user_id IS NULL
- **budgets** unique (user_id, category_id), plus partial unique user_id WHERE category_id IS NULL
- **incomes** (user_id, received_at)
- **recurring_expenses** (user_id, active, next_run_at)

### Rules in code

- **categories** a user sees global rows plus their own; only their own can be edited
- **budgets** warning at 80% used, flagged when exceeded
- **recurring** due expenses are created on read; next_run_at guard stops duplicates
- **all tables** every query filters by user_id from the JWT

## Redis

Clients: node-redis in `services/identity-service/src/middleware/auth.ts`, go-redis in `services/messaging-service/internal/presence`.

### connectedUsers

- **hash** socket.id → user entry JSON (`id`, `userId`, `username`, `socketId`, `isOnline`, `lastSeen`). Written by messaging-service: set on connect, removed on disconnect.

### lastSeen

- **hash** userId → ISO time of the user's last disconnect. Written by messaging-service when a user's last socket closes; read by the `getPresence` event.

### user:{userId}

- **string** cached user for identity-service's auth middleware, 60 s expiry. Deleted when the user changes.

## Things the schema doesn't enforce

**Friend has no timestamps.** The interface declares `createdAt` and `updatedAt`, but the schema has no `{ timestamps: true }`, so they are never saved.

**Duplicate friend requests are possible.** There is no unique index on `(requester, receiver)`, and nothing stops A→B and B→A both existing.

**No cross-database cleanup.** Deleting a Mongo user leaves their Postgres rows behind, because `user_id` is not a real foreign key.

**Conversation summary fields are never written.** Nothing sets `Conversation.lastMessage` or `unreadCount` (messaging-service creates conversations with an empty `unreadCount`), and `Message.deliveredAt` is never set when the status changes to `delivered`.

Messages are routed per user, not per socket: messaging-service puts every socket of a user in a room named after the `userId`, so several tabs and devices all receive events. Redis is not used for routing.