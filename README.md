[Questing — Sky High Infinite Techwork](https://shitechworks.com/questing/)

See the Questing page and try the preview.

Follow a request from the phone to the server in the [architecture map](docs/architecture.md).

Contributors and bots: read [START-HERE.md](START-HERE.md).

To report a security problem, see [SECURITY.md](SECURITY.md).

## Run the code

Use Node 22.18 or later in the 22.x line, 24.3 or later in the 24.x line, or 26 and above. The tests run TypeScript directly. React Native and Prisma also limit which Node versions work.

1. `npm ci` installs everything for the app and the server.
2. `npm run app` starts the phone app (Expo).
3. `npm run server` starts the server (Next.js).

Before you push:

- `npm run lint` checks formatting, code rules, folder boundaries and unused code.
- `npm run typecheck` checks types in the app and the server.
- `npm run build` bundles the phone app and builds the server.
- `npm run format` fixes formatting.

Stay on ESLint 9 for now. Expo's lint rules crash on ESLint 10.

### Junction files

Every section shares these files, so only Foundation or a separate small PR changes them. See [PRE-BUILD.md](PRE-BUILD.md), section 9.

- `package.json`, `app/package.json`, `server/package.json` and `package-lock.json`
- `app/app.config.ts`, `app/index.ts` and `app/App.tsx`
- `server/next.config.ts` and `server/app/layout.tsx`
- `tsconfig.base.json`, `eslint.config.mjs`, `.dependency-cruiser.cjs` and the Prettier files
