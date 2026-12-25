# Security

Please report a security problem privately: open the repository's **Security** tab on GitHub and choose **Report a vulnerability**. Don't put details in a public issue.

What protects your copy of Pepper:

- **Online, only you get in.** Every request has to carry a Cloudflare Access sign-in for the email in `pepper.config.json`. The Worker checks Access's signature itself, so a request that skips Access is refused. Without Access set up, it lets nobody in.
- **On your computer**, `npm start` listens on `127.0.0.1` only. `DEV=1` skips the sign-in there, and it's never deployed.
- **`/mcp` takes a token** you approved on Pepper's own page. Each token reads only, or can also make changes, as you chose. Remove one under Settings.
- **A calendar link is a password.** Anyone who has it can read your bills and paydays. Remove it under Settings if it gets out.
- **Bank access is sealed.** Plaid and SimpleFIN access is encrypted in the database with a key made from your Plaid secret, and no page or tool can read it.
