# Parts

The list of Questing Phase 1 sections and parts, and the order they can be built in.

Status: draft, first pass. Skyy reviews it before GO. No build issues are opened until Skyy says GO.

The orchestrator keeps this file and the "blocked by" links on the issues correct. See [the orchestrator skill](.agents/skills/orchestrator/SKILL.md). How parts are claimed, built and merged is in [START-HERE.md](START-HERE.md).

Plans and decisions live in the private repo SkyyPlayz/Questing-Ops: 06-plans/build-order.md, 04-backend/data.md and 05-contract/actions.md. This file only names parts. It does not copy private details.

## How to read this file

- A section is one whole app section, like posting or live work. One section is one issue and one branch, section/<short-name>.
- A part is one piece of a section. Each part is a sub-issue of its section issue. A part is what one seat claims.
- "Blocked by" lists what must be merged into main before the part is ready.
- A part is ready as soon as every blocker is merged into main. There is no limit on how many parts are ready.
- Each part owns its own files, so parallel sessions do not edit the same files.
- Section 0, Foundation, merges first and alone. Nothing else starts before it is on main.
- Risky: yes means the part touches login, payments, the database or workflows.
- The parts inside each section are a draft. The builder may change them when writing the detailed plan, as long as the files each part owns stay separate.
- File paths are planned. No app code exists yet. The real layout is set by Foundation.

## Planned file layout (draft)

- app/ holds the Expo phone app. app/screens/<section>/ holds each section's screens.
- server/ holds the Next.js server. server/src/<section>/ holds each section's server code.
- server/prisma/schema.prisma is the database schema.
- shared/ holds types and action contracts used by both the app and the server.
- tests/ holds shared test helpers and seed data.

## Waves

Parts in the same wave can run at the same time, once their blockers are on main.

- Wave 0: Section 0 Foundation. Alone.
- Wave 1: accounts, posting, payments-services part A.
- Wave 2: map-and-search, hiring, chat-and-notifications, settings-help, safety-sos.
- Wave 3: live-work, profile-and-portfolio, offline-maps.
- Wave 4: confirm-pay-rate, disputes-and-admin.
- Wave 5: regulars-and-favorites.
- Wave 6: payments-services part B.

## Section 0: Foundation

Branch: section/foundation. Risky: yes (database). Blocked by: nothing. Merges first and alone.

- F1. Repo setup. Owns: root config files, app/ and server/ base projects, lint and typecheck config.
- F2. Database schema from the stored data plan. Owns: server/prisma/.
- F3. Shared types and action contracts. Owns: shared/.
- F4. App shell: the tabs Home, Map, Quests and Profile, navigation, theme tokens. Owns: app/shell/, app/theme/.
- F5. Test setup: seed data, test helpers, and fake outside services (payments, texts, push, ID check) behind the switch slots. Owns: tests/, server/src/services/.
- F6. Feature flags helper, so unfinished work can merge hidden. Owns: shared/flags/.
- F7. Phase 1 look: seasonal background, time of day, weather, sun and moon path, and the slim top bar. Start simple. Owns: app/look/.

## Wave 1

### accounts

Branch: section/accounts. Risky: yes (login, database). Blocked by: Foundation.

Finished result: a new adult can sign up, log in, verify ID, and land on Home.

- A1. Server: sign up and log in with a phone code. Owns: server/src/accounts/.
- A2. Screens: welcome, name and number, code, where you live, not there yet. Owns: app/screens/accounts/signup/.
- A3. ID check through the provider. Owns: app/screens/accounts/id/, server/src/accounts/id/.
- A4. Onboarding: what brings you here, emergency contact, promise, permissions. Owns: app/screens/accounts/onboarding/.
- A5. Home screen: greeting, next step, current job, regular card, Find work, Post a quest. Owns: app/screens/home/.

### posting

Branch: section/posting. Risky: yes (database). Blocked by: Foundation. Screens may use a fake signed-in user.

Finished result: a poster can post a paid job or a help request and see it on Quests.

- P1. Server: post, edit and add extra work. Owns: server/src/posting/.
- P2. Screens: post a quest in three steps. Owns: app/screens/posting/form/.
- P3. Posted quest screen and the Quests list entry. Owns: app/screens/posting/posted/, app/screens/quests/.
- P4. Choices on a post: proof asked, materials, tools, don't showcase. Owns: app/screens/posting/options/.

### payments-services part A

Branch: section/payments-a. Risky: yes (payments). Blocked by: Foundation. Moved early because accounts and hiring need it.

Finished result: the app can ask for a card hold and send a login code, through the fake services.

- S1. Payments service: hold, capture, release, payout, as one interface. Owns: server/src/services/payments/.
- S2. Texts service: send a login code, as one interface. Owns: server/src/services/sms/.

## Wave 2

### map-and-search

Branch: section/map-and-search. Risky: no. Blocked by: posting.

Finished result: a worker can find open quests on the map, in the list, and by search.

- M1. Server: search and map query. Owns: server/src/search/.
- M2. Map view. Owns: app/screens/map/map/.
- M3. List view and search. Owns: app/screens/map/list/.

### hiring

Branch: section/hiring. Risky: yes (payments, database). Blocked by: posting, accounts, payments-services part A.

Finished result: a worker can apply or claim. A poster can pick, counter, or hire.

- H1. Server: apply, offer to help, decline. Owns: server/src/hiring/offers/.
- H2. Server: counter-offer, accept, hire, with the card hold at hire. Owns: server/src/hiring/hire/.
- H3. Server: on my way and first-come claim inside the poster's range. Owns: server/src/hiring/claims/.
- H4. Screens: offers, counter-offer sheet, quest details actions. Owns: app/screens/hiring/.

### chat-and-notifications

Branch: section/chat-and-notifications. Risky: no. Blocked by: hiring, accounts.

Finished result: each quest has its own chat. Alerts open the right quest.

- C1. Server: chat messages and the keep rules. Owns: server/src/chat/.
- C2. Screens: quest chats and quest chat. Owns: app/screens/chat/.
- C3. Notifications and push, with the notifications sheet. Owns: server/src/notifications/, app/screens/notifications/.

### settings-help

Branch: section/settings-help. Risky: yes (database, on delete). Blocked by: accounts.

Finished result: a person can change theme, service area, help, sign out, or delete the account.

- T1. Settings, appearance and help screens. Owns: app/screens/settings/.
- T2. Sign out and delete account, with the keep rules. Owns: server/src/settings/, app/screens/settings/delete/.

### safety-sos

Branch: section/safety-sos. Risky: no. Blocked by: accounts.

Finished result: a person can open Safety, use the silent panic button, the workplace-accident button, or trip share.

- Y1. Server: safety alerts and emergency contact. Owns: server/src/safety/.
- Y2. Safety and SOS screen. Owns: app/screens/safety/.

## Wave 3

### live-work

Branch: section/live-work. Risky: yes (database). Blocked by: hiring.

Finished result: a hired worker can send an ETA, clock in, add proof, and mark done.

- L1. Server: ETA, clock in, pause, resume, end shift. Owns: server/src/live/shifts/.
- L2. Server: proof and materials, with photo storage. Owns: server/src/live/proof/.
- L3. Server: mark done, ask for a fix, send a fix photo, refuse a fix. Owns: server/src/live/done/.
- L4. Live quest screen and its sheets. Owns: app/screens/live/.
- L5. Cancel, with the free-cancel window. Owns: server/src/live/cancel/.

### profile-and-portfolio

Branch: section/profile-and-portfolio. Risky: no. Blocked by: accounts. The score shows "New" until ratings land.

Finished result: a profile shows the public score, the job types graph, and proven work.

- R1. Profile screens, yours and someone else's. Owns: app/screens/profile/.
- R2. Public score and job types graph. Owns: server/src/profile/score/, app/screens/profile/graph/.
- R3. Proven work, portfolio and export. Owns: server/src/profile/portfolio/.

### offline-maps

Branch: section/offline-maps. Risky: no. Blocked by: map-and-search.

Finished result: a downloaded area still shows roads and saved jobs with no signal.

- O1. Download this area and the offline maps list. Owns: app/screens/offline/.
- O2. Offline job refresh, with the age number on stale jobs. Owns: app/offline/.

## Wave 4

### confirm-pay-rate

Branch: section/confirm-pay-rate. Risky: yes (payments). Blocked by: live-work, payments-services part A.

Finished result: the poster can confirm, pay, tip, and rate. The worker can rate.

- K1. Server: confirm and pay, capturing the hold, with re-authorize. Owns: server/src/pay/confirm/.
- K2. Server: tip and two-way rating. Owns: server/src/pay/tip/, server/src/pay/rating/.
- K3. Screens: review the work, pay and rate, job complete, payouts. Owns: app/screens/pay/.

### disputes-and-admin

Branch: section/disputes-and-admin. Risky: yes (payments, database). Blocked by: live-work, chat-and-notifications.

Finished result: a refused fix or a report can open a dispute. An admin decides within 3 days.

- D1. Server: report, dispute, evidence, appeal. Owns: server/src/disputes/.
- D2. Server: admin decide, ask for evidence, strikes. Owns: server/src/admin/.
- D3. Screens: report, dispute, appeal. Owns: app/screens/disputes/.
- D4. Screens: admin cases and admin case. Owns: app/screens/admin/.

## Wave 5

### regulars-and-favorites

Branch: section/regulars-and-favorites. Risky: no. Blocked by: hiring, confirm-pay-rate, profile-and-portfolio.

Finished result: a poster can hire again, make a regular, and keep favorites.

- G1. Hire again and favorites. Owns: server/src/regulars/favorites/, app/screens/profile/favorites/.
- G2. Regulars, repeating jobs, I'm in or Pass, block a date. Owns: server/src/regulars/regulars/, app/screens/regulars/.

## Wave 6

### payments-services part B

Branch: section/payments-b. Risky: yes (payments). Blocked by: confirm-pay-rate, disputes-and-admin, accounts.

Finished result: paid jobs hold, capture, and pay out through the real payment provider. Texts send a real login code.

- S3. Real payment provider behind the payments interface, including instant payouts. Owns: server/src/services/payments/live/.
- S4. Real texts, email, push and storage behind their interfaces. Owns: server/src/services/live/.
- S5. Hosting setup notes and deploy checks. Owns: server/deploy/.
