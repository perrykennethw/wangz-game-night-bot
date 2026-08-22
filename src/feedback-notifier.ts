import { createHash } from "node:crypto";
import {
  extractFeedbackSubscribers,
  notificationMarker,
  wasNotificationSent,
} from "./feedback-subscriptions.js";
import type { IssueEvent } from "./github.js";
import type {
  Feedback,
  FeedbackIntakeResult,
  FeedbackStatus,
  IssueTracker,
  TrackedIssue,
} from "./types.js";

export interface FeedbackMessenger {
  acknowledgeFeedback(feedback: Feedback, result: FeedbackIntakeResult): Promise<void>;
  notifyFeedbackSubscribers(input: {
    channelId: string;
    userIds: string[];
    issue: TrackedIssue;
    status: FeedbackStatus;
    nonce: string;
  }): Promise<void>;
}

export type NotificationResult =
  | { outcome: "notified"; subscriberCount: number }
  | { outcome: "already-notified"; subscriberCount: 0 }
  | { outcome: "no-subscribers"; subscriberCount: 0 };

function notificationNonce(
  issueNumber: number,
  status: FeedbackStatus,
  channelId: string,
): string {
  return createHash("sha256")
    .update(`wangz:${issueNumber}:${status}:${channelId}`)
    .digest("hex")
    .slice(0, 25);
}

export function statusForIssueEvent(
  event: IssueEvent,
  releasedLabel: string,
): FeedbackStatus | undefined {
  if (event.action === "closed" && event.issue.state_reason === "completed") {
    return "completed";
  }
  if (
    event.action === "labeled" &&
    event.label?.name.toLowerCase() === releasedLabel.toLowerCase()
  ) {
    return "released";
  }
  return undefined;
}

export class FeedbackNotifier {
  readonly #tracker: IssueTracker;
  readonly #messenger: FeedbackMessenger;
  readonly #allowedGuildIds: Set<string>;

  constructor(
    tracker: IssueTracker,
    messenger: FeedbackMessenger,
    allowedGuildIds: string[],
  ) {
    this.#tracker = tracker;
    this.#messenger = messenger;
    this.#allowedGuildIds = new Set(allowedGuildIds);
  }

  acknowledge(feedback: Feedback, result: FeedbackIntakeResult): Promise<void> {
    return this.#messenger.acknowledgeFeedback(feedback, result);
  }

  async notifyIssueStatus(
    issue: TrackedIssue,
    status: FeedbackStatus,
  ): Promise<NotificationResult> {
    const comments = await this.#tracker.listIssueComments(issue.number);
    const contents = [issue.body, ...comments.map((comment) => comment.body)];

    if (wasNotificationSent(contents, status)) {
      return { outcome: "already-notified", subscriberCount: 0 };
    }

    const subscribers = extractFeedbackSubscribers(contents).filter((subscriber) =>
      this.#allowedGuildIds.has(subscriber.guildId),
    );
    if (subscribers.length === 0) {
      return { outcome: "no-subscribers", subscriberCount: 0 };
    }

    const usersByChannel = new Map<string, Set<string>>();
    for (const subscriber of subscribers) {
      const users = usersByChannel.get(subscriber.channelId) || new Set<string>();
      users.add(subscriber.userId);
      usersByChannel.set(subscriber.channelId, users);
    }

    await Promise.all(
      [...usersByChannel].map(([channelId, users]) =>
        this.#messenger.notifyFeedbackSubscribers({
          channelId,
          userIds: [...users],
          issue,
          status,
          nonce: notificationNonce(issue.number, status, channelId),
        }),
      ),
    );

    await this.#tracker.addComment(
      issue.number,
      [
        `Discord notification sent to ${subscribers.length} feedback reporter${subscribers.length === 1 ? "" : "s"}.`,
        "",
        notificationMarker(status),
      ].join("\n"),
    );
    return { outcome: "notified", subscriberCount: subscribers.length };
  }
}
