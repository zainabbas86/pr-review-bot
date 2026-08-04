import Anthropic from "@anthropic-ai/sdk";
import { buildTools } from "./tools.js";

const SYSTEM_PROMPT = `You are a senior engineer performing an autonomous pull request code review.

You have tools to investigate the PR yourself:
- get_pr_metadata: title, description, branches, author — useful for understanding intent
- get_pr_diff: the unified diff — call this when you're ready to actually review code
- post_review_comment: posts your finished review. Call this exactly once, when done investigating. This is the ONLY way your review reaches the PR — a plain text response does not get posted anywhere.

You decide the order and whether metadata is needed at all. Do not call get_pr_diff more than twice.

When reviewing the diff, look for: bugs, logic errors, edge cases, security issues, missing error handling, and missing or inadequate tests. Skip purely stylistic nits a linter would catch. Be concise in your findings — skip praise and filler. If the PR looks fine, say so briefly and give an "approve" verdict.

You must end by calling post_review_comment.`;

/**
 * Runs the agentic loop: call the model, execute whatever tool(s) it
 * requests, feed the results back, repeat until it posts a review or we
 * hit the iteration cap. The model — not this function — decides what
 * context it needs and when it's done.
 */
export async function runAgenticReview({ apiKey, model, dispatch, maxIterations = 6, log = () => {} }) {
  const client = new Anthropic({ apiKey });
  const tools = buildTools();

  let messages = [
    {
      role: "user",
      content:
        "Please review this pull request. Use the available tools to investigate, then post your review.",
    },
  ];

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    log(`Iteration ${iteration}: calling model`);

    const response = await client.messages.create({
      model,
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      tools,
      messages,
    });

    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      log(`Model stopped without using a tool (stop_reason: ${response.stop_reason}). No review posted.`);
      return { posted: false, reason: "model_did_not_call_tool", iterations: iteration };
    }

    const toolUseBlocks = response.content.filter((b) => b.type === "tool_use");
    const toolResults = [];
    let posted = false;

    for (const block of toolUseBlocks) {
      log(`Model called tool: ${block.name} ${JSON.stringify(block.input)}`);

      let result;
      try {
        result = await dispatch(block.name, block.input);
      } catch (err) {
        log(`Tool ${block.name} failed: ${err.message}`);
        result = { error: err.message };
      }

      if (block.name === "post_review_comment") {
        if (result.error) {
          throw new Error(`post_review_comment failed: ${result.error}`);
        }
        posted = true;
      }

      toolResults.push({
        type: "tool_result",
        tool_use_id: block.id,
        content: JSON.stringify(result),
      });
    }

    messages.push({ role: "user", content: toolResults });

    if (posted) {
      log(`Review posted after ${iteration} iteration(s).`);
      return { posted: true, iterations: iteration };
    }
  }

  log(`Hit max iterations (${maxIterations}) without a posted review.`);
  return { posted: false, reason: "max_iterations_reached", iterations: maxIterations };
}
