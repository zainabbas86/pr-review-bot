import "dotenv/config";
import express from "express";
import { verifyWebhookSignature } from "./verifyWebhook.js";
import { createGithubClient, getPullRequestDiff, getPullRequestMeta, postReviewComment } from "./github.js";
import { reviewDiff, formatReviewAsMarkdown } from "./reviewer.js";

const {
  GITHUB_TOKEN,
  GITHUB_WEBHOOK_SECRET,
  ANTHROPIC_API_KEY,
  CLAUDE_MODEL = "claude-sonnet-4-6",
  PORT = 3000,
  MAX_DIFF_CHARS = 60000,
} = process.env;

for (const [name, val] of Object.entries({ GITHUB_TOKEN, GITHUB_WEBHOOK_SECRET, ANTHROPIC_API_KEY })) {
  if (!val) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
}

const app = express();

// Capture raw body for signature verification, then parse as JSON.
app.use(
  express.json({
    verify: (req, res, buf) => {
      req.rawBody = buf;
    },
  })
);

const octokit = createGithubClient(GITHUB_TOKEN);

const TRIGGER_ACTIONS = new Set(["opened", "synchronize", "reopened"]);

app.post("/webhook", verifyWebhookSignature(GITHUB_WEBHOOK_SECRET), async (req, res) => {
  const event = req.headers["x-github-event"];
  const payload = req.body;

  // Ack immediately; GitHub expects a fast response and will retry on timeout.
  res.status(202).send("Accepted");

  if (event !== "pull_request" || !TRIGGER_ACTIONS.has(payload.action)) {
    return;
  }

  const owner = payload.repository.owner.login;
  const repo = payload.repository.name;
  const pull_number = payload.pull_request.number;

  console.log(`Reviewing PR #${pull_number} on ${owner}/${repo} (action: ${payload.action})`);

  try {
    const [diff, meta] = await Promise.all([
      getPullRequestDiff(octokit, { owner, repo, pull_number }),
      getPullRequestMeta(octokit, { owner, repo, pull_number }),
    ]);

    if (!diff || diff.trim().length === 0) {
      console.log(`PR #${pull_number}: empty diff, skipping`);
      return;
    }

    const review = await reviewDiff({
      apiKey: ANTHROPIC_API_KEY,
      model: CLAUDE_MODEL,
      diff,
      prTitle: meta.title,
      prBody: meta.body,
      maxDiffChars: Number(MAX_DIFF_CHARS),
    });

    const commentBody = formatReviewAsMarkdown(review);

    await postReviewComment(octokit, {
      owner,
      repo,
      issue_number: pull_number,
      body: commentBody,
    });

    console.log(`PR #${pull_number}: posted review (verdict: ${review.verdict})`);
  } catch (err) {
    console.error(`PR #${pull_number}: review failed —`, err);
  }
});

app.get("/health", (req, res) => res.json({ status: "ok" }));

app.listen(PORT, () => {
  console.log(`PR review bot listening on port ${PORT}`);
});
