import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { feedbackFromInteraction, feedbackModalResponse } from "../src/discord.js";

describe("Discord feedback form", () => {
  it("uses current label-wrapped modal components", () => {
    const response = feedbackModalResponse() as {
      type: number;
      data: { components: Array<{ type: number; component: { custom_id: string } }> };
    };
    assert.equal(response.type, 9);
    assert.deepEqual(response.data.components.map((item) => item.type), [18, 18, 18]);
    assert.deepEqual(response.data.components.map((item) => item.component.custom_id), [
      "summary",
      "details",
      "category",
    ]);
  });

  it("parses label-wrapped modal submission values", () => {
    const feedback = feedbackFromInteraction({
      type: 5,
      token: "interaction-token",
      guild_id: "guild",
      channel_id: "channel",
      member: { nick: "Kenny", user: { id: "user", username: "kenneth" } },
      data: {
        custom_id: "feedback:create",
        components: [
          { type: 18, component: { type: 4, custom_id: "summary", value: "Score is wrong" } },
          { type: 18, component: { type: 4, custom_id: "details", value: "The score doubles in round one." } },
          { type: 18, component: { type: 3, custom_id: "category", values: ["bug"] } as never },
        ],
      },
    });

    assert.equal(feedback.summary, "Score is wrong");
    assert.equal(feedback.category, "bug");
    assert.equal(feedback.reporter.displayName, "Kenny");
  });
});
