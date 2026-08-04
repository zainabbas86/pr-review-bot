import "dotenv/config";
import express from "express";
import { verifyWebhookSignature } from "./verifyWebhook.js";
import { createGithubClient, getPullRequestDiff } from "./github.js";
import { createToolDispatcher } from "./tools.js";
import { runAgenticReview } from "./reviewer.js";

const {
  GITHUB_TOKEN,
  GITHUB_WEBHOOK_SECRET,
  ANTHROPIC_API_KEY,
  CLAUDE_MODEL = "claude-sonnet-4-6",
  PORT = 3000,
  MAX_DIFF_CHARS = 60000,
  MAX_AGENT_ITERATIONS = 6,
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

  const log = (msg) => console.log(`[PR #${pull_number}] ${msg}`);

  const diff = await getPullRequestDiff(octokit, { owner, repo, pull_number }).catch(() => null);
  if (!diff || diff.trim().length === 0) {
    log(`Empty diff, skipping review`);
    return;
  }

  log(`Starting agentic review (action: ${payload.action})`);

  const dispatch = createToolDispatcher({
    octokit,
    owner,
    repo,
    pull_number,
    maxDiffChars: Number(MAX_DIFF_CHARS),
    log,
  });

  try {
    const result = await runAgenticReview({
      apiKey: ANTHROPIC_API_KEY,
      model: CLAUDE_MODEL,
      dispatch,
      maxIterations: Number(MAX_AGENT_ITERATIONS),
      log,
    });

    if (!result.posted) {
      log(`No review posted — reason: ${result.reason}`);
    }
  } catch (err) {
    log(`Review failed — ${err.message}`);
    console.error(err);
  }
});

app.get("/health", (req, res) => res.json({ status: "ok" }));

app.listen(PORT, () => {
  console.log(`PR review bot listening on port ${PORT}`);
});
