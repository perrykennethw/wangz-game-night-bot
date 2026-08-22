import type { Feedback, FeedbackStatus } from "./types.js";

export interface FeedbackSubscriber {
  guildId: string;
  channelId: string;
  userId: string;
}

interface EncodedSubscriber {
  g: string;
  c: string;
  u: string;
}

const SNOWFLAKE = /^\d{1,25}$/;

function validSubscriber(value: unknown): value is EncodedSubscriber {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<EncodedSubscriber>;
  return (
    typeof candidate.g === "string" &&
    typeof candidate.c === "string" &&
    typeof candidate.u === "string" &&
    SNOWFLAKE.test(candidate.g) &&
    SNOWFLAKE.test(candidate.c) &&
    SNOWFLAKE.test(candidate.u)
  );
}

export function subscriberMarker(feedback: Feedback): string {
  const payload: EncodedSubscriber = {
    g: feedback.source.guildId,
    c: feedback.source.channelId,
    u: feedback.reporter.discordUserId,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `<!-- wangz-feedback-subscriber:v1:${encoded} -->`;
}

function encodedSubscribers(content: string): FeedbackSubscriber[] {
  const subscribers: FeedbackSubscriber[] = [];
  const pattern = /<!-- wangz-feedback-subscriber:v1:([A-Za-z0-9_-]+) -->/g;

  for (const match of content.matchAll(pattern)) {
    try {
      const parsed = JSON.parse(Buffer.from(match[1] || "", "base64url").toString("utf8"));
      if (validSubscriber(parsed)) {
        subscribers.push({ guildId: parsed.g, channelId: parsed.c, userId: parsed.u });
      }
    } catch {
      // Ignore malformed issue metadata rather than failing a signed webhook delivery.
    }
  }
  return subscribers;
}

function legacySubscriber(content: string): FeedbackSubscriber | undefined {
  const user = content.match(/Discord user `([0-9]+)`/i)?.[1];
  const context = content.match(/discord\.com\/channels\/([0-9]+)\/([0-9]+)/i);
  if (!user || !context?.[1] || !context[2]) return undefined;
  return { guildId: context[1], channelId: context[2], userId: user };
}

export function extractFeedbackSubscribers(
  contents: Array<string | null>,
): FeedbackSubscriber[] {
  const unique = new Map<string, FeedbackSubscriber>();

  for (const content of contents) {
    if (!content) continue;
    const subscribers = encodedSubscribers(content);
    const legacy = legacySubscriber(content);
    if (legacy) subscribers.push(legacy);

    for (const subscriber of subscribers) {
      unique.set(
        `${subscriber.guildId}:${subscriber.channelId}:${subscriber.userId}`,
        subscriber,
      );
    }
  }

  return [...unique.values()];
}

export function notificationMarker(status: FeedbackStatus): string {
  return `<!-- wangz-feedback-notified:v1:${status} -->`;
}

export function wasNotificationSent(
  contents: Array<string | null>,
  status: FeedbackStatus,
): boolean {
  const marker = notificationMarker(status);
  return contents.some((content) => content?.includes(marker));
}
