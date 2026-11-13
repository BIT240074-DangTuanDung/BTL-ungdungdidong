# TroHome Admin Web

React, TypeScript and Vite interface for platform administrators. This web app
uses the same Express API and PostgreSQL database as the Expo application; it
does not connect to PostgreSQL directly and does not create a separate backend.

## Local development

1. Start the existing backend from `../backend` with its configured PostgreSQL
   connection.
2. Install dependencies with `npm ci` in this directory.
3. Run `npm run dev` and open `http://127.0.0.1:5173`.

The Vite development server proxies `/api` requests to the backend at
`http://127.0.0.1:3001`. Set `VITE_API_URL` in an environment file to use a
different API base. Production deployments should point to the same backend or
route `/api` through their reverse proxy.

Sign in through the backend's Admin-only `/api/auth/admin-login` endpoint.
Public registration cannot grant the Admin role. The browser keeps the opaque
session token in session storage and calls the backend for authorization on
every protected operation.

## Build and lint

- `npm run build` runs TypeScript project checks and builds the production site.
- `npm run lint` checks the Admin Web source.
