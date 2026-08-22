# Wayne's Game Night Discord Bot

A small Discord-to-GitHub bridge for the [`perrykennethw/Wangz-Gamenight`](https://github.com/perrykennethw/Wangz-Gamenight) community.

- `/feedback` opens a native Discord form.
- The bot compares the report with open GitHub issues.
- A likely duplicate becomes a comment on the existing issue, so the new context is not lost.
- New feedback becomes a labeled GitHub issue with a link back to the Discord channel.
- Published GitHub releases are announced in a configured Discord channel.

The bot receives Discord interactions over HTTP. It does not connect to the Discord Gateway, read ordinary messages, or require privileged message-content intent.

## How it works

```text
Discord /feedback -> signed /interactions request -> FeedbackIntake
                                                    |-- similar open issue -> add comment
                                                    `-- no similar issue  -> create issue

GitHub release -> signed /webhooks/github request -> Discord release channel
```

Duplicate detection first checks a stable fingerprint embedded in issues created by the bot, then compares significant words in the new summary with the latest 100 open issues. The similarity threshold is deliberately conservative. When uncertain, the bot creates an issue and leaves final duplicate triage to a maintainer.

## Local setup

Requires Node.js 20.19 or newer.

```bash
npm install
cp .env.example .env
npm run test
npm run dev
```

Create the `user-feedback` and `discord` labels in `Wangz-Gamenight`, or change `GITHUB_FEEDBACK_LABELS` to labels that already exist.

### 1. Create the Discord application

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. Add a bot, install it in the Wayne's Game Night server, and give it **View Channels**, **Send Messages**, and **Embed Links** in the release channel.
3. Copy the application ID, public key, bot token, server ID, and release-channel ID into `.env`.
4. Expose the local server temporarily (for example, with a tunnel) and set the application's **Interactions Endpoint URL** to `https://YOUR-HOST/interactions`.
5. Register the guild command:

   ```bash
   npm run register:commands
   ```

Guild commands update quickly, which is useful while the bot is private and under development.

### 2. Create the GitHub credential

Create a fine-grained personal access token restricted to `perrykennethw/Wangz-Gamenight` with repository **Issues: Read and write** permission. Put it in `GITHUB_TOKEN`.

For a longer-lived or multi-repository deployment, replace the token adapter with a GitHub App installation token. The `IssueTracker` seam keeps that migration local to `src/github.ts`.

### 3. Create the GitHub webhook

In `Wangz-Gamenight` repository settings, add a webhook with:

- Payload URL: `https://YOUR-HOST/webhooks/github`
- Content type: `application/json`
- Secret: the same random value as `GITHUB_WEBHOOK_SECRET`
- Events: **Releases** only

The endpoint validates `X-Hub-Signature-256`, ignores other repositories and event types, and returns an error when Discord posting fails so GitHub can retry the delivery.

## Verification

```bash
npm test
npm run typecheck
npm run build
```

`GET /health` returns `{ "ok": true }` without exposing configuration or secret state.

## Cloud Run

The included Dockerfile is compatible with Cloud Run. A representative deployment is:

```bash
gcloud run deploy wangz-game-night-bot \
  --source=. \
  --region=us-central1 \
  --allow-unauthenticated \
  --port=8080 \
  --min=1 \
  --max=1 \
  --no-cpu-throttling \
  --set-secrets=DISCORD_BOT_TOKEN=discord-bot-token:latest,GITHUB_TOKEN=github-token:latest,GITHUB_WEBHOOK_SECRET=github-webhook-secret:latest \
  --set-env-vars=DISCORD_APPLICATION_ID=...,DISCORD_PUBLIC_KEY=...,DISCORD_GUILD_ID=...,DISCORD_RELEASE_CHANNEL_ID=...
```

Store secrets in Secret Manager instead of committing `.env`. `--no-cpu-throttling` matters because the Discord endpoint acknowledges modal submissions immediately and finishes the GitHub work through a follow-up response. `--max=1` also keeps the lightweight in-memory release-delivery guard effective. If this bot grows beyond one instance, move feedback jobs and release idempotency to durable storage or a queue.

## Intentional MVP limits

- Duplicate matching covers the latest 100 open issues and does not use an LLM.
- Attachments are not collected in the first feedback form.
- Release-delivery deduplication is in memory; GitHub's signed delivery retries remain the primary reliability mechanism.
- The bot only accepts interactions from the configured Discord server.
