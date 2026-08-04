import crypto from "crypto";

/**
 * Verifies the X-Hub-Signature-256 header GitHub sends on every webhook
 * delivery, so we only act on payloads that actually came from GitHub.
 */
export function verifyWebhookSignature(secret) {
  return (req, res, next) => {
    const signature = req.headers["x-hub-signature-256"];
    if (!signature) {
      return res.status(401).send("Missing signature header");
    }

    const expected =
      "sha256=" +
      crypto.createHmac("sha256", secret).update(req.rawBody).digest("hex");

    const sigBuffer = Buffer.from(signature);
    const expBuffer = Buffer.from(expected);

    if (
      sigBuffer.length !== expBuffer.length ||
      !crypto.timingSafeEqual(sigBuffer, expBuffer)
    ) {
      return res.status(401).send("Invalid signature");
    }

    next();
  };
}
