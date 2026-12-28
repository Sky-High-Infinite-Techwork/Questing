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
- When one part owns a folder and another part owns a folder inside it, the part with the most exact path owns it, and the outer part leaves it alone. For example, A1 owns server/src/accounts/ but not server/src/accounts/id/ (A3), background/ (A6) or end-key/ (A7), and S5 owns server/deploy/ but not server/deploy/test/ (E12).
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
- Wave 1: shared-base, phone-build, accounts, posting, payments-services part A.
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

### shared-base

Branch: section/shared-base. Risky: yes (database, native). Blocked by: Foundation.

Finished result: every screen can show saved data with no signal, an action can wait on the phone and send once when the signal is back, and the run-through test runner exists.

Server parts in other sections do not wait for this section. A screen part that has not started waits for this section on main, because it needs E2, E3, E4 and E7.

- E2. Phone storage and session: the encrypted database, the secure token, the wipe on sign out, and the end keys of sessions still to end. Owns: app/store/.
- E3. Saved answers: save every read with its time, show saved first, show the age. Owns: app/data/.
- E4. Outbox: queued actions with request ids, order, retry, the "Waiting to send" states, and sending one action with a named token. Owns: app/outbox/.
- E5. Server: safe repeats by request id, and the app version check. A contract change. Owns: server/src/actions/repeat/, shared/app-version.ts, shared/actions/repeat.ts.
- E6. Files: the upload link on the server, the file store slot and its fake, upload from the outbox, and GPS stripped on the phone. The only owner of the file store's fake. Owns: server/src/files/, server/src/services/files/, server/app/files/, app/files/.
- E7. Shared screen parts and the UI rules file: button, field, sheet, skeleton, empty, error, offline line, toast. Owns: app/ui/.
- E8. Run-through tests, built first, because no section can merge into main before this run exists: the simulator builds for both phones, the seed world, the server journey runner, the phone journey runner on a simulated iPhone and Android with the server inside the same job, the version check, and a smoke journey that opens the app to its tabs. Each section adds its own journeys. Owns: tests/journeys/, .maestro/, .github/workflows/phone-journeys.yml.
- E9. Timed work on the server, and the one way to notify. Owns: server/src/jobs/, server/src/notify/, server/app/jobs/run/.
- E10. Location: permission, one reading when asked, and the on-site distance. Owns: app/location/, shared/distance.ts.
- E11. Feature flags from the server, saved on the phone. Owns: server/src/flags/, app/flags/, shared/flags/, shared/actions/flags.ts.

### phone-build

Branch: section/phone-build. Risky: yes (workflows, native). Blocked by: Foundation. No other section waits for this one. Only Skyy's hand test on a real phone does.

Finished result: the app installs on a real iPhone and a real Android phone, and talks to a test site that uses the fake services.

- E1. Phone build for real phones: app ids and config, a signed build for Android and for iPhone, the commit id inside every build, the install link and TestFlight, and the update channel. The Android build needs nothing from Skyy. Only the signed iPhone build and TestFlight wait for Skyy's Apple developer account; the rest of E1 does not wait for it. Owns: app/app.config.ts, app/assets/, app/build-info/, app/fingerprint.config.js, tests/phone-build/, .maestro/phone-build/, .github/workflows/phone-build.yml.
- E12. Test site: main deploys the server with the fake services, and shows its commit id. Waits for Skyy's hosting accounts. Owns: server/deploy/test/, server/app/test-inbox/, server/app/robots.ts, server/instrumentation.ts, tests/journeys/test-site/.

### accounts

Branch: section/accounts. Risky: yes (login, database). Blocked by: Foundation.

Finished result: a new adult can sign up, log in, verify ID, and land on Home.

- A1. Server: sign up and log in with a phone code. Owns: server/src/accounts/.
- A2. Screens: welcome, name and number, code, where you live, not there yet. Owns: app/screens/accounts/signup/.
- A3. ID check through the provider. Owns: app/screens/accounts/id/, server/src/accounts/id/.
- A4. Onboarding: what brings you here, emergency contact, promise, permissions. Owns: app/screens/accounts/onboarding/.
- A5. Home screen: greeting, next step, current job, regular card, Find work, Post a quest. Built with empty places that posting, map-and-search, live-work and regulars fill. Owns: app/screens/home/.
- A6. Background check: disclosure, consent, paying the provider cost, status and badge. Hidden behind a flag. Blocked by: payments-services part A. Owns: app/screens/accounts/background/, server/src/accounts/background/.
- A7. Sign out by an end key that can only end its own session. A contract change. Owns: server/src/accounts/end-key/.
- A8. Move the built sign-up, onboarding and Home screens onto the shared screen parts, saved answers and offline states. Blocked by: shared-base, and A2, A4, A5, A10 and A12 merged into the section branch. From then on A8 alone owns those files, and A2, A4 and A5 no longer change them. Owns: the screen files of A2, A4 and A5.
- A9. Join sign-up, onboarding and Home to the server and the secure store: which screen opens, keeping the sign-in, the server address, and the native packages for the secure store, location and notifications. Owns: app/App.tsx, app/session/, app/permissions/, and its own lines in app/shell/, app/app.config.ts and app/package.json.
- A10. Use the shared list of the kinds of work: onboarding shows it, and the server refuses a kind that is not on it. Blocked by: the shared list of the kinds of work on main and brought into the section branch. Owns: only the kinds-of-work lines in app/screens/accounts/onboarding/work-step.tsx (A4) and in server/src/accounts/onboarding.ts (A1), after A1 and A4 are merged into the section branch and before A8 takes over the screen.
- A11. Apply the signed-off sign-up changes (S1 and S2), including the distance picker and the next step on Home. Blocked by: the distance contract change for the picker. Owns: only the sign-up changes to the A2, A4 and A5 screens and A9's session and shell files, plus app/ui/distance.tsx and app/ui/arrive.tsx. A11 follows A9 and hands the screens back before A10, A12 and A8.
- A12. Pick an emergency contact from the phone or type one in. The native package goes in its own PR. Owns: only the picker changes in app/screens/accounts/onboarding/contact-step.tsx and its test, and its own lines in app/package.json, app/app.config.ts and package-lock.json. A12 follows A11 and finishes before A8 takes over the screen.
- A13. Keep small text readable as the sun or moon passes behind it, show the moon's craters and test that the sky follows the clock in both themes. Owns: app/look/scenery.tsx, app/look/sky-screen.tsx, app/look/sky-text.tsx, and the words over the sky in Home and Welcome. This work is already in the section branch, before A8 takes over the screens.

### posting

Branch: section/posting. Risky: yes (database). Blocked by: Foundation. Screens may use a fake signed-in user.

Finished result: a poster can post a paid job or a help request and see it on Quests.

- P1. Server: post, edit and add extra work. Owns: server/src/posting/.
- P2. Screens: post a quest in three steps. Owns: app/screens/posting/form/.
- P3. Posted quest screen and the Quests tab, built with empty places that hiring and map-and-search fill. Owns: app/screens/posting/posted/, app/screens/quests/.
- P4. Choices on a post: proof asked, materials, tools, don't showcase. Owns: app/screens/posting/options/.
- P5. Quest details screen, built with empty places for other sections' buttons. Owns: app/screens/quest/.
- P6. Your post: edit it before a hire, and add extra work after one. Blocked by: shared-base, the posting contract change, and P2. Owns: app/screens/posting/manage/.
- P7. Your posts on Home, joined to real accounts. Blocked by: accounts, shared-base, and P3. Owns: app/screens/posting/home/, and one line in Home's list.
- P8. Tell people about an edit or extra work. Blocked by: P1, and E9 on main. Owns: only the notification lines in server/src/posting/edit.ts and server/src/posting/extra-work.ts, after P1.

### payments-services part A

Branch: section/payments-a. Risky: yes (payments). Blocked by: Foundation. Moved early because accounts and hiring need it.

Finished result: the app can ask for a card hold, send a login code, send an email and read the weather, through the fake services.

- S1. Payments service: hold, capture, release, payout, as one interface. Owns: server/src/services/payments/.
- S2. Texts service: send a login code, as one interface. Owns: server/src/services/sms/.
- S6. Email and weather services, each as one interface with a fake. Owns: server/src/services/email/, server/src/services/weather/.

## Wave 2

### map-and-search

Branch: section/map-and-search. Risky: no. Blocked by: posting.

Finished result: a worker can find open quests on the map, in the list, and by search.

- M0. Map tiles: build the area file, host it, and the map style for each theme. Owns: server/maps/.
- M1. Server: search and map query. Owns: server/src/search/.
- M2. Map view. Owns: app/screens/map/map/.
- M3. List view and search. Owns: app/screens/map/list/.

### hiring

Branch: section/hiring. Risky: yes (payments, database). Blocked by: posting, accounts, payments-services part A.

Finished result: a worker can apply or claim. A poster can pick, counter, or hire.

- H1. Server: apply, offer to help, decline. Owns: server/src/hiring/offers/.
- H2. Server: counter-offer, accept, hire, with the card hold at hire. Owns: server/src/hiring/hire/.
- H3. Server: on my way, first-come claim inside the poster's range, and release, which opens the quest again and releases the hold. Owns: server/src/hiring/claims/.
- H4. Screens: offers, counter-offer sheet, quest details actions. Owns: app/screens/hiring/.

### chat-and-notifications

Branch: section/chat-and-notifications. Risky: no. Blocked by: hiring, accounts. It starts after hiring is on main, later than the rest of its wave.

Finished result: each quest has its own chat. Alerts open the right quest.

- C1. Server: chat messages and the keep rules. Owns: server/src/chat/.
- C2. Screens: quest chats and quest chat. Owns: app/screens/chat/.
- C3. Notifications and push, with the notifications sheet. Owns: server/src/notifications/, app/screens/notifications/.

### settings-help

Branch: section/settings-help. Risky: yes (database, on delete). Blocked by: accounts.

Finished result: a person can change theme, service area, help, sign out, or delete the account.

- T1. Settings, appearance and help screens. Owns: app/screens/settings/.
- T2. Sign out, download my data, and delete account, with the keep rules. Owns: server/src/settings/, app/screens/settings/delete/.

### safety-sos

Branch: section/safety-sos. Risky: no. Blocked by: accounts.

Finished result: a person can open Safety, use the silent panic button, the workplace-accident button, or trip share.

- Y1. Server: safety alerts, emergency contact, stop sharing, and reading the state rules. Owns: server/src/safety/.
- Y2. Safety and SOS screen. Owns: app/screens/safety/.

## Wave 3

### live-work

Branch: section/live-work. Risky: yes (database). Blocked by: hiring, shared-base. L2 and L3 need the file store from E6, so no part here is ready on hiring alone.

Finished result: a hired worker can send an ETA, clock in, add proof, and mark done.

- L1. Server: ETA, clock in, pause, resume, end shift. Owns: server/src/live/shifts/.
- L2. Server: proof and materials, with photo storage. Owns: server/src/live/proof/.
- L3. Server: mark done, ask for a fix, send a fix photo, refuse a fix. Owns: server/src/live/done/.
- L4. Live quest screen and its sheets. Owns: app/screens/live/.
- L5. Cancel, with the free-cancel window. Owns: server/src/live/cancel/.

### profile-and-portfolio

Branch: section/profile-and-portfolio. Risky: no. Blocked by: accounts. The score shows "New" until ratings land.

Finished result: a profile shows the public score, the job types graph, and proven work.

- R1. Profile screens, yours and someone else's, built with empty places that regulars, confirm-pay-rate and safety-sos fill. Owns: app/screens/profile/.
- R2. Public score and job types graph. Owns: server/src/profile/score/, app/screens/profile/graph/.
- R3. Proven work, portfolio and export. Owns: server/src/profile/portfolio/.

### offline-maps

Branch: section/offline-maps. Risky: no. Blocked by: map-and-search.

Finished result: a downloaded area still shows roads and saved jobs with no signal.

- O1. Download this area and the offline maps list. Starts with a trial on both simulated phones: download, cut the network, pan and zoom, and interrupt a replacement download. It does not wait for phone-build. Owns: app/screens/offline/.
- O2. Offline job refresh, with the age number on stale jobs. Owns: app/offline/.

## Wave 4

### confirm-pay-rate

Branch: section/confirm-pay-rate. Risky: yes (payments). Blocked by: live-work, payments-services part A.

Finished result: the poster can confirm, pay, tip, and rate. The worker can rate.

- K1. Server: confirm and pay, capturing the hold, with re-authorize, and set up payouts. Owns: server/src/pay/confirm/, server/src/pay/payouts/.
- K2. Server: tip and two-way rating. Owns: server/src/pay/tip/, server/src/pay/rating/.
- K3. Screens: review the work, pay and rate, job complete, payouts, paying for quests, and receipt. Owns: app/screens/pay/.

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
