# Our space

A small, mobile-friendly floor-plan editor hosted on GitHub Pages.

- Drag, rotate, rename, duplicate and remove movable furniture.
- Dining tables and six chairs remain one movable group.
- Calibrate a tape measure using a known real length before measuring in metres or adding dimensioned furniture.
- Add named furniture with width and depth, including beds, sofas, wardrobes and grouped dining sets.
- Undo and redo changes. Edits save locally, encrypted, on each device.
- Share an encrypted snapshot link; recipients unlock it with the same password. This is not live collaboration.

The original room geometry is a video reconstruction, **not a measured survey**. Calibration does not correct inaccurate room proportions or establish whether furniture will fit.

## Run and check

Use Node.js 24.

```sh
npm ci
npm run dev
npm test
npm run test:e2e
npm run build
```

Browser tests use a synthetic, encrypted test plan and the installed Chrome browser. Production credentials are not required. Use `npx playwright install chrome` only if Chrome is missing.

## Password protection

`public/plan.json` contains the encrypted geometry and original furniture. The password is not in this repository. Unlocking derives an AES-256-GCM key using PBKDF2-SHA-256 (310,000 iterations and a random salt). Local layouts and shared URL fragments use that key with a fresh random IV.

The public hosting, application source and encrypted payload remain accessible. This protects the plan at rest, but it is not server-side authentication: anyone with the password can view, download or redistribute the decrypted plan. Use a unique password. There are no analytics, third-party scripts or remote layout storage.

GitHub Pages is deployed from the `main` branch using the included Actions workflow.
