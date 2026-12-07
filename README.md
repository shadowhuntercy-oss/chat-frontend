# React + TypeScript + Vite

## Serverless API integration

The app talks to the Fastify API in `../serverless`. For local development the
API is expected at `http://localhost:3000`; Vite proxies `/auth`, `/users`,
`/conversations`, and `/health` to it, so no browser CORS setup is needed.

```bash
cp .env.example .env.dev.local
# Set VITE_PUSHER_KEY and VITE_PUSHER_CLUSTER to match the backend's public
# Pusher app key and cluster. Leave VITE_API_BASE_URL empty for the local proxy.
bun run dev
```

The backend must also have `JWT_SECRET` and its `PUSHER_*` variables configured,
otherwise authentication and realtime publishing are unavailable. Realtime
updates use `pusher-js` on the user's channel (`private-message` events); no
polling is used.

For a deployed build, set `VITE_API_BASE_URL` to the API Gateway URL and the
public Pusher values as GitHub repository variables. The Pusher app secret stays
only on the serverless side.

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
