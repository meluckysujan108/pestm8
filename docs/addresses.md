# Address suggestions and the street check

The Street address field suggests streets as they are typed, and a typed
address gets a street check at save. Both ask **Geoapify**
(https://www.geoapify.com), through Convex:

- `convex/addressLookup.ts`: `suggest` (autocomplete, for the list under the
  field) and `check` (structured search, for the check at save). Signed-in
  only, because one day's allowance is shared by every business.
- `convex/lib/geoapify.ts`: the requests, and reading a reply as streets.
- `src/lib/addressService.ts`: the hooks the forms call.
- `src/lib/addressLookup.ts`, `src/lib/addressVerify.ts`: the rules that
  judge a street against what was typed. They were worked out against real
  Photon replies (the fixtures), and work on a street whichever service
  named it.

## Why not from the browser

Until Dec 2026 the browser asked Photon (photon.komoot.io), the keyless
OpenStreetMap geocoder, itself. Photon then began answering **403** to every
request referred from `*.vercel.app`, which is every request the live app
makes. The field read the failure as "No signal" and Terence typed addresses
in full with full bars (17 Dec 2026). Geoapify needs a key, and a key in the
browser would be anyone's to spend, so Convex asks.

## Set-up, per deployment

```bash
npx convex env set GEOAPIFY_API_KEY <key>
```

Use one Geoapify project per deployment (prod, dev), each key restricted
in Geoapify's dashboard to this API. Never paste `npx convex env list`
output anywhere: it prints the key.

Without the key the deployment is "not set up for address suggestions":
the actions answer `unavailable`, the field says "Address suggestions
aren't available right now — type the address in full", the street check
says nothing, and saving works as before. The e2e deployment has no key on
purpose; its spec checks that line.

## Limits and terms

Free plan: 3,000 requests a day, 5 a second, across every business on the
deployment. One request per pause in typing (300 ms), so an address costs a
handful. Commercial use is allowed on the free plan; it asks for "Powered by
Geoapify" and OpenStreetMap attribution beside the results, which is under
the list. Over the daily quota Geoapify says it contacts the account rather
than cutting it off.

## Under a test runner

No lookups at all unless a spec opts in (`pestm8:address-lookup` = `on` in
localStorage). A spec about the list also gives the reply the action would
(`pestm8:address-suggest-reply`), since the call goes over the Convex
socket, past `page.route`. Both are ignored in a browser nobody is driving.
