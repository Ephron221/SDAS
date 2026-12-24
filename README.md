# Smart Daily Attendance System

SDAS is organized as a three-part repository:

- `frontend/` contains the React and Vite web app.
- `backend/` contains the Express API, authentication, and business rules.
- `database/` contains the MySQL/TiDB schema, migrations, and storage migration utility.

## Local development

1. Copy `.env.example` to `.env` in the repository root and set the TiDB URL and a random session secret. Keep this file private.
2. Install all package dependencies with `npm run install:all`.
3. Apply database migrations with `npm run migrate`.
4. Start the API and frontend with `npm run dev`.
5. Open `http://127.0.0.1:5173`.

Local development uses the filesystem under `storage/`. The frontend's Vite proxy forwards `/api` requests to the API on port 5000.

## Vercel deployment

Deploy this repository as two Vercel projects so the frontend and API can be built and released independently. Vercel can detect an Express app from the backend entry point and run it as one Node.js Function. The frontend uses a Vite static build. See the [Vercel Express guide](https://vercel.com/docs/frameworks/backend/express) and [Vercel monorepo guide](https://vercel.com/docs/monorepos).

### Prepare persistent files

Vercel Function filesystems are temporary. SDAS stores source workbooks and employee signatures in a private Vercel Blob store when running on Vercel. Create a **private** Blob store and connect it to the backend Vercel project. Vercel supplies the Blob OIDC environment for the deployed API. Private files are read through authenticated SDAS API routes.

Before switching an existing local SDAS deployment to Vercel, copy its existing workbook and signature files to that same store. Set `BLOB_READ_WRITE_TOKEN` locally to a read/write token for the destination store, then run:

```sh
npm run migrate:storage
```

The command copies and verifies files while leaving the local originals in place. Keep the `storage/` folder until signatures and workbook previews have been checked in the Vercel deployment.

### Backend Vercel project

- Root Directory: `backend`
- Framework: Express
- Build Command: `npm run build`
- Node.js: 22 or newer
- Add `DATABASE_URL`, `DB_TLS=true`, `SESSION_SECRET`, `APP_URL`, `APP_ORIGINS`, `COOKIE_SAME_SITE`, and `MAX_UPLOAD_MB=4` to the project's environment variables.
- Set `APP_URL` to the frontend's HTTPS origin. Add any additional allowed frontend origins to comma-separated `APP_ORIGINS`.
- Connect the private Blob store to this project. Do not make the store public.
- `SESSION_SECRET` must be a private random value of at least 32 characters. Do not reuse a database password.

The API uses credentialed CORS for configured frontend origins. `COOKIE_SAME_SITE` defaults to `none` in production. Use a secure HTTPS frontend and API. Browser support is most reliable when both projects use the same site, such as subdomains under one custom domain.

New employee signatures are stored as high-quality WebP when the browser supports it, with PNG as a fallback. To convert existing PNG signatures and their retained signature-history images, deploy the updated backend first, set `BLOB_READ_WRITE_TOKEN` in the root `.env` to the connected private store, then run:

```sh
npm run compress:signatures
```

The backfill stores and verifies each smaller image before changing its database reference, then removes the prior Blob. If an image cannot be reduced, it keeps the original. The browser and backend must be deployed before running this command so WebP images are served with the correct content type.

### Frontend Vercel project

- Root Directory: `frontend`
- Framework: Vite
- Build Command: `npm run build`
- Output Directory: `dist`
- Set `VITE_API_BASE_URL` to the backend's HTTPS origin, for example `https://sdas-api.vercel.app`.

The API base URL is embedded at build time. Preview deployments need matching frontend/API origins in `APP_ORIGINS`. The frontend polls the API for live attendance and collection updates when deployed.

### Database

Keep TiDB as the managed database. Do not deploy a MySQL server inside Vercel. Run `npm run migrate` from the repository root when applying schema or permission changes. This migration is intentionally separate from the Vercel build so a deployment does not silently change production data.

Vercel Functions have a 4.5 MB request body limit. The deployed SDAS app caps individual workbook uploads at 4 MB; local development keeps the 10 MB limit.

## Verification

```sh
npm run build
npm test
```
