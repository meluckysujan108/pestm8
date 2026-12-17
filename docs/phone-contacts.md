# Phone contacts

PestM8 gives a business's clients to its owner's iPhone, iPad or Mac as a
contacts account of its own. They show up as a "PestM8" list beside the
phone's own contacts, the phone keeps them up to date, and caller ID shows
who is ringing. It goes one way, PestM8 to phone, and nothing the phone does
changes a client. Removing the account, or the profile that added it, removes
every card it brought. The plan, with the Google route still to come, is
https://claude.ai/artifact/RsihpBeArbYSUVhCwcoTkR. What was tested on the
Simulator and a real iPhone is in `tools/contacts-feed-spike/README.md`.

## How it fits together

```
iPhone ──HTTPS, CardDAV──▶ Cloudflare Worker ──POST /carddav/*──▶ Convex
         PROPFIND, REPORT   relay/contacts      method in a header   convex/phoneContactsHttp.ts
```

- **Why a relay.** A phone syncs contacts with CardDAV, which uses the HTTP
  methods PROPFIND and REPORT. Convex routes none of them. Vercel challenges
  them, and a phone can't pass a challenge. Tried 11 Dec 2026, and the
  challenge then covered the whole IP, so don't probe Vercel with them again.
  Cloudflare passed a real iPhone's sync untouched.
- **The Worker** (`relay/contacts/src/index.ts`) only forwards. Every request
  goes to `<convex site>/carddav<path>` as a POST, with the phone's method in
  `X-PestM8-DAV-Method`, and the answer comes back as it was. It keeps no
  secrets, never forwards outside `/carddav/`, and keeps no logs.
- **Convex** does everything else:
  - signs the device in on every request (Basic, a password per device; only
    its hash is stored);
  - decides which clients the device gets;
  - builds each card (`convex/lib/contactCard.ts`);
  - answers CardDAV (`convex/lib/carddav.ts`).

## What a phone gets

- **The book:** every client still in the business, leads and inactive ones
  included, since caller ID matters most for a new enquiry. Archived clients,
  merged ones and anything in the Recycle bin stay out.
- **One card per client:**
  - the name, a business's as its company;
  - its numbers, each in a form the phone can dial (a field holding two
    numbers becomes two, and a local number gets its area code);
  - each contact person's and site contact's numbers, labelled with their
    name;
  - its emails, office and sites;
  - a link back to PestM8;
  - "In PestM8 since" with the date.
- **Left off on purpose:** prices, job notes and the ABN. A phone's contacts
  reach iCloud and other apps.
- **When changes arrive:** a change reaches the phone at its next check,
  usually when Contacts is opened, and only the changed cards are fetched.
  Tested on a real iPhone: an edit, a new client and a removed client all
  arrived.
- **Edits on the phone:** they don't come back. The phone refuses to change a
  PestM8 card and keeps the edit as a separate contact of its own. The card's
  note says to change details in PestM8.
- **Who may add a phone:** the owner only, for now (`convex/phoneContacts.ts`
  says why).
- **When a phone stops getting them:** at its next check after the owner
  removes it, after the owner stops owning the business, or after a
  password reset on the owner's account. A phone added with a stolen password
  would otherwise keep the client book, and the sessions a reset ends don't
  reach a phone's own password.
- **Taking the clients off a phone:** remove the PestM8 contacts profile on
  the phone (Settings → General → VPN & Device Management). That removes the
  account and every card with it. Then remove the phone in Settings → Phone
  contacts. The other way round, the phone is signed out with its profile
  still on it: it keeps the clients it has and shows "Password Incorrect" for
  the CardDAV account "PestM8" at every check, until the profile goes (seen on
  an iPhone, 12 Dec 2026). The page says so, under Your phones and in Remove's
  confirm.
- **Being told:** when a phone first signs in, whoever's account made its
  link gets an email saying so, from the account sender
  (`RESEND_ACCOUNT_FROM_EMAIL`), as for a Xero connect. If they didn't add
  it, the email says to reset their password, which signs it out.

## Adding a phone

1. The owner makes a set-up link: Settings → Phone contacts → Add a phone
   (`phoneContacts.createSetupLink`). The link lasts 30 minutes.
2. They open the link in **Safari** on the phone. An iPhone installs profiles
   from Safari only, not from WhatsApp or Chrome.
3. Safari downloads a profile with the device's own name and password in it.
   They install it from Settings. The account appears, switched on, and
   syncs.
4. If the phone asks about existing contacts, the answer is **Keep on My
   iPhone**.

Each download of the link hands out a new password, five at most. The first
one a device signs in with is kept, and the link closes. A profile downloaded
in time can wait up to a day to be installed. After that its passwords stop
working and the row goes. A messaging app fetching the link for its preview
(Messages, WhatsApp, Slack) and a `HEAD` get no profile, so they use up none
of the five.

An owner's link can also be made from the command line:
`npx convex run phoneContacts:setupLinkForOwner '{"businessId": "…"}'`.

## Settings → Phone contacts

The owner's page (`src/components/phoneContacts/PhoneContactsPage.tsx`; how it
looks and reads is in `docs/design-system.md`, "Phone contacts"). Add a phone
makes a link and shows it once, with the steps. Your phones lists each phone
with when it last checked, any link still waiting, and any profile downloaded
but not installed, each with Remove. The hub shows its row only to the owner,
and only where the deployment has `CONTACTS_FEED_URL`.

`phoneContacts.list` says when each link closes (`linkOpenUntil`) and until
when a downloaded profile can be installed (`installBy`), never which state a
row is in: the page works that out with its own clock
(`convex/lib/phoneState.ts`), so the answer stays cached instead of changing
with the time.

## Setting up a deployment

Each Convex deployment has its own Worker, as each has its own Xero app:
`pestm8-contacts` for prod (`rare-retriever-156`), `pestm8-contacts-dev` for
dev (`acoustic-schnauzer-237`). `relay/contacts/wrangler.toml` names both.

1. Deploy the Worker. This needs a Cloudflare account (the free plan is
   enough) and `npx wrangler@4 login` once.
   - `cd relay/contacts && npx wrangler@4 deploy` for prod;
   - add `--env dev` for dev.

   The deploy prints the Worker's URL,
   `https://pestm8-contacts.<account>.workers.dev`.

2. Set the deployment's `CONTACTS_FEED_URL` to that URL, an origin with no
   path: `npx convex env set CONTACTS_FEED_URL https://…workers.dev`. Confirm
   the target deployment first (see CLAUDE.md on the duplicate project).
3. Deploy the Convex functions (`phoneContacts`, `/carddav/*`, the
   `phoneContactDevices` table, the `phoneContactsAdded` account email). The
   table is new and the email kind only adds a value, so nothing migrates.

Without `CONTACTS_FEED_URL` a deployment is "not set up for phone contacts":
`/carddav/*` answers 404, a set-up link can't be made, and `phoneContacts.list`
says `configured: false`. The Worker can be redeployed or moved freely, but
devices already set up keep the host their profile named. So once phones are
using a Worker URL, changing it means each phone is set up again.

## Still to do

- **Card link:** a link that opens the client itself. Today it is a Clients
  search for the name.
- **Who added a client:** PestM8 doesn't record it yet, so cards can't say.
- **Members' phones:** narrowed to the clients each member may see.
- **The Google route.**
- **A signed profile,** so Settings stops calling it "Not Verified".
