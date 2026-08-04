import { getPullRequestDiff, getPullRequestMeta, postReviewComment } from "./github.js";
import { formatReviewAsMarkdown } from "./format.js";

/**
 * Tool definitions passed to the model. The model decides which of these
 * to call, in what order, and with what input — this file does not decide
 * that for it.
 */
export function buildTools() {
  return [
    {
      name: "get_pr_diff",
      description:
        "Fetch the unified diff for the pull request currently under review. Large diffs are truncated automatically.",
      input_schema: { type: "object", properties: {}, required: [] },
    },
    {
      name: "get_pr_metadata",
      description:
        "Fetch the PR's title, description, base/head branch names, and author. Useful for understanding intent before reading the diff.",
      input_schema: { type: "object", properties: {}, required: [] },
    },
    {
      name: "post_review_comment",
      description:
        "Post your finished review as a comment on the PR. Call this exactly once, only after you've gathered enough context to give a real review. This is the only way your review reaches the PR.",
      input_schema: {
        type: "object",
        properties: {
          verdict: {
            type: "string",
            enum: ["approve", "comment", "request_changes"],
            description: "Overall verdict for the PR.",
          },
          summary: {
            type: "string",
            description: "2-3 sentence overall assessment.",
          },
          findings: {
            type: "array",
            description: "Specific, actionable findings. Omit file/line if you can't map a finding to one.",
            items: {
              type: "object",
              properties: {
                file: { type: "string" },
                line: { type: "number" },
                severity: { type: "string", enum: ["blocking", "suggestion", "nitpick"] },
                comment: { type: "string" },
              },
              required: ["severity", "comment"],
            },
          },
        },
        required: ["verdict", "summary"],
      },
    },
  ];
}

/**
 * Creates a dispatch function bound to a specific PR. This is the harness's
 * tool-execution layer: it takes whatever the model asked to call, runs the
 * real GitHub API side effect, and returns a result the model can read.
 */
export function createToolDispatcher({ octokit, owner, repo, pull_number, maxDiffChars, log = () => {} }) {
  return async function dispatch(toolName, input) {
    switch (toolName) {
      case "get_pr_diff": {
        const diff = await getPullRequestDiff(octokit, { owner, repo, pull_number });
        if (!diff || diff.trim().length === 0) {
          return { diff: null, empty: true };
        }
        const truncated =
          diff.length > maxDiffChars ? diff.slice(0, maxDiffChars) + "\n\n[... diff truncated for length ...]" : diff;
        return { diff: truncated };
      }

      case "get_pr_metadata": {
        return await getPullRequestMeta(octokit, { owner, repo, pull_number });
      }

      case "post_review_comment": {
        const body = formatReviewAsMarkdown(input);
        await postReviewComment(octokit, { owner, repo, issue_number: pull_number, body });
        log(`Posted review comment (verdict: ${input.verdict})`);
        return { posted: true };
      }

      default:
        throw new Error(`Unknown tool: ${toolName}`);
    }
  };
}
