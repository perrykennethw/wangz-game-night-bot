import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { verifyGitHubSignature } from "../src/github.js";

describe("GitHub webhook signatures", () => {
  it("accepts a valid SHA-256 signature", () => {
    const body = Buffer.from('{"action":"published"}');
    const secret = "test-secret";
    const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    assert.equal(verifyGitHubSignature(body, signature, secret), true);
  });

  it("rejects a mismatched signature", () => {
    assert.equal(verifyGitHubSignature(Buffer.from("payload"), `sha256=${"0".repeat(64)}`, "secret"), false);
  });
});
