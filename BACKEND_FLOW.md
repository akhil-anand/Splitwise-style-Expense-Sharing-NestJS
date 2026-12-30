# Expense sharing backend flow

## Architecture

```mermaid
flowchart LR
  Client --> HTTP[Express middleware and request IDs]
  HTTP --> Controller[Nest controller]
  Controller --> Auth[Session service]
  Controller --> Ledger[Ledger service]
  Controller --> Repo[Group repository]
  Ledger --> Split[Allocation and debt algorithms]
  Ledger --> Repo
  Auth --> Prisma
  Repo --> Prisma
  Prisma --> DB[(PostgreSQL)]
  HTTP --> Log[Pino]
```

The application factory wires the services and repository into the controller. The controller binds Nest metadata directly for native JavaScript modules. It validates requests with Zod and delegates business rules to services. The repository centralizes membership checks, transactions and aggregate reads. The global exception filter returns sanitized errors with request IDs.

## Relationships

```mermaid
erDiagram
  User ||--o{ Session : authenticates
  User ||--o{ Group : owns
  Group ||--|{ Member : contains
  User ||--o{ Member : joins
  Member ||--o{ Expense : pays
  Expense ||--|{ Share : allocates
  User ||--o{ Share : owes
  Member ||--o{ Settlement : sends
  Member ||--o{ Settlement : receives
  User {
    uuid id PK
    string email UK
    string password
  }
  Session {
    string digest PK
    uuid userId FK
    datetime expires
  }
  Group {
    uuid id PK
    uuid ownerId FK
    string name
    string currency
  }
  Member {
    uuid groupId PK,FK
    uuid userId PK,FK
  }
  Expense {
    uuid id PK
    uuid groupId FK
    uuid payerId FK
    uuid requestId
    string description
    int amount
    enum method
    datetime createdAt
  }
  Share {
    uuid expenseId PK,FK
    uuid userId PK,FK
    int amount
    int value
  }
  Settlement {
    uuid id PK
    uuid groupId FK
    uuid fromId FK
    uuid toId FK
    uuid requestId
    int amount
    datetime createdAt
  }
```

Group creation inserts the owner membership atomically. Composite foreign keys require the payer and both settlement parties to belong to the group. The expense transaction verifies every share participant. Shares preserve the input value and final allocated amount. The database enforces nonnegative shares, positive payments and distinct settlement parties.

## Request lifecycle

```mermaid
sequenceDiagram
  participant U as Member
  participant A as API
  participant S as Ledger service
  participant P as PostgreSQL
  U->>A: Bearer token and expense body
  A->>P: Resolve token digest and check expiry
  A->>A: Validate UUIDs, method and integer amounts
  A->>S: Authenticated payer and input
  S->>P: Begin transaction and lock group
  S->>P: Verify membership
  S->>S: Calculate deterministic shares
  S->>P: Look up request ID within group
  alt Replay
    S-->>A: Existing expense or conflict if data changed
  else New request
    S->>P: Verify participants and insert expense with shares
    P-->>S: Commit
    S-->>A: Expense and allocated amounts
  end
  A-->>U: Response with HTTP request ID
```

Registration hashes passwords with salted scrypt. Login checks the derived key with a timing-safe comparison and issues a random bearer token. The database stores its digest and expiry. Logout deletes that session. Members can read group data. Only the owner can add registered users.

## Split and rounding

- Exact splits require the submitted amounts to equal the expense.
- Equal splits use weight one per member and the participant count as divisor.
- Percent splits use integer basis points totaling 10,000.

For weighted splits, multiply the total by each weight, divide by the divisor and take the integer floor. Award remaining minor units in descending order of remainder, with UUID order breaking ties. Splitting 100 units among three equal participants yields 34, 33 and 33. Sorting makes the result stable under retries and costs O(n log n).

## Balances and settlements

```mermaid
flowchart TD
  E[Expense payer credits] --> N[Sum by member]
  S[Participant debits] --> N
  P[Payments sent and received] --> N
  N --> D[Negative balances owe]
  N --> C[Positive balances receive]
  D --> M[Match debtors and creditors]
  C --> M
  M --> R[Suggest smaller outstanding amount]
  R --> T[Members settle outside the app]
  T --> A[Recipient records payment]
  A --> L[Lock group and recompute balances]
  L --> V{Both sides can settle this amount?}
  V -->|Yes| Commit[Append settlement]
  V -->|No| Reject[409 conflict]
```

Net balance equals paid expenses minus allocated shares plus settlements sent minus settlements received. The sum must be zero. PostgreSQL aggregates the ledger on demand, avoiding mutable cached balances. Queries grow with group history. Indexes support group lookups and chronological lists.

For example, Bob owes Alice 101 and Cara owes Bob 101. Bob nets to zero. The suggested repayment is 101 directly from Cara to Alice. The algorithm sorts each side by outstanding amount, then walks both lists. It caps individual suggestions at the database integer limit. This greedy strategy avoids a global optimization search and does not guarantee the fewest possible payments.

A group row lock serializes membership and ledger writes for that group. A new settlement recomputes balances after acquiring the lock. The recipient may confirm a partial payment from any current debtor. A second competing payment sees the updated balance. Identical retries return the earlier record before checking current debt. Separate unique constraints on group and request ID protect expense and settlement writes. Independent groups can progress concurrently.

## CI and deployment

```mermaid
flowchart LR
  Git[Push or PR] --> Init[Generate secrets and start PostgreSQL]
  Init --> DB[Migrate and seed]
  DB --> QA[Lint, formatting, audit and tests]
  QA --> Artifact[Coverage report]
  QA --> Build[Build and verify Compose health]
  Build --> Gate{Main branch push?}
  Gate -->|Yes| Publish[Publish tested image to GHCR]
  Gate -->|No| Cleanup[CI cleanup]
  Publish --> Cleanup
```

Compose runs a one-off migration service before starting the non-root API container. Shutdown hooks disconnect Prisma. See the [README](README.md) for credentials, API examples and deployment permissions.
