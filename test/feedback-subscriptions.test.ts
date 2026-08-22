import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractFeedbackSubscribers,
  notificationMarker,
  subscriberMarker,
  wasNotificationSent,
} from "../src/feedback-subscriptions.js";
import type { Feedback } from "../src/types.js";

const feedback: Feedback = {
  summary: "Score is wrong",
  details: "The score doubled in round one.",
  category: "bug",
  reporter: { discordUserId: "111111111111111111", displayName: "Kenny" },
  source: { guildId: "222222222222222222", channelId: "333333333333333333" },
};

describe("feedback subscription metadata", () => {
  it("round-trips subscriber metadata through a hidden marker", () => {
    assert.deepEqual(extractFeedbackSubscribers([subscriberMarker(feedback)]), [
      {
        guildId: feedback.source.guildId,
        channelId: feedback.source.channelId,
        userId: feedback.reporter.discordUserId,
      },
    ]);
  });

  it("reads legacy metadata and deduplicates it against a new marker", () => {
    const legacy = [
      `**Reported by:** Kenny (Discord user \`${feedback.reporter.discordUserId}\`)`,
      `**Discord context:** https://discord.com/channels/${feedback.source.guildId}/${feedback.source.channelId}`,
      subscriberMarker(feedback),
    ].join("\n");

    assert.equal(extractFeedbackSubscribers([legacy]).length, 1);
  });

  it("detects durable notification markers", () => {
    assert.equal(wasNotificationSent([notificationMarker("released")], "released"), true);
    assert.equal(wasNotificationSent([notificationMarker("released")], "completed"), false);
  });
});
