import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { describe, it } from "node:test";
import { verifyDiscordRequest } from "../src/discord-signature.js";

function signedRequest() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const body = Buffer.from('{"type":1}');
  const timestamp = "1787419200";
  const signature = sign(
    null,
    Buffer.concat([Buffer.from(timestamp), body]),
    privateKey,
  ).toString("hex");
  const publicKeyDer = publicKey.export({ format: "der", type: "spki" });

  return {
    body,
    timestamp,
    signature,
    publicKey: publicKeyDer.subarray(-32).toString("hex"),
  };
}

describe("Discord request signature verification", () => {
  it("accepts a correctly signed request", async () => {
    const request = signedRequest();

    assert.equal(
      await verifyDiscordRequest(
        request.body,
        request.signature,
        request.timestamp,
        request.publicKey,
      ),
      true,
    );
  });

  it("rejects Discord's invalid-signature probe", async () => {
    const request = signedRequest();
    const alteredSignature = `${request.signature.slice(0, -2)}00`;

    assert.equal(
      await verifyDiscordRequest(
        request.body,
        alteredSignature,
        request.timestamp,
        request.publicKey,
      ),
      false,
    );
  });

  it("rejects missing signature headers", async () => {
    const request = signedRequest();

    assert.equal(
      await verifyDiscordRequest(request.body, undefined, undefined, request.publicKey),
      false,
    );
  });
});
