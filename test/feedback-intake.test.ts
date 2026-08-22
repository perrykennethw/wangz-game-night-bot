import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FeedbackIntake,
  feedbackFingerprint,
  findSimilarIssue,
  summarySimilarity,
} from "../src/feedback-intake.js";
import type { Feedback, IssueComment, IssueTracker, TrackedIssue } from "../src/types.js";

const feedback: Feedback = {
  summary: "Buzzer stays disabled after round",
  details: "After awarding round one, both player buzzers remain gray and cannot be pressed.",
  category: "bug",
  reporter: { discordUserId: "123", displayName: "Kenny" },
  source: { guildId: "456", channelId: "789" },
};

class FakeTracker implements IssueTracker {
  issues: TrackedIssue[] = [];
  created: Array<{ title: string; body: string; labels: string[] }> = [];
  comments: Array<{ issueNumber: number; body: string }> = [];

  async listOpenIssues(): Promise<TrackedIssue[]> {
    return this.issues;
  }

  async createIssue(input: { title: string; body: string; labels: string[] }): Promise<TrackedIssue> {
    this.created.push(input);
    const issue = {
      number: 11 + this.created.length,
      title: input.title,
      body: input.body,
      htmlUrl: `https://github.test/issues/${11 + this.created.length}`,
    };
    this.issues.push(issue);
    return issue;
  }

  async listIssueComments(_issueNumber: number): Promise<IssueComment[]> {
    return this.comments.map((comment) => ({ body: comment.body }));
  }

  async addComment(issueNumber: number, body: string): Promise<void> {
    this.comments.push({ issueNumber, body });
  }
}

describe("summary matching", () => {
  it("recognizes reordered, closely matching summaries", () => {
    assert.ok(summarySimilarity("Buzzer stays disabled after round", "After round the buzzer stays disabled") >= 0.72);
  });

  it("does not match unrelated feedback", () => {
    assert.ok(summarySimilarity("Buzzer stays disabled after round", "Add a trivia game mode") < 0.72);
  });

  it("prefers a fingerprint marker over title wording", () => {
    const fingerprint = feedbackFingerprint(feedback.summary);
    const issue = {
      number: 2,
      title: "Player controls stop working",
      body: `Details\n<!-- discord-feedback-fingerprint:${fingerprint} -->`,
      htmlUrl: "https://github.test/issues/2",
    };
    assert.equal(findSimilarIssue(feedback.summary, [issue]), issue);
  });
});

describe("FeedbackIntake", () => {
  it("creates a labeled issue with reporter context when no match exists", async () => {
    const tracker = new FakeTracker();
    const intake = new FeedbackIntake(tracker, ["user-feedback", "discord"]);

    const result = await intake.submit(feedback);

    assert.equal(result.outcome, "created");
    assert.equal(tracker.created.length, 1);
    assert.deepEqual(tracker.created[0]?.labels, ["user-feedback", "discord"]);
    assert.match(tracker.created[0]?.body || "", /Discord user `123`/);
    assert.match(tracker.created[0]?.body || "", /discord-feedback-fingerprint/);
    assert.match(tracker.created[0]?.body || "", /wangz-feedback-subscriber/);
  });

  it("comments on an existing issue instead of creating a duplicate", async () => {
    const tracker = new FakeTracker();
    tracker.issues = [
      {
        number: 7,
        title: "After round the buzzer stays disabled",
        body: null,
        htmlUrl: "https://github.test/issues/7",
      },
    ];
    const intake = new FeedbackIntake(tracker, ["user-feedback"]);

    const result = await intake.submit(feedback);

    assert.equal(result.outcome, "matched");
    assert.equal(tracker.created.length, 0);
    assert.equal(tracker.comments[0]?.issueNumber, 7);
    assert.match(tracker.comments[0]?.body || "", /both player buzzers remain gray/);
    assert.match(tracker.comments[0]?.body || "", /wangz-feedback-subscriber/);
  });

  it("serializes concurrent submissions so they cannot create duplicate issues", async () => {
    const tracker = new FakeTracker();
    const intake = new FeedbackIntake(tracker, ["user-feedback"]);

    const [first, second] = await Promise.all([intake.submit(feedback), intake.submit(feedback)]);

    assert.equal(first.outcome, "created");
    assert.equal(second.outcome, "matched");
    assert.equal(tracker.created.length, 1);
    assert.equal(tracker.comments.length, 1);
  });

  it("neutralizes GitHub mentions in user-controlled text", async () => {
    const tracker = new FakeTracker();
    const intake = new FeedbackIntake(tracker, ["user-feedback"]);

    await intake.submit({
      ...feedback,
      summary: "Notify @maintainers about score issue",
      details: "Please ask @everyone to verify this score.",
      reporter: { ...feedback.reporter, displayName: "@Kenny" },
    });

    assert.equal(tracker.created[0]?.title.includes("@maintainers"), false);
    assert.equal(tracker.created[0]?.body.includes("@everyone"), false);
    assert.equal(tracker.created[0]?.body.includes("@Kenny"), false);
  });
});
