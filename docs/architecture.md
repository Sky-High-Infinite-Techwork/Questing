# Questing architecture

**Update this map in the same PR whenever you move a boundary** between parts or change which part owns a job.

## How a request travels on main

```mermaid
flowchart TD
    Phone["Phone app"] -->|POST action| Server["Server"]
    Phone -.->|imports| Shared["Shared contract"]
    Server -.->|imports| Shared
    Server -->|Prisma| DB["PostgreSQL"]
```

- The [phone](../app/shell/front-door.tsx) owns screens and local sign-in state. It [sends actions](../app/actions/send.ts) to `POST /actions/<name>`.
- The [shared contract](../shared/actions) defines inputs and replies. Both sides import it. It imports neither side.
- The [server](../server/src/actions/answer.ts) checks inputs and permissions, then runs a [registered handler](../server/app/setup.ts). The [database](../server/prisma/schema.prisma) keeps accounts, sessions and file records.

## Sign up on the test site

```mermaid
flowchart TD
    A["Enter phone number"] --> B["Get code from test inbox"]
    B --> C["Submit code"]
    C --> D["Create account and session"]
    D --> E["Finish onboarding"]
    E --> F["Open Home"]
```

The [account handler](../server/src/accounts/actions.ts) checks the code before creating the account. A wrong or expired code stops sign-up.

## Test services and files

```mermaid
flowchart TD
    S["Server"] -->|SMS code| T["Test inbox"]
    S -->|Request link| F["File store"]
    P["Phone"] -->|Signed link| F
    F -->|Save bytes| D["PostgreSQL"]
```

**Outside services** sit behind [server interfaces](../server/src/services/slots.ts). The test inbox stands in for SMS. Live texting and ID verification are still disconnected.

**Private files** take a separate path. The [server](../server/src/files/files.ts) authorizes access and issues short-lived links. The phone transfers bytes using those links. It follows them [only to our own server](../app/files/private-link.ts). The [test file store](../server/src/services/files/stand-in.ts) keeps bytes in PostgreSQL. A live store still needs connecting.

## Planned paid quest

```mermaid
flowchart TD
    A["Post a quest"] --> B["Worker finds it on the map"]
    B --> C["Worker applies"]
    C --> D["Poster books the worker"]
    D --> E["Worker does the work"]
    E --> F["Poster pays"]
    F --> G["Both rate each other"]
```

[Post and Map](../app/shell/shell.tsx) still show placeholders. The shared contracts describe these steps, but the server has no registered handlers for this flow yet. The [payment stand-in](../server/src/services/payments/stand-in.ts) moves no real money.
