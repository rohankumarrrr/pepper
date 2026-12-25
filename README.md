# Pepper

Your own CFO, on your own server. Pepper reads your banks, files your spending, and shows what you can spend today, what's coming, and what a decision would do to your money.

**[Try the demo](https://rohankumarrrr.github.io/pepper/)**. It runs entirely in your browser with a made-up person's money, so change anything you like.

![Pepper's Home page in the demo](docs/home.png)

## What it does

- **Left to spend today**, from a budget with a cash goal, bills, plans and paydays counted.
- **Transactions** filed into your categories. Pepper asks when it isn't sure, and learns from the answer.
- **Bills and card statements**, with what's due and when.
- **Plans** for trips, projects and gifts, each part moving from idea to paid.
- **Cash flow ahead**, day by day, with the lowest point and ways to cover it.
- **Net worth, accounts and investments**, down to each lot.
- **Simulations** that compare job offers: pay, equity, taxes, rent and net worth, year by year.
- **Taxes**: an estimated return that follows your accounts through the year.
- **An MCP server**, so Claude or another AI app can answer questions about your money and propose changes you approve.
- **A calendar link** with your statements, bills and paydays.

## Run it on your computer

You need [Git](https://git-scm.com) and [Node](https://nodejs.org) 22.13 or later. It's tested on macOS and Linux. Windows should work too, but nobody has tried it.

```sh
git clone https://github.com/rohankumarrrr/pepper.git
cd pepper
npm install
npm start
```

Open <http://127.0.0.1:8787>. **Get started** on Home walks you through the rest. Your data stays in `worker/.wrangler` on your computer.

`npm start` also makes `worker/.dev.vars`, where your keys go. Git ignores that file.

### Connect your banks with Plaid

1. Sign up at [dashboard.plaid.com](https://dashboard.plaid.com/signup).
2. Get access to real banks. Teams in the US or Canada created on or after April 15, 2026 can apply for the free [Trial plan](https://dashboard.plaid.com/trial-plan), which covers 10 bank connections. Removing a connection doesn't free its slot, so connect the banks that matter first. Otherwise Plaid [bills as you go](https://plaid.com/docs/account/billing/).
3. Copy your client ID and Production secret from [Keys](https://dashboard.plaid.com/developers/keys) into `worker/.dev.vars`:

   ```
   PLAID_CLIENT_ID=your client id
   PLAID_SECRET=your production secret
   PLAID_ENV=production
   ```

4. Restart `npm start`, then open **Get started** and choose **Connect your banks**. Do this on a computer, since some banks open their own sign-in window.

Pepper then reads your banks every 30 minutes while it's running. When it couldn't read any of them for two hours, every page says how old the figures are, and Settings says why. When Plaid can't read just one of them, Accounts and Settings say when Pepper last read it, and after two hours Home and the sidebar say so too.

Some large banks, such as Chase, need Plaid to approve your app's profile first. Plaid's dashboard says which ones and what's missing.

To try it with Plaid's fake banks, set `PLAID_ENV=sandbox` with your Sandbox secret, and sign in to any bank as `user_good` with the password `pass_good`. Their made-up history stays in Pepper, so before you connect real banks, stop Pepper and delete `worker/.wrangler` to start clean.

Pepper locks your bank access with your Plaid secret. If you change the secret later, Pepper asks for the old one, or for you to disconnect each bank and connect it again.

### A bank Plaid doesn't have

[SimpleFIN Bridge](https://beta-bridge.simplefin.org) covers many of them for a small fee. Connect the bank there and make a setup token. In Pepper, open **Get started → Connect your banks**, then **Plaid can’t reach your bank?**, and paste it. Pepper locks that access with your Plaid secret, so set up Plaid first.

### The rest of your information

Everything else goes in through the app, and nothing needs a file edited:

| What | Where |
|---|---|
| Your name, birth year and state | Get started, or Settings |
| What each account is, and whether it counts | Get started → Check your accounts |
| Your first budget | Get started → Make your first budget |
| W-2s, 1099s, tuition and tax payments | Taxes |
| Bills, trips and other plans | Bills and Plans |
| Job offers | Simulations → New |
| Fidelity lots and history | Investments, from Fidelity's own CSV files |

## Put it online

This puts Pepper on your own Cloudflare account, so it works on your phone and checks your banks by itself. The app is only for you: until you finish step 4, it lets nobody in.

1. **Sign in to Cloudflare.** Make a [free account](https://dash.cloudflare.com/sign-up), then run `npx wrangler login`.
2. **Deploy.** Run `npm run deploy`. The first run makes `pepper.config.json` and stops. Put your email and time zone in it, then run it again. It creates the database and prints your address, such as `https://pepper.your-name.workers.dev`.
3. **Add your Plaid keys.** Each command asks for the value:

   ```sh
   npm run secret PLAID_CLIENT_ID
   npm run secret PLAID_SECRET
   ```

4. **Turn on the sign-in.** In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Workers & Pages**, select your Worker, then **Settings → Domains & Routes**. Next to `workers.dev`, click **Enable Cloudflare Access**. If it asks who can sign in, allow only your email. It then shows two values. Copy them into `pepper.config.json` and run `npm run deploy` again:

   ```json
   "accessTeam": "acme",
   "accessAud": "the 64-character POLICY_AUD value"
   ```

   `accessTeam` is only the first part of `TEAM_DOMAIN`, so `acme` for `https://acme.cloudflareaccess.com`.

5. **Open your address** and sign in with that email. Banks you connected on your computer don't come along, so connect them here.

Access is included in Cloudflare's [free Zero Trust plan](https://www.cloudflare.com/plans/zero-trust-services/). Cloudflare's free Workers plan allows 10 ms of computing per request. Pepper does its heavy work in a Durable Object, and Cloudflare's [docs](https://developers.cloudflare.com/durable-objects/platform/limits/) don't say whether the free plan's limit applies there. If pages work but bank checks fail with "exceeded CPU", you need the Workers Paid plan.

### Let Claude and your calendar in

AI apps and calendars can't sign in through Cloudflare Access, so they need their own way past it. Pepper checks each one itself: AI apps need a token you approved, and a calendar link holds a long secret.

In the Cloudflare dashboard, go to **Zero Trust → Access controls → Applications** and edit Pepper's application. Under **Destinations → Public path overrides**, select **Manage public paths** and add these four patterns. Then select **Apply**, and **Save**.

```
/mcp
/mcp/*
/.well-known/*
/cal/*
```

- **Claude:** add a custom connector with the address `https://pepper.your-name.workers.dev/mcp`. Pepper asks you before it lets the app in, and you choose whether it can make changes. **Settings → AI apps** lists the apps you let in and removes them.
- **Calendar:** make a link under **Settings → Calendar link** and subscribe to it in your calendar app. Anyone with the link can read it.

### Update it

```sh
git pull
npm install
npm run deploy
```

**If you ran Pepper before December 25, 2026:** your plan had one entry for your federal and state tax refunds together. The first time you open Pepper after updating, it replaces that entry with one for each return. The plan as it was stays in your database, which keeps the last 200 versions of every document. To read it on your computer:

```sh
cd worker
npx wrangler d1 execute pepper --local --json --command "SELECT body FROM revisions WHERE key = 'plans/events' AND body NOT LIKE '%\"agency\":%' ORDER BY updated_at DESC LIMIT 1"
```

For the Pepper you put online, use your `workerName` in place of `pepper`, and `--remote -c wrangler.deploy.json` in place of `--local`.

## What it knows about taxes

Pepper estimates. It isn't a tax preparer, and nothing in it is financial or tax advice. Check anything that matters before you act on it.

- It's for US accounts in dollars. Every estimate is for one person filing as single. With another filing status, type in your own federal figure.
- The return is worked out with 2026 rules: federal, New York State and City, and New Jersey. States with no tax on wages are known too.
- For any other state, you type in your own figures.
- Simulated years after 2026 raise the brackets by an inflation rate you can change.

## Your data and your keys

- Your data lives in one database on your computer or in your Cloudflare account. This project runs no server and collects nothing.
- Pepper asks Plaid and SimpleFIN for your accounts, and Plaid and Google for shop logos. With a [logo.dev](https://logo.dev) key (`LOGO_DEV_KEY`), it also looks up logos by shop name. When you add a product to a plan by its link, it reads that page.
- Bank access is read-only. Pepper can't move money.
- Never commit `worker/.dev.vars` or `pepper.config.json`. Git ignores both.

**If Pepper says it can't read some of the bank data it saved,** it has stopped reading your banks so that nothing gets lost. Put the database back to a time when it still worked. That also takes back whatever you changed in Pepper since then, and the next refresh brings in the transactions you missed. Balances from the days in between don't come back.

- For the Pepper you put online, run this in `worker`, with your `workerName` in place of `pepper` and a time from before the problem. Cloudflare keeps the last 7 days on its free plan and 30 on its paid one.

  ```sh
  npx wrangler d1 time-travel restore pepper --timestamp=2026-12-20T12:00:00Z -c wrangler.deploy.json
  ```

- On your computer, stop Pepper and put back `worker/.wrangler` from your own backup.

**If it says it can't read a record it keeps,** it still reads your banks, but waits with what needs that record. Going back to an earlier time, as above, repairs it. If you'd rather not lose what you changed since, start that one record again instead. Run this in `worker`, with your `workerName` in place of `pepper`:

```sh
npx wrangler d1 execute pepper --remote -c wrangler.deploy.json --command "DELETE FROM blobs WHERE key = 'local/matched'"
```

That's the record of which charges paid for your plans. Charges you took off a part stay off, but a part paid by a pending charge stays paid if your bank dropped that charge meanwhile, until you take it off yourself. For what was pending when each budget period began, use `local/openings`. Only openings set by an older version need it: Pepper then can't put money back into one if your bank drops a charge that was pending at the time. On your computer the database is always called `pepper`, and `--local` goes in place of `--remote -c wrangler.deploy.json`.

Found a security problem? See [SECURITY.md](SECURITY.md).

## Work on it

```sh
npm test            # every test, on made-up data
npm run demo:open   # the public demo, at http://127.0.0.1:8788/pepper/
```

There's no framework and no build step for the front end. `core/` holds the money models, `api/` the server, `importers/` the bank feeds, `app/` and `ui/` the pages, `worker/` the Cloudflare side, and `demo/` the public demo. [CLAUDE.md](CLAUDE.md) has the rules of the code and the test that holds each one, and [DESIGN.md](DESIGN.md) covers the interface.

## License

[MIT](LICENSE)
