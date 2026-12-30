# Parts

The list of Questing Phase 1 sections and parts, and the order they can be built in.

Status: approved. Skyy approved it with the GO on Dec 25, 2026, and the build issues are open.

The orchestrator keeps this file and the "blocked by" links on the issues correct. See [the orchestrator skill](.agents/skills/orchestrator/SKILL.md). How parts are claimed, built and merged is in [START-HERE.md](START-HERE.md).

Plans and decisions live in the private repo SkyyPlayz/Questing-Ops: 06-plans/build-order.md, 04-backend/data.md and 05-contract/actions.md. This file only names parts. It does not copy private details.

## How to read this file

- A section is one whole app section, like posting or live work. One section is one issue and one branch, section/<short-name>.
- A part is one piece of a section. Each part is a sub-issue of its section issue. A part is what one seat claims.
- "Blocked by" lists what must be merged into main before the part is ready.
- A part is ready as soon as every blocker is merged into main. There is no limit on how many parts are ready.
- Each part owns its own files, so parallel sessions do not edit the same files.
- When one part owns a folder and another part owns a folder inside it, the part with the most exact path owns it, and the outer part leaves it alone. For example, A1 owns server/src/accounts/ but not server/src/accounts/id/ (A3), background/ (A6) or end-key/ (A7), and S5 owns server/deploy/ but not server/deploy/test/ (E12) or server/deploy/demo/ (A20).
- Section 0, Foundation, merges first and alone. Nothing else starts before it is on main.
- Risky: yes means the part touches login, permissions, safety, payments, the database, the shared contract, workflows, the tools, or the rule and skill files.
- "Held: Dec 27 design fixes" means the part is not built until the hold at the top of the whole app plan is taken off. The plan was revised and passed its check on Dec 29, 2026, but the hold stays until Nix has checked two last fixes in the design. The list of what is held is there too. Some parts it names have no mark here, so check it before you mark any part ready or claim it.
- "Waiting for sign-off" means only the groundwork is built until the exact pages are signed off.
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
- Wave 1: shared-base, phone-build, accounts, posting, payments-services part A. D5 of disputes-and-admin starts early, in this wave.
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
- E13. Links that open the app, the page for a link that doesn't work, the page for when Questing is down, and planned work. The planned-work notice is kept somewhere other than our server. A shared link shows the town, never the address. Pages waiting for sign-off. Blocked by: shared-base on main. The real web address also waits for the test site. Owns: app/links/, app/screens/down/, server/app/q/.

### accounts

Branch: section/accounts. Risky: yes (login, database). Blocked by: Foundation.

Finished result: a new adult can sign up, log in, verify ID, and land on Home.

- A1. Server: sign up and log in with a phone code. Owns: server/src/accounts/.
- A2. Screens: welcome, name and number, code, where you live, not there yet. Owns: app/screens/accounts/signup/.
- A3. ID check through the provider. Owns: app/screens/accounts/id/, server/src/accounts/id/.
- A4. Onboarding: what brings you here, emergency contact, promise, permissions. Owns: app/screens/accounts/onboarding/.
- A5. Home screen: greeting, next step, current job, regular card, Find work, Post a quest. Built with empty places that posting, map-and-search, live-work, regulars and A17 (the red row when an account is paused or closed) fill. Owns: app/screens/home/.
- A6. Background check: disclosure, consent, paying the provider cost, a declined payment, status, "ready to read" before anything is decided, the yearly renewal, and badge. One check record from the first try to the last, never charged or started twice. Pays with the pretend service's one test card and leaves a named empty place for "Use a different card", which H6 fills. Hidden behind a flag, which stays off until H6 has connected that place, the disclosure words are signed off and the lawyer review is done. Held: Dec 27 design fixes. Blocked by: payments-services part A. Owns: app/screens/accounts/background/, server/src/accounts/background/.
- A7. Sign out by an end key that can only end its own session. A contract change. Owns: server/src/accounts/end-key/.
- A8. Move the built sign-up, onboarding and Home screens onto the shared screen parts, saved answers and offline states. Blocked by: shared-base, and A2, A4, A5, A10 and A12 merged into the section branch. From then on A8 alone owns those files, and A2, A4 and A5 no longer change them. The built Home does not have its empty places yet, so A8 adds them, with one for A17. Owns: the screen files of A2, A4 and A5.
- A9. Join sign-up, onboarding and Home to the server and the secure store: which screen opens, keeping the sign-in, the server address, and the native packages for the secure store, location and notifications. Owns: app/App.tsx, app/session/, app/permissions/, and its own lines in app/shell/, app/app.config.ts and app/package.json.
- A10. Use the shared list of the kinds of work: onboarding shows it, and the server refuses a kind that is not on it. Blocked by: the shared list of the kinds of work on main and brought into the section branch. Owns: only the kinds-of-work lines in app/screens/accounts/onboarding/work-step.tsx (A4) and in server/src/accounts/onboarding.ts (A1), after A1 and A4 are merged into the section branch and before A8 takes over the screen.
- A11. Apply the signed-off sign-up changes (S1 and S2), including the distance picker and the next step on Home. Blocked by: the distance contract change for the picker. Owns: only the sign-up changes to the A2, A4 and A5 screens and A9's session and shell files, plus app/ui/distance.tsx and app/ui/arrive.tsx. A11 follows A9 and hands the screens back before A10, A12 and A8.
- A12. Pick an emergency contact from the phone or type one in. The native package goes in its own PR. Owns: only the picker changes in app/screens/accounts/onboarding/contact-step.tsx and its test, and its own lines in app/package.json, app/app.config.ts and package-lock.json. A12 follows A11 and finishes before A8 takes over the screen.
- A13. Keep small text readable as the sun or moon passes behind it, show the moon's craters and test that the sky follows the clock in light and dark. Owns: app/look/scenery.tsx, app/look/sky-screen.tsx, app/look/sky-text.tsx, and the words over the sky in Home and Welcome. This work is already in the section branch, before A8 takes over the screens.
- A16. Server: change the phone number, add and confirm an email, and list and sign out phones. The screens are T1's. A contract and database change first. Needs its own security check. Blocked by: accounts on main, and payments-services part S6 for the email. Owns: server/src/accounts/contact/.
- A17. Account standing: paused or closed, the one server check that refuses posting, offering, claiming and hiring, the person's side, one appeal, the pages, the red row for Home and Profile, and the shared step at the first tap, which fills the place P2 leaves and which H4 opens. A contract and database change first. Needs its own security check. Pages waiting for sign-off. Blocked by: accounts and shared-base on main. Owns: server/src/accounts/standing/, app/screens/accounts/standing/.
- A18. Get back in without the old phone number. Needs its own security check. Held: Dec 27 design fixes. Blocked by: A3, A16. Owns: server/src/accounts/recovery/, app/screens/accounts/recovery/.
- A19 (#506). Join each person's saved things to the app: open the signed-in person's store, saved answers, outbox and files, and close them when the sign-in changes, so the next person on the same phone never sees or sends anything of the last one. Split out of A8. Quest details and the Quests tab need it before posting's run on the simulated phones. Needs its own security check. Held: Dec 27 design fixes, unless Skyy says yes to the question about it in Questing-Ops. Blocked by: shared-base on main, and main joined into the section branch. Does not wait for A8 or A12. Owns: app/session/joined/, and only its joining lines in app/App.tsx, app/session/sign-in.ts, app/session/use-sign-in.ts and app/shell/front-door.tsx (A9 hands these over), the stand-in screen in app/journey/journey-app.tsx, and its own journey in tests/journeys/accounts/ and .maestro/accounts/.
- A20 (#565). The store reviewer's sign-in and its sample jobs, apart from real people. Needed for the store release and nothing earlier. Its plan is in the accounts plan, under its own heading, with the order of its pull requests. The first is a trial on its own, and nothing else is built on it before it passes. A contract and database change comes second. Needs its own security check. Exact version waiting for sign-off. Held: Dec 27 design fixes. Blocked by: A19. Its page for admins also waits for D4, and it can finish only with the last section of the release. Owns: server/src/accounts/reviewer/, app/screens/accounts/reviewer/, server/deploy/demo/, server/app/reviewer/, server/app/c/, shared/actions/reviewer.ts, app/session/site.ts, and its own journeys in tests/journeys/accounts/ and .maestro/accounts/. Also only its own lines in server/app/setup.ts, server/app/jobs/run/route.ts, server/app/actions/[name]/route.ts, server/app/files/[key]/route.ts, server/instrumentation.ts, server/deploy/test/check-site.ts, server/src/services/sms/texts.ts, server/src/services/email/email.ts and the same line in each later service, server/src/accounts/actions.ts, app/App.tsx, app/app.config.ts, app/session/sign-in.ts, app/session/phone-store.ts, and the one place the app reads its location.

Inside A1's server/src/accounts/, A16, A17, A18 and A20 own only their own folders, and A20 its own line in actions.ts. They go in on a later trip of the section branch, after accounts is on main.

### posting

Branch: section/posting. Risky: yes (database). Blocked by: Foundation. Screens may use a fake signed-in user.

Finished result: a poster can post a paid job or a help request and see it on Quests.

- P1. Server: post, edit and add extra work. Owns: server/src/posting/.
- P2. Screens: post a quest in three steps. Leaves a named place at the first tap for A17's paused or closed step, tested with a pretend paused person. The ID step stays at the final Post button. Posting is not in a release until A17 fills that place. Also leaves one named empty place on the form, which P12 fills. Owns: app/screens/posting/form/.
- P3. Posted quest screen and the Quests tab, built with empty places that hiring and map-and-search fill. Owns: app/screens/posting/posted/, app/screens/quests/.
- P4. Choices on a post: proof asked, materials, tools, don't showcase. Owns: app/screens/posting/options/.
- P5. Quest details screen, built with empty places for other sections' buttons. Owns: app/screens/quest/.
- P6. Your post: edit it before a hire, and add extra work after one. Blocked by: shared-base, the posting contract change, and P2. Owns: app/screens/posting/manage/.
- P7. Your posts on Home, joined to real accounts. Blocked by: accounts, shared-base, and P3. Owns: app/screens/posting/home/, and one line in Home's list.
- P8. Tell people about an edit or extra work. Blocked by: P1, and E9 on main. Owns: only the notification lines in server/src/posting/edit.ts and server/src/posting/extra-work.ts, after P1.
- P9 (#476). Server follow-up from the updated posting plan. A small contract and database change first, merged on its own. Held: Dec 27 design fixes, unless Skyy says yes to the question about it in Questing-Ops. Not at the same time as P8, because both change edit.ts. Blocked by: P1, and main joined into the section (#472). Owns: checks.ts, edit.ts, extra-work.ts, visibility.ts, reads.ts and refusals.ts in server/src/posting/, after P1.
- P10 (#477). A post nobody was booked for ends by itself after 30 days, or once its job time has passed if that's later, and its poster can post it again. A contract and database change first, merged on its own. The section does not go to main without it. Held: Dec 27 design fixes. Blocked by: P3, P6 and P9. Owns: server/src/posting/end.ts, its own lines in server/src/posting/reads.ts and server/app/jobs/run/route.ts, and the ended card and page in P3's and P6's folders, after them.
- P11 (#478). Posting uses A17's account standing check. It goes in after the section is on main, and posting is not in a release until it is in. Blocked by: posting on main and A17 on main. Owns: one call in server/src/posting/post.ts, one rule in server/src/posting/visibility.ts, and its line in server/app/setup.ts.
- P12 (#563). Joins all of posting to D5's check: posting, editing and extra work. Also up to 3 photos on a post, the "Allow a hand-off" switch, and the business mark with its rule that on a paid business job where workers apply, they can always suggest a price. The server, and the rows in the empty place P2 leaves. Photos use D5's check, through its pretend version until D5 is in. The hand-off switch stays hidden until H7 is in. A business can post first come jobs too. Business help requests are built behind the flag business_help, off on the live site for now. A contract and database change first, merged on its own. The rest of posting does not wait for it. Held: Dec 27 design fixes. Blocked by: P1, P2, P9 and D5's first PR. Its screens also wait for P6 and D5's second PR. Owns: server/src/posting/extras/, app/screens/posting/extras/, and the lines in other parts' files that its plan lists.

### payments-services part A

Branch: section/payments-a. Risky: yes (payments). Blocked by: Foundation. Moved early because accounts and hiring need it.

Finished result: the app can ask for a card hold, send a login code, send an email and read the weather, through the fake services.

- S1. Payments service: hold, capture, release, payout, as one interface. Owns: server/src/services/payments/.
- S2. Texts service: send a login code, as one interface. Owns: server/src/services/sms/.
- S6. Email and weather services, each as one interface with a fake. Owns: server/src/services/email/, server/src/services/weather/.

## Wave 2

### map-and-search

Branch: section/map-and-search. Risky: no. Blocked by: posting, except M0 and M2's first two pull requests, which don't wait for it. Accounts A19 (#506) must be on main before the section goes to main. No release without M5 and M6, and the signed-off version of M6 (#577).

Finished result: a worker can find open quests on the map, in the list, and by search.

- M0. Map tiles: build the area file, host it, and the two map styles, light and dark. Its first pull request is risky (workflows) and goes straight into main. The rest go into the section branch and change no workflow. Blocked by: nothing. Owns: server/maps/, server/app/map/, .github/workflows/map-area.yml.
- M1. Server: search, map query and saved quests. Two contract changes first, each merged into main on its own: 1 for the search and map query, 2 for saved quests. M3, M5 and M2's later pull requests also wait for the first, and M4 for the second. Owns: server/src/search/.
- M2. Map view, its filters, and the top shared with the list. Its first two pull requests prove the map library on both simulated phones, and nothing else is built on it before both pass. The first waits only for the section branch, the second for M0's route and styles. Owns: app/screens/map/canvas/, app/screens/map/map/, and the files right in app/screens/map/.
- M3. List view and search. Blocked by: M2's third pull request, which makes the shared top. Owns: app/screens/map/list/.
- M4 (#574). Saved jobs: the bookmark on Quest details, the Saved page, and its row on Quests. Blocked by: M1's saved actions, and A19 to open in the real app. Owns: app/screens/map/saved/.
- M5 (#575). Jobs near you on Home. If A8 is late, it follows on a second trip of the section branch. Blocked by: A8 and A19. Owns: app/screens/map/near/.
- M6 (#576). Put a job's pin on the map, in the place sheet of posting's form. Exact version waiting for sign-off. Blocked by: M2's first two pull requests, and P2. Owns: app/screens/map/pin/.

### hiring

Branch: section/hiring. Risky: yes (payments, database). Blocked by: posting, accounts (with A17 before H2, H3 and H4), payments-services part A.

Finished result: a worker can apply or claim. A poster can pick, counter, or hire.

- H1. Server: apply, offer to help, decline. What people write goes through D5's check. Also the refusal of a paid job to a worker who hasn't started payout setup, with one server check that every section uses, and the account-lock step that hire, claim, I'm in and Delete account all run inside. A contract change first. Owns: server/src/hiring/offers/.
- H2. Server: counter-offer, accept, hire, with the card hold at hire. What people write goes through D5's check. When there is no card or it is declined, the hire is kept and the person tries again. Uses H1's payout check and account-lock step. Blocked by: H1, H5 and A17. Owns: server/src/hiring/hire/.
- H3. Server: on my way, first-come claim inside the poster's range, and release, which opens the quest again and releases the hold. Also the way back after the card fails on a first-come claim: nobody is started, the quest goes private, and a good hold on the fixed card opens it again with nobody on it. Never two live holds for one quest. Uses H1's payout check and account-lock step. Blocked by: H1, H5 and A17. Owns: server/src/hiring/claims/.
- H4. Screens: offers, counter-offer sheet, quest details actions. Also the hired person's card on the poster's page (P6), with the time of the last update, and the worker's screen when the card fails on a first-come claim. A17's paused or closed step opens at the first tap. Leaves a named empty place for the step that turns on paid jobs, which K3 fills. Blocked by: A17. Owns: app/screens/hiring/.
- H5. Server: saved cards (list, add, remove, choose the main one), and moving a booked quest to another card, with the new hold placed before the old one ends. Built against the pretend service. Questing never stores the card number. A contract and database change first, merged before H2 and H3. Held: Dec 27 design fixes. Blocked by: payments-services part A and accounts on main. Owns: server/src/pay/cards/.
- H6. Card pages, no card or a declined card when hiring, the poster's fix after a failed first-come claim, and A6's "Use a different card". Pages waiting for sign-off. Held: Dec 27 design fixes. Blocked by: H5, H2, H3, and shared-base on main. Owns: app/screens/pay/cards/. K3 owns the rest of app/screens/pay/.
- H7 (#566). Hand a booked job to someone else before the work starts, server and screens: link, accept, confirm, approve, decline and cancel. The last part of hiring, which can go into main without it, with "Hand off" hidden behind its flag. It stays off in a release until D2 is on main. One visit of a regular job can't be handed off for now, and the server refuses it. A contract and database change first, merged on its own. Needs its own security check. Pages waiting for sign-off. Held: Dec 27 design fixes. Blocked by: H2, H4, A17, P12 and E13. Owns: server/src/hiring/hand-off/, app/screens/hiring/hand-off/, and the lines in other parts' files that its plan lists. Its lines in app/outbox/ go in after D5's second PR. H4 owns the rest of app/screens/hiring/.

### chat-and-notifications

Branch: section/chat-and-notifications. Risky: no. Blocked by: hiring, accounts. It starts after hiring is on main, later than the rest of its wave.

Finished result: each quest has its own chat. Alerts open the right quest.

- C1. Server: chat messages and the keep rules. Messages and photos use D5's check, through its pretend version until D5 is in. Chat is not in a release without the real one. Owns: server/src/chat/.
- C2. Screens: quest chats and quest chat. Shows what D5's check says about a message or photo, through its pretend version until D5 is in. Chat is not in a release without the real one. Owns: app/screens/chat/.
- C3. Notifications and push, with the notifications sheet. Owns: server/src/notifications/, app/screens/notifications/.

### settings-help

Branch: section/settings-help. Risky: yes (database, on delete). Blocked by: accounts (with A16), payments-services part A (S6, for the email). T2's delete also waits for hiring on main.

Finished result: a person can pick light or dark, change service area, help, sign out, or delete the account.

- T1. Settings, appearance and help screens. Also the pages for email, phone number, signed-in phones, permissions, quiet hours, community guidelines, about and licenses, the Terms and Privacy pages, and the sign-out sheet. Also the row for the yes to D5's check. New pages waiting for sign-off. Owns: app/screens/settings/.
- T2. Sign out, download my data, and delete account, with the keep rules. Profile changes and added tools go through D5's check. Also quiet hours on the server, one server list of booked work, and the steps before a delete, which is refused while work is booked. The copy goes only to the email confirmed through A16, or the person chooses no copy. The delete also waits for section hiring on main, for H1's account-lock step. The rest doesn't. Owns: server/src/settings/, app/screens/settings/delete/.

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
- L2. Server: proof and materials, with photo storage. Their words and photos use D5's check, through its pretend version until D5 is in. They are not in a release without the real one. Owns: server/src/live/proof/.
- L3. Server: mark done, ask for a fix, send a fix photo, refuse a fix. Its words and photos use D5's check, and mark done is never held up by it, except to wait for proof and materials sent before it. A fix request and a refused fix are always accepted, and follow D1's rule for what the other side sees. Owns: server/src/live/done/.
- L4. Live quest screen and its sheets, and the worker's last steps up to "sent". K3 owns them from "confirmed". Owns: app/screens/live/.
- L5. Cancel, with the free-cancel window. Owns: server/src/live/cancel/.

### profile-and-portfolio

Branch: section/profile-and-portfolio. Risky: yes (database, for R4). Blocked by: accounts. R4 also waits for shared-base. The score shows "New" until ratings land.

Finished result: a profile shows the public score, the job types graph, and proven work.

- R1. Profile screens, yours and someone else's, built with empty places that regulars, confirm-pay-rate, safety-sos, accounts (A17's paused or closed row) and disputes-and-admin (Report on a photo) fill. Owns: app/screens/profile/.
- R2. Public score and job types graph. Owns: server/src/profile/score/, app/screens/profile/graph/.
- R3. Proven work, portfolio and export. Owns: server/src/profile/portfolio/.
- R4. Profile photo, server and sheet: take, choose, use and remove, with initials when there is none. The photo uses D5's check, through its pretend version until D5 is in. A contract and database change first. Risky: yes (database). Pages waiting for sign-off. Blocked by: accounts and shared-base on main. Owns: server/src/profile/photo/, app/screens/profile/photo/. R1 owns the rest of app/screens/profile/.

### offline-maps

Branch: section/offline-maps. Risky: no. Blocked by: map-and-search.

Finished result: a downloaded area still shows roads and saved jobs with no signal.

- O1. Download this area and the offline maps list. Starts with a trial on both simulated phones: download, cut the network, pan and zoom, and interrupt a replacement download. It does not wait for phone-build. Owns: app/screens/offline/.
- O2. Offline job refresh, with the age number on stale jobs. Owns: app/offline/.

## Wave 4

### confirm-pay-rate

Branch: section/confirm-pay-rate. Risky: yes (payments). Blocked by: live-work, payments-services part A.

Finished result: the poster can confirm, pay, tip, and rate. The worker can rate.

- K1. Server: confirm and pay, capturing the hold, with re-authorize, and set up payouts. Also the payout account's states, the payout's own state kept apart from the payment's, the month's and the year's totals for the earnings summary, and the 3-day auto-confirm. Owns: server/src/pay/confirm/, server/src/pay/payouts/.
- K2. Server: tip and two-way rating. A worker rates the poster of a help quest on four lines, without "Pays promptly", and the score is the average of those four. Every other rating keeps five. No written words come with a rating. A contract change first. Owns: server/src/pay/tip/, server/src/pay/rating/.
- K3. Screens: review the work, pay and rate, job complete, payouts, paying for quests, and receipt. Also the step that turns on paid jobs, put into the place H4 leaves, every payout account state, the earnings summary, both people's screens for the 3-day auto-confirm, the four-line rating for a help quest, and the worker's side from "confirmed". Pages waiting for sign-off. Owns: app/screens/pay/, except H6's app/screens/pay/cards/.

### disputes-and-admin

Branch: section/disputes-and-admin. Risky: yes (payments, database). Blocked by: live-work, chat-and-notifications, accounts (A17). D5 does not wait for these.

Finished result: a refused fix or a report can open a dispute. An admin decides within 3 days.

- D1. Server: report, dispute, evidence, appeal. These are always accepted. After that, D5's check reads only a report that opens a dispute, evidence and appeals, and nothing goes to the outside service without the person's yes. A report that opens no dispute is read only by admins and never goes to the check, even with a yes. The server decides what the other side may see, by the table in D5's plan: some items stay hidden until they choose to look, and what the plan keeps for admins is never sent to them. Also sends the proof for a chargeback. Owns: server/src/disputes/.
- D2. Server: admin decide, ask for evidence, strikes. Also pausing and closing an account with a reason, and deciding its one appeal, by a different admin. Also takes the case H7 opens when the first worker's work arrives after a hand-off was approved. Owns: server/src/admin/.
- D3. Screens: report, dispute, appeal. Shows only what D1's server allows this person to see. Evidence that was flagged, or not checked yet, is hidden behind a warning they can open. What is kept for admins shows only that an admin has it. Owns: app/screens/disputes/.
- D4. Screens: admin cases and admin case, with D5's list of things to look at, which a release with posting needs. Also pausing and closing an account, reading the person's side, and deciding the appeal. Leaves a named empty place in the admin view, which A20 fills. Owns: app/screens/admin/.
- D5 (#564). Server: the one check on words and photos before anyone else sees them, with its reasons, and a pretend version for the parts that call it. Posts, edits, extra work, applications, chat, photos and other written notes that other people will see go through it. What only admins read does not, and its plan lists what else is left out. Each part that calls it says so on its own line. Its small plan is merged. Starts early, in four PRs that each go straight to main with the full review: first the contract and database change with the pretend version, then the outbox change, which is app only, then the rest of the check, then the real service. The second and third wait only for the first. The fourth waits for the third and a key. Servers that call it join after the first, and their screens after the second. Posting, chat and photos are not in a release without all four, and without accounts #348, which asks people for their yes to the check and shows a refused name at sign-up. Held: Dec 27 design fixes. Blocked by: shared-base on main. Owns: server/src/content-check/, server/src/services/moderation/, the photo setting in server/src/files/files.ts, its own lines in server/app/setup.ts, server/src/accounts/actions.ts, app/outbox/ and app/store/tables.ts, one line where the open rules are listed, and its lines in the other shared and server files that its plan names.

## Wave 5

### regulars-and-favorites

Branch: section/regulars-and-favorites. Risky: no. Blocked by: hiring, confirm-pay-rate, profile-and-portfolio. G2 also waits for settings-help.

Finished result: a poster can hire again, make a regular, and keep favorites.

- G1. Hire again and favorites. What people write goes through D5's check. Owns: server/src/regulars/favorites/, app/screens/profile/favorites/.
- G2. Regulars, repeating jobs, I'm in or Pass, block a date. A Pass or a blocked date is saved at once, and only its note waits for D5's check. Adds accepted visits to T2's booked-work list. Blocked by: settings-help on main, for that list. Owns: server/src/regulars/regulars/, app/screens/regulars/.

## Wave 6

### payments-services part B

Branch: section/payments-b. Risky: yes (payments). Blocked by: confirm-pay-rate, disputes-and-admin, accounts.

Finished result: paid jobs hold, capture, and pay out through the real payment provider. Texts send a real login code.

- S3. Real payment provider behind the payments interface, including instant payouts. Owns: server/src/services/payments/live/.
- S4. Real texts, email, push and storage behind their interfaces. Owns: server/src/services/live/.
- S5. Hosting setup notes and deploy checks. Also the workflow that publishes the map file or goes back to the last one, after a reviewed change to PRE-BUILD.md section 15. Owns: server/deploy/, and that publishing workflow.
