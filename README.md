# PR Review Bot

An AI-powered code review bot that watches GitHub pull requests and posts
an automated review using Claude.

## How it works

1. GitHub sends a `pull_request` webhook event (opened, synchronize, reopened) to this server.
2. The bot fetches the PR's diff and metadata via the GitHub API.
3. The diff is sent to Claude with a review-focused system prompt.
4. Claude returns structured findings (summary, verdict, per-line comments).
5. The bot posts the review as a comment on the PR.

## Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment
```bash
cp .env.example .env
```
Fill in:
- `GITHUB_TOKEN` — a personal access token (or GitHub App token) with `repo` scope, specifically read on contents/PRs and write on issues (to post comments).
- `GITHUB_WEBHOOK_SECRET` — any random string; you'll enter the same value when creating the webhook on GitHub.
- `ANTHROPIC_API_KEY` — your Anthropic API key.

### 3. Run locally
```bash
npm start
```
The server listens on `http://localhost:3000/webhook`.

To receive real GitHub webhooks locally, tunnel it with something like `ngrok`:
```bash
ngrok http 3000
```

### 4. Register the webhook on GitHub
In your repo: **Settings → Webhooks → Add webhook**
- Payload URL: `https://<your-tunnel-or-server>/webhook`
- Content type: `application/json`
- Secret: same value as `GITHUB_WEBHOOK_SECRET`
- Events: select just **Pull requests**

### 5. Deploy (optional)
```bash
docker build -t pr-review-bot .
docker run -p 3000:3000 --env-file .env pr-review-bot
```
Deploy the container to any host that gives you a public HTTPS URL (Fly.io, Render, Railway, ECS, etc.), then point the GitHub webhook at that URL.

## Customizing the review

Edit `src/reviewer.js`:
- `SYSTEM_PROMPT` controls what the model looks for and how it reports back.
- `formatReviewAsMarkdown` controls how the review is rendered as a GitHub comment.

To post **inline line comments** instead of a single summary comment, swap
`postReviewComment` for `postInlineReview` in `src/server.js` (already implemented in `src/github.js`) — note GitHub requires inline comment lines to correspond to lines actually present in the diff.

## Notes

- Large diffs are truncated to `MAX_DIFF_CHARS` (default 60k characters) to stay within reasonable token limits — tune this for your repo's typical PR size.
- The webhook handler responds `202` immediately and does the review asynchronously, since GitHub expects a fast ack and will retry on timeout otherwise.
- This posts to any PR event by default — you may want to gate it behind a label (e.g. only run when `ai-review` label is added) once you're using it on a live repo, to avoid reviewing every commit on every PR.
