import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FeedbackNotifier,
  statusForIssueEvent,
  type FeedbackMessenger,
} from "../src/feedback-notifier.js";
import { subscriberMarker } from "../src/feedback-subscriptions.js";
import type { IssueEvent } from "../src/github.js";
import type {
  Feedback,
  FeedbackIntakeResult,
  FeedbackStatus,
  IssueComment,
  IssueTracker,
  TrackedIssue,
} from "../src/types.js";

const feedback: Feedback = {
  summary: "Score is wrong",
  details: "The score doubled in round one.",
  category: "bug",
  reporter: { discordUserId: "111111111111111111", displayName: "Kenny" },
  source: { guildId: "222222222222222222", channelId: "333333333333333333" },
};

const issue: TrackedIssue = {
  number: 42,
  title: feedback.summary,
  body: subscriberMarker(feedback),
  htmlUrl: "https://github.test/issues/42",
};

class FakeTracker implements IssueTracker {
  comments: IssueComment[] = [];

  async listOpenIssues(): Promise<TrackedIssue[]> {
    return [];
  }

  async createIssue(): Promise<TrackedIssue> {
    return issue;
  }

  async listIssueComments(): Promise<IssueComment[]> {
    return this.comments;
  }

  async addComment(_issueNumber: number, body: string): Promise<void> {
    this.comments.push({ body });
  }
}

class FakeMessenger implements FeedbackMessenger {
  acknowledgements: Array<{ feedback: Feedback; result: FeedbackIntakeResult }> = [];
  updates: Array<{
    channelId: string;
    userIds: string[];
    issue: TrackedIssue;
    status: FeedbackStatus;
    nonce: string;
  }> = [];

  async acknowledgeFeedback(
    acknowledgedFeedback: Feedback,
    result: FeedbackIntakeResult,
  ): Promise<void> {
    this.acknowledgements.push({ feedback: acknowledgedFeedback, result });
  }

  async notifyFeedbackSubscribers(input: {
    channelId: string;
    userIds: string[];
    issue: TrackedIssue;
    status: FeedbackStatus;
    nonce: string;
  }): Promise<void> {
    this.updates.push(input);
  }
}

function issueEvent(overrides: Partial<IssueEvent> = {}): IssueEvent {
  return {
    action: "closed",
    issue: {
      number: issue.number,
      title: issue.title,
      body: issue.body,
      html_url: issue.htmlUrl,
      state_reason: "completed",
    },
    repository: { full_name: "perrykennethw/Wangz-Gamenight" },
    ...overrides,
  };
}

describe("issue notification event mapping", () => {
  it("maps completed closures without calling them released", () => {
    assert.equal(statusForIssueEvent(issueEvent(), "released"), "completed");
  });

  it("maps the configured released label", () => {
    assert.equal(
      statusForIssueEvent(
        issueEvent({ action: "labeled", label: { name: "Released" } }),
        "released",
      ),
      "released",
    );
  });

  it("ignores duplicate and not-planned closures", () => {
    const duplicate = issueEvent({
      issue: { ...issueEvent().issue, state_reason: "duplicate" },
    });
    assert.equal(statusForIssueEvent(duplicate, "released"), undefined);
  });
});

describe("FeedbackNotifier", () => {
  it("posts a public acknowledgement", async () => {
    const tracker = new FakeTracker();
    const messenger = new FakeMessenger();
    const notifier = new FeedbackNotifier(tracker, messenger, [feedback.source.guildId]);
    const result: FeedbackIntakeResult = { outcome: "created", issue };

    await notifier.acknowledge(feedback, result);

    assert.equal(messenger.acknowledgements.length, 1);
  });

  it("notifies allowed subscribers once and records a durable marker", async () => {
    const tracker = new FakeTracker();
    const messenger = new FakeMessenger();
    const notifier = new FeedbackNotifier(tracker, messenger, [feedback.source.guildId]);

    const first = await notifier.notifyIssueStatus(issue, "released");
    const second = await notifier.notifyIssueStatus(issue, "released");

    assert.deepEqual(first, { outcome: "notified", subscriberCount: 1 });
    assert.deepEqual(second, { outcome: "already-notified", subscriberCount: 0 });
    assert.equal(messenger.updates.length, 1);
    assert.deepEqual(messenger.updates[0]?.userIds, [feedback.reporter.discordUserId]);
    assert.match(tracker.comments[0]?.body || "", /wangz-feedback-notified:v1:released/);
  });

  it("does not notify subscriber metadata from an unconfigured server", async () => {
    const tracker = new FakeTracker();
    const messenger = new FakeMessenger();
    const notifier = new FeedbackNotifier(tracker, messenger, ["different-guild"]);

    const result = await notifier.notifyIssueStatus(issue, "completed");

    assert.deepEqual(result, { outcome: "no-subscribers", subscriberCount: 0 });
    assert.equal(messenger.updates.length, 0);
  });
});
