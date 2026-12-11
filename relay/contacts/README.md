# Contacts relay

A Cloudflare Worker that phones talk to for their PestM8 contacts. It forwards
each request to its Convex deployment's `/carddav/*` as a POST, with the
phone's method in a header, and hands the answer back. Everything else is in
Convex. `docs/phone-contacts.md` has the whole picture and the set-up steps.

```sh
npx wrangler@4 deploy              # prod: pestm8-contacts → rare-retriever-156
npx wrangler@4 deploy --env dev    # dev: pestm8-contacts-dev → acoustic-schnauzer-237
```

Its tests run with the app's (`pnpm test`, `relay/**/*.test.ts`). There is no
`package.json` here on purpose: the Worker uses only what a Worker has
(`fetch`, `Request`, `Response`), and adding `wrangler` to the app's
dependencies would put it in Vercel's install.
