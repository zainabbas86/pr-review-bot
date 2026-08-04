# PR Review Bot

An agentic LLM harness that watches GitHub pull requests and posts an
automated code review using Claude. Claude itself decides which tools to
call and when — checking PR metadata, fetching the diff, and posting the
final review — rather than following a fixed, pre-scripted sequence.

## How it works

1. GitHub sends a `pull_request` webhook event (opened, synchronize, reopened) to this server.
2. The harness starts an agentic loop and hands Claude three tools: `get_pr_metadata`, `get_pr_diff`, and `post_review_comment`.
3. Claude decides what to call and in what order — it might check metadata first, go straight to the diff, or re-fetch something — then calls `post_review_comment` when it's ready.
4. Each tool call is executed against the real GitHub API and the result is fed back to Claude.
5. The loop ends once Claude posts its review, or after a hard iteration cap (safety rail against runaway loops).

## Harness architecture

This project is a genuine **agentic AI harness**: the model, not the code,
decides which actions to take and when it has enough context to stop. The
pieces map like this:

| Harness component | File | Role |
|---|---|---|
| Orchestrator / agent loop | `src/reviewer.js` (`runAgenticReview`) | Repeatedly calls the model, executes whatever tool(s) it requests, feeds results back, and stops when the model posts a review or hits the iteration cap |
| Tool schemas | `src/tools.js` (`buildTools`) | Defines the tools Claude can choose to call: `get_pr_metadata`, `get_pr_diff`, `post_review_comment` |
| Tool dispatcher | `src/tools.js` (`createToolDispatcher`) | Executes whichever tool the model calls against the real GitHub API and returns the result |
| GitHub API layer | `src/github.js` | Thin wrappers around Octokit — fetch diff, fetch metadata, post comment/review |
| Model instructions | `src/reviewer.js` (`SYSTEM_PROMPT`) | Defines the model's role, available tools, and stopping condition |
| Trust boundary | `src/verifyWebhook.js` | Verifies incoming webhook events before anything reaches the model or tools |
| Output formatting | `src/format.js` | Renders the model's structured review as a GitHub-flavored markdown comment |
| Webhook entry point | `src/server.js` | Triggers a fresh agentic loop per qualifying PR event |

Unlike a single-pass pipeline (fetch → one model call → post), this harness
gives Claude the tools and lets it drive: it may call `get_pr_metadata`
zero or one times, `get_pr_diff` once or twice, and always finishes with
exactly one `post_review_comment` call — enforced by a max-iteration safety
rail (`MAX_AGENT_ITERATIONS`, default 6) rather than a fixed step count.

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
- `MAX_AGENT_ITERATIONS` — optional, caps how many model↔tool round trips the loop can take per PR (default 6).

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

- `src/reviewer.js` (`SYSTEM_PROMPT`) — controls the model's role, review criteria, and what tools it's told about.
- `src/tools.js` (`buildTools`) — controls which tools exist and their schemas; add a new tool here (and a case in `createToolDispatcher`) to give the model more capabilities, e.g. reading specific files in the repo for broader context.
- `src/format.js` — controls how the model's structured review is rendered as a GitHub comment.

To post **inline line comments** instead of a single summary comment, add
a `post_inline_review` tool in `tools.js` that calls `postInlineReview`
from `src/github.js` (already implemented) — note GitHub requires inline
comment lines to correspond to lines actually present in the diff.

## Notes

- Large diffs are truncated to `MAX_DIFF_CHARS` (default 60k characters) before being handed to the model — tune this for your repo's typical PR size.
- The webhook handler responds `202` immediately and runs the agentic loop asynchronously, since GitHub expects a fast ack and will retry on timeout otherwise.
- Because the model drives tool selection, behavior is non-deterministic between runs — log output (`[PR #N] ...`) shows exactly which tools were called and in what order, which matters more here than in a fixed pipeline.
- This posts to any PR event by default — you may want to gate it behind a label (e.g. only run when `ai-review` label is added) once you're using it on a live repo, to avoid reviewing every commit on every PR.
