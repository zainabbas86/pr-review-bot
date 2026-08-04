import { Octokit } from "@octokit/rest";

export function createGithubClient(token) {
  return new Octokit({ auth: token });
}

/**
 * Fetches the unified diff for a PR.
 */
export async function getPullRequestDiff(octokit, { owner, repo, pull_number }) {
  const { data } = await octokit.pulls.get({
    owner,
    repo,
    pull_number,
    mediaType: { format: "diff" },
  });
  // When format is "diff", Octokit returns the raw diff string as `data`.
  return data;
}

/**
 * Fetches basic PR metadata (title, description, base/head branches).
 */
export async function getPullRequestMeta(octokit, { owner, repo, pull_number }) {
  const { data } = await octokit.pulls.get({ owner, repo, pull_number });
  return {
    title: data.title,
    body: data.body,
    base: data.base.ref,
    head: data.head.ref,
    author: data.user.login,
  };
}

/**
 * Posts a single summary comment on the PR (simplest, most reliable option).
 */
export async function postReviewComment(octokit, { owner, repo, issue_number, body }) {
  return octokit.issues.createComment({
    owner,
    repo,
    issue_number,
    body,
  });
}

/**
 * Optional: posts a full "review" with inline comments on specific lines.
 * inlineComments: [{ path, line, body }]
 */
export async function postInlineReview(octokit, { owner, repo, pull_number, body, inlineComments }) {
  return octokit.pulls.createReview({
    owner,
    repo,
    pull_number,
    body,
    event: "COMMENT",
    comments: inlineComments.map((c) => ({
      path: c.path,
      line: c.line,
      body: c.body,
    })),
  });
}
