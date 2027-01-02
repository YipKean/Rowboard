# Rowboard

A self-hosted dashboard for reviewing and charting your own data. Import a JSON or SQLite file, or connect a live HTTP source, then build views with tables and charts, add your own review fields, and let keyword rules suggest values.

Built with Next.js 16, React 19 and TypeScript. It runs on your own machine or on Vercel, and your data stays in your browser, on your server or in your own database.

![Dashboard with tables and a chart](docs/screenshots/dashboard.png)

<img src="docs/screenshots/mobile.png" alt="The same view on a phone, with records as cards" width="280">

All records in the screenshots are made up.

## Features

- **Views:** save named views, each with its own tables and charts. Drag to reorder, pin the ones you use most, and set fields, widths and filters per table.
- **Imports:** preview a JSON array or a table from a SQLite file, confirm the field types, and add it as a table. Replace a snapshot later and your notes follow the matching records.
- **Review fields:** add your own fields next to the source data without changing it.
- **Smart Lookup:** keyword rules suggest a value for each record, such as a category from a merchant name. You confirm or change it. No AI service is involved.
- **Message formats:** type how a notification is worded, such as `Paid RM{amount} at {merchant}`, and the table fills itself in. No code needed.
- **Charts:** count, sum or average by any field, filter, and open the records behind a bar or point.
- **Live sources:** read one or more paginated HTTP APIs side by side, or receive phone notifications directly with the optional built-in receiver. Read tokens stay in browser memory, or encrypted on your server if you choose to [stay connected](#stay-connected).
- **Works offline:** the production build reopens saved views and imported data without a connection.
- **Accounts:** one owner, plus editors and viewers, sharing a workspace on your server.
- **Phone layout:** tables become record cards on small screens.

## Quick start

You need [Node.js 24](https://nodejs.org/). Clone or download this repository, then in its folder:

```sh
npm ci
```

Create a file named `.env.local` with this line. It keeps everything in your browser, so you don't need an account:

```sh
DATA_DIR=off
```

Then start it and open http://localhost:3001:

```sh
npm run dev
```

The dashboard opens with made-up field notes. To try your own data, choose **Add table**, then **Choose JSON or SQLite file**. [`sample/test-json/test.json`](sample/test-json/test.json) is a small file to start with.

To open it on a phone on the same Wi-Fi, scan the QR code printed in the terminal.

### Try it with a live source

This starts a mock API with 60 made-up receipts, and a second dashboard connected to it on http://localhost:3003:

```sh
npm run build
node scripts/mockLiveSource.mjs
```

On a live table, choose **Connect live source** and enter `mock-read-token`.

## Run it with Docker

Docker keeps views, review data, accounts and imports on the server, so all your devices share them.

1. Copy `env.compose.example` to `.env`. Set `RECEIVER_URL` to your live source, or leave the example value if you only use imports.
2. Start it: `docker compose up --build -d`
3. Create the owner account: `docker compose exec dashboard node scripts/createOwner.mjs`
4. Open http://localhost:3001 and choose **Sign in**.

By default only the computer running it can open the dashboard. To let other devices on your network in, set `DASHBOARD_HOST=0.0.0.0` in `.env`. Plain HTTP sends passwords unencrypted, so put HTTPS in front of it on any network you don't trust.

If it runs behind a proxy that sets the visitor's address in a header, name that header in `CLIENT_IP_HEADER` so the sign-in limits count each visitor separately. Leave it empty otherwise.

### Roles

| Role | Can do |
| --- | --- |
| Owner | Everything an editor can, plus manage accounts and shared imports |
| Editor | Save views, message formats, review fields and values for everyone |
| Viewer | Open, filter and sort. Their review edits stay in their own browser |

When the import dialog confirms that it can share an owner’s file to the workspace, everyone in the workspace can open it. An account import made while uploads are unavailable or cannot be checked stays in that browser and opens only with the account that imported it. Older imports without recorded approval follow the same rule unless they are already shared. It stays when they sign out and opens again when they sign back in. Files imported while signed out, or before accounts were turned on, belong to the browser: anyone who uses it can open them, and signing in doesn't upload them. To make one yours, sign in and import it again.

Hidden files aren't encrypted. Someone who can use your account on the computer itself could still get at them, so on a shared computer give each person their own browser profile.

The owner adds people under **Accounts**. If the owner forgets the password, run the `createOwner.mjs` command again with `--reset`.

To use accounts without Docker, remove `DATA_DIR=off` from `.env.local` and run `node scripts/createOwner.mjs`. Data is then kept in `data/`.

## Host it on Vercel

One Vercel project can both receive your phone's notifications and show them, so no computer at home has to stay on. Notifications are kept in a PostgreSQL database, such as one from [Neon](https://neon.com). Views, review data and imports stay in your browser, unless you [turn accounts on](#accounts-on-vercel).

1. Import this repository as a new Vercel project.
2. Give it a PostgreSQL database. If you connect Neon from the project's **Storage** tab, choose Production only and keep the default password login. It then adds `DATABASE_URL` for you. With any other database, copy its connection string.
3. Make two tokens. They work like passwords that you choose yourself, so keep them private. In a terminal on your computer, run this twice and save both results:

   ```sh
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

4. Add these environment variables for **Production** only, then deploy again:

   | Variable | Value |
   | --- | --- |
   | `DATA_DIR` | `off` |
   | `DATABASE_URL` | The connection string, unless Neon already added it |
   | `WEBHOOK_BEARER_TOKEN` | The first token, for the phone |
   | `DASHBOARD_BEARER_TOKEN` | The second token, for reading |

5. In the [NotificationForwarder](https://github.com/YipKean/NotificationForwarder) app, set **Webhook URL** to `https://<your project>.vercel.app/api/webhook` and **Bearer token** to the first token. Use your project's main address, not the longer address of a single deployment. Vercel asks for a login there, so notifications sent to it are lost.
6. Open the dashboard, choose **Connect live source** and enter the second token.

To add another phone, see [Several phones on one server](#several-phones-on-one-server).

The table is created on the first request. One-time codes, sign-in alerts and approval requests are refused, and the phone's device ID is not stored. Everything else the app sends stays in the database until you delete it, so choose carefully which apps to forward.

Amount, Direction and Merchant are filled in for the banks under [Bank rules](#bank-rules).

For a public demo, set only `DATA_DIR=off` and `DEMO=true`. Visitors then start on made-up spending records with cards, a chart and a table, and a short tour shows how to read a bank message and make their own category. Anything they change or import stays in their own browser.

With `DEMO=true`, a new visitor sees a page that explains Rowboard first, at `/welcome`. Each browser is shown it once, and a cookie remembers that for a year. After that, and for anyone signed in, `/` opens the dashboard as usual. Search engines may list the welcome page, but not the dashboard.

### Accounts on Vercel

With accounts on, views, review data and field names are kept in the same database, so all your devices share them. Someone who isn't signed in sees only made-up records.

1. On your computer, in a copy of this repository, run `npm ci`, then create the owner:

   ```sh
   node scripts/createOwner.mjs --database
   ```

   It asks for the database's connection string, a username and a password. The connection string is the value of `DATABASE_URL` in your Vercel project or in Neon. What you paste isn't shown or saved.

2. In Vercel, set these environment variables for **Production**, then deploy again:

   | Variable | Value |
   | --- | --- |
   | `DATA_DIR` | `database` |
   | `CLIENT_IP_HEADER` | `x-forwarded-for` |

   Vercel sets that header itself, so a visitor can't fake it. It lets the sign-in limits count each visitor separately.

3. Open the dashboard and choose **Sign in**. Add other people under **Accounts**. The [roles](#roles) are the same as with Docker.

Good to know:

- Everyone with an account shares one set of views. Editors change it for all.
- The second token is still needed to read notifications.
- Imported files stay in the browser that imported them, the owner's too, because Vercel refuses uploads over about 4.5 MB. Only the account that imported a file can open it there. A view that uses one is hidden for everyone else and on other devices, but not lost. [Roles](#roles) says what happens to files imported while signed out.
- Review data can grow to about 4.4 MB. Past that, changes stay in the browser that made them, and the dashboard offers to download, restore or discard them.
- Rowboard checks the tables in the database when it starts and never changes one it doesn't recognise. If a table doesn't fit, sign-in stays closed and the server log says what is missing.
- Views you saved before turning accounts on aren't moved into the account. They stay in that browser and come back if you set `DATA_DIR` to `off` again.
- If the owner forgets the password, run the command again with `--database --reset`.

### Try it without a phone

With Docker, your computer can play the phone and send made-up notifications.

1. Next to `compose.phone.yaml`, make a file called `.env.phone`. Git ignores it.

   ```sh
   WEBHOOK_URL=https://<your project>.vercel.app/api/webhook
   WEBHOOK_BEARER_TOKEN=<the first token>
   ```

2. Send the samples, or your own text with an app name:

   ```sh
   docker compose -f compose.phone.yaml run --rm phone
   docker compose -f compose.phone.yaml run --rm phone "You have paid RM5.00 to Test Shop" "My Bank"
   ```

The last sample is a one-time code, which must be refused. Everything else is stored like a real notification and stays until you delete it from the database. To send to a dashboard on the same computer, use `http://host.docker.internal:<port>/api/webhook`.

## Settings

| Setting | What it does | Default |
| --- | --- | --- |
| `RECEIVER_URL` | Origin of the live source, with no path or credentials | `http://127.0.0.1:3000` |
| `LIVE_SOURCES` | [More live sources](#more-than-one-live-source), or [more phones on this server](#several-phones-on-one-server), as a JSON list | none |
| `WEBHOOK_BEARER_TOKEN` | Turns on the built-in receiver, which replaces `RECEIVER_URL`. The phone sends this token | off |
| `DASHBOARD_BEARER_TOKEN` | Read token for the built-in receiver. Both tokens need 32 characters or more and must differ | none |
| `DATABASE_URL` | PostgreSQL database for the built-in receiver, and for [accounts on Vercel](#accounts-on-vercel) | none |
| `NOTIFICATION_RULES` | [Bank rules](#bank-rules) for the built-in receiver: `on`, `off`, or the names to use, such as `tng,mae` | `on` |
| `DATA_DIR` | Folder for server data, `database` to use `DATABASE_URL` instead, or `off` to keep everything in the browser | `data` |
| `DEMO` | `true` for a [public demo](#host-it-on-vercel): new visitors see the page at `/welcome` once. Anything else is off | off |
| `DEV_ALLOWED_ORIGINS` | Extra hostnames allowed to use the development server | none |
| `DASHBOARD_HOST`, `DASHBOARD_PORT` | Address and port Docker publishes | `127.0.0.1`, `3001` |
| `CLIENT_IP_HEADER` | Trusted proxy header with the visitor's address | none |

## Connect a live source

With the built-in receiver on, this is already done: see [Host it on Vercel](#host-it-on-vercel).

[NotificationForwarder](https://github.com/YipKean/NotificationForwarder) also has its own receiver, which you can run on your computer instead. Its Android app sends chosen phone notifications there. Set `RECEIVER_URL` to that receiver's address, then choose **Connect live source** and enter its `DASHBOARD_BEARER_TOKEN`.

Any other service works too, if it answers these requests with an `Authorization: Bearer <token>` header:

| Request | Response |
| --- | --- |
| `GET /api/notifications?limit=&before=&packageName=` | `{ "items": [ … ], "nextCursor": "…" or null }`, newest first, up to 100 items |
| `GET /api/notifications/<receiptId>` | One item |
| `GET /api/notification-apps` | `{ "items": [ { "packageName": "…", "appName": "…" } ] }` |

Each item needs a `receiptId` in lowercase UUID format. The dashboard recognises `receivedAt`, `appName`, `title`, `text` and a few others, and offers any other field it finds as a column. [`scripts/mockLiveSource.mjs`](scripts/mockLiveSource.mjs) is a complete example.

### Stay connected

A reload forgets the read token, so you enter it again each time. To avoid that, turn on **Stay connected on this browser (up to 30 days)** when you connect. Live tables then connect by themselves in that browser. This needs [accounts](#roles), so you only see it while signed in. With `DATA_DIR=off` it isn't offered.

- Each time you enter a token, choose whether to remember it. Leaving **Stay connected** off removes any previously remembered token for that source before connecting. If removal fails, the dialog stays open so you can retry.
- Your server keeps the token, encrypted, for your sign-in only. Other accounts and your other devices can't use it, and the browser doesn't store it. The key comes from your sign-in cookie, so a copy of the database doesn't reveal the token.
- It is forgotten when you sign out, when your sign-in ends after 30 days, when the owner resets your password or removes your account, or when the source refuses it.
- To forget one source, open **Settings** and choose **Forget token** under **Remembered live sources**. Records already saved on the device stay until they expire.
- If a source gets another address, enter the token again. It is never sent to a new address.

On a shared computer, leave it off or sign out when you're done.

### More than one live source

`RECEIVER_URL`, or the built-in receiver when it is on, is the first live source. List more in `LIVE_SOURCES` and restart the dashboard:

```text
LIVE_SOURCES='[{"id":"shop","label":"Shop phone","url":"https://shop.example.com"}]'
```

On Vercel, paste only the part between the single quotes, then deploy again.

Reload the page and choose **Add table**. Each source is listed there under its label, and one view can show several. Each table's **Connect live source** asks for that source's own read token.

- Each of these is a server that answers the requests above, with its own address and read token. Don't add its token here: you enter it in the browser.
- `id` takes lowercase letters, digits and dashes, up to 40 characters. Keep it for good, because saved views and review data are stored under it. You can change `label` at any time.
- `url` takes a scheme, a host and a port, with no path. Use `https` for anything outside your computer or private network, because the token travels with every read.
- If you remove a source, views with its tables are hidden and stay saved. They return when you add the source again under the same `id`.
- A source that does not show up was left out because of a mistake in its entry. The server log says which one and why.

With accounts on, only signed-in members see the names. With `DATA_DIR=off`, anyone who can open the dashboard sees them, but still needs a token to read records.

#### Several phones on one server

The built-in receiver can keep several phones apart, so they can all use one address and one database. Give each extra phone an entry with two tokens instead of a `url`:

```text
LIVE_SOURCES='[{"id":"shop","label":"Shop phone","uploadToken":"<token 3>","readToken":"<token 4>"}]'
```

Make the tokens as in [Host it on Vercel](#host-it-on-vercel). Enter the `uploadToken` in that phone's app with the same **Webhook URL**, and the `readToken` under **Connect live source** for that table. Each table shows only what its own phone sent, and another source's token is refused.

- Every token needs 32 characters or more and must differ from all the others. Otherwise the receiver refuses everything until you fix it. Phones keep their messages meanwhile and send them again.
- This setting now holds secrets, so treat it like the other tokens.
- Notifications belong to the `id`, so you can replace a leaked token without losing them. Change it in the phone app at the same time, because messages sent with an old token are refused and not sent again.
- Before you remove a source, stop its phone, for the same reason.

## Message formats

Open **Message formats** in the sidebar to teach Rowboard a notification it can't read yet, without code.

1. Choose **Add format**. Start from a message that isn't read yet, or paste one.
2. Select the part that changes, such as `18.90`, and choose a field. You can also type a name in curly brackets yourself.
3. Paste a real notification under **Try it on a message** to see what the table would get, then choose **Save format**.

```text
Paid RM{amount} at {merchant}. You earned {points} points
```

| Field | What it takes |
| --- | --- |
| `{amount}` | A number such as 18.90 or 1,234.50. Put the symbol in front, or pick the currency |
| `{merchant}` | The shop or person |
| `{text}` | Words that change but don't matter |
| Any other name | Text or a number of your own. It can become a column, a filter or a chart |

- A format covers one whole line of the message, in any letter case. Everything outside the brackets has to match.
- Formats are read from top to bottom, and yours come before the built-in ones. Groups are only for order: name them after shops, bills or anything else.
- A format can be kept to one app, which helps when two apps word things alike.
- Changes also apply to notifications in connected live tables. Records saved on this device while disconnected are snapshots of the previous format results; reconnect to apply current formats. Nothing in the source is changed.
- When a new field gets a column, choose **Save view** to keep it.
- You can switch off a built-in set you don't need. `NOTIFICATION_RULES` does the same for the whole server.

Formats are stored with your views: in PostgreSQL with `DATA_DIR=database`, in the data folder with accounts on, or in this browser with `DATA_DIR=off`. Owners and editors can change them, and viewers can read them. They work with every live source, not only the built-in receiver.

Keep the exact printed prefix, for example `You have paid {merchant} RM{amount}`. RM fixes MYR and $ fixes USD. Choose currency only for bare digits. Prices must be positive, with optional comma triplets and at most two decimal places. Write a final period explicitly when Amount ends the line. Use exact labels such as ` total RM` or ` at ` between changing values. A space alone between Amount and another field is unsupported. A bare comma delimiter works only with a single comma. Ambiguous assignments or repeated selectors fail for that line. Other lines, formats or built-ins may still apply.

Before editing, compare recent messages and download a backup. Needs review entries stay saved in order and are skipped until repaired. Reload all clients together after an upgrade. Offline snapshots refresh on reconnect. **Export as code** works for formats without Amount. For money, copy the wording instead because the rule language cannot enforce these boundaries.

## Bank rules

The built-in receiver reads the amount, direction and merchant out of messages whose wording it knows. It never guesses: a message with an amount that no rule recognises gets the kind `needs_review`, which you can show as a column. For wording it doesn't know, add a [message format](#message-formats) or a rule.

| Name | Messages from |
| --- | --- |
| `mae` | MAE by Maybank |
| `ryt` | Ryt Bank |
| `tng` | Touch 'n Go eWallet |

`NOTIFICATION_RULES` turns them on or off. Rules run when notifications are read, so a change also applies to the ones already stored. On Vercel, redeploy after changing the setting.

### Add your bank

Each bank is one file in [`src/server/notifications/rules`](src/server/notifications/rules).

1. Copy `tng.ts`, name it after your bank, and set its `name`, `currency` and `symbol`. The name is shown on the Message formats screen.
2. Write a rule for each message, using real wording with made-up names and numbers:

   ```ts
   {
   	id: "paid",
   	pattern: String.raw`^You have paid {amount} to {merchant}$`,
   	direction: "debit",
   	examples: [ { message: "You have paid RM1.00 to Test Shop", amount: "1.00", merchant: "Test Shop" } ],
   }
   ```

3. Add the file to the list in `index.ts`, and to the table above.
4. Run `npm test`. It checks every example, and that no bank's rules read another bank's messages differently.

A rule can read custom fields too. List each one under `fields` as `"text"` or `"number"`, and use its name in the pattern:

```ts
{
	id: "points",
	pattern: String.raw`^You earned {points} points at {merchant}$`,
	direction: "none",
	fields: { points: "number" },
	examples: [ { message: "You earned 19 points at Test Shop", fields: { points: 19 } } ],
}
```

[`contract.ts`](src/server/notifications/rules/contract.ts) explains each field and placeholder. Amounts need the symbol in front, commas between thousands and a dot before the cents.

## Back up and restore

The backup script copies the data folder while the dashboard runs, and checks the copy. With Docker, in PowerShell:

```powershell
docker compose run --rm -v "${PWD}\backups:/backups" dashboard node scripts/backupData.mjs "/backups/2026-01-31"
```

Without Docker:

```sh
node scripts/backupData.mjs backups/2026-01-31
```

To restore, stop the dashboard first, then run the same command with `--restore` before the backup folder. The files it replaces are kept in a `.rollback-…` folder, and everyone has to sign in again.

Backups contain password hashes, so keep them private.

## Upgrade Rowboard

Builds with the update reminder show the newest stable [upstream tag](https://github.com/YipKean/Rowboard/tags)
when it is newer than the loaded build. A tag can appear before its [release notes](https://github.com/YipKean/Rowboard/releases).
The check uses public GitHub metadata. Dismissing a version saves that choice in the current browser.
An open tab reports the build it loaded. Install a build with this feature to start seeing reminders.

Back up first. Follow [Back up and restore](#back-up-and-restore) for file storage, or take a database
snapshot for hosted storage.

- **Deploying the original Rowboard main branch with auto-deploy enabled**. Confirm that your host
  deployed the release commit, then reload any open Rowboard tabs.
- **Deploying a fork**. Review the upstream changes. Sync your fork or merge the release, resolve any
  conflicts, and confirm the new deployment succeeded.
- **Self-hosting**. Check out the release tag, rebuild and restart Rowboard with the same persistent
  data volume or database configuration.

Verify your data in the updated dashboard and reload open clients.

### Publish a release

Keep the last upstream version on untagged changes, and label fork changes separately. To prepare
an upstream release, run `npm version <version> --no-git-tag-version` to update the package and
lockfile together. Merge the release change and check out the exact commit to be released. Build
it, then run `node scripts/checkReleaseVersion.mjs v<version>` with the intended tag. Confirm the
dashboard build carries that version before tagging that commit and publishing the release notes.
CI repeats the stamp check on stable tag pushes, so the local check catches a mismatch before
the tag is published.

## How it is built

```text
src/app          Pages and API routes
src/features     Dashboard, imports, message formats, live source and demo data. Features don't import each other
src/components   Shared interface parts
src/lib          Shared rules with no knowledge of any feature: charts, filters, review fields
src/server       Accounts, sessions and storage. Never sent to the browser
tests/unit       Unit tests, in one folder per module
tests/e2e        Browser tests
```

`npm run lint` fails if code crosses these boundaries, or if a test file is outside these two test folders. Charts are drawn as SVG without a chart library, and server data uses JSON files and Node's built-in SQLite.

`/prototypes/transaction-review` and `/prototypes/daily-review` are the design prototypes the dashboard grew from. They use made-up data.

## Checks

```sh
npm run lint
npm run format:check
npm test
npm run build
npm run typecheck
npx playwright install chromium
npm run test:e2e
```

`node scripts/composeSmoke.mjs` builds and checks the Docker image.

## Limits

- An import can have up to 1,000 records and 16 MB. Larger files are refused, never cut short.
- SQLite files are read as snapshots. There is no live database connection and no custom SQL.
- Each installation has one shared workspace and one owner.
- Members can't change their own password yet. The owner resets it.

## License

[MIT](LICENSE)
