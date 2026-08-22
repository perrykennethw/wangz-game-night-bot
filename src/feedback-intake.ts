import { createHash } from "node:crypto";
import { subscriberMarker } from "./feedback-subscriptions.js";
import type {
  Feedback,
  FeedbackIntakeResult,
  IssueTracker,
  TrackedIssue,
} from "./types.js";

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "for",
  "from",
  "game",
  "i",
  "in",
  "is",
  "it",
  "of",
  "on",
  "the",
  "to",
  "when",
  "with",
]);

const DUPLICATE_THRESHOLD = 0.72;

export function normalizeSummary(value: string): string {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function significantWords(value: string): Set<string> {
  return new Set(
    normalizeSummary(value)
      .split(" ")
      .filter((word) => word.length > 1 && !STOP_WORDS.has(word)),
  );
}

export function summarySimilarity(left: string, right: string): number {
  const normalizedLeft = normalizeSummary(left);
  const normalizedRight = normalizeSummary(right);
  if (!normalizedLeft || !normalizedRight) return 0;
  if (normalizedLeft === normalizedRight) return 1;

  const leftWords = significantWords(left);
  const rightWords = significantWords(right);
  if (leftWords.size < 2 || rightWords.size < 2) return 0;

  const intersection = [...leftWords].filter((word) => rightWords.has(word)).length;
  const union = new Set([...leftWords, ...rightWords]).size;
  const jaccard = intersection / union;
  const containment = intersection / Math.min(leftWords.size, rightWords.size);
  return jaccard * 0.7 + containment * 0.3;
}

export function feedbackFingerprint(summary: string): string {
  return createHash("sha256").update(normalizeSummary(summary)).digest("hex").slice(0, 20);
}

function marker(summary: string): string {
  return `<!-- discord-feedback-fingerprint:${feedbackFingerprint(summary)} -->`;
}

export function findSimilarIssue(
  summary: string,
  issues: TrackedIssue[],
): TrackedIssue | undefined {
  const exactMarker = marker(summary);
  const marked = issues.find((issue) => issue.body?.includes(exactMarker));
  if (marked) return marked;

  return issues
    .map((issue) => ({ issue, score: summarySimilarity(summary, issue.title) }))
    .filter(({ score }) => score >= DUPLICATE_THRESHOLD)
    .sort((left, right) => right.score - left.score)[0]?.issue;
}

function discordLocation(feedback: Feedback): string {
  return `https://discord.com/channels/${feedback.source.guildId}/${feedback.source.channelId}`;
}

function withoutGitHubMentions(value: string): string {
  return value.replace(/@/g, "@\u200b");
}

function issueBody(feedback: Feedback): string {
  return [
    withoutGitHubMentions(feedback.details),
    "",
    "---",
    `**Category:** ${feedback.category}`,
    `**Reported by:** ${withoutGitHubMentions(feedback.reporter.displayName)} (Discord user \`${feedback.reporter.discordUserId}\`)`,
    `**Discord context:** ${discordLocation(feedback)}`,
    "",
    marker(feedback.summary),
    subscriberMarker(feedback),
  ].join("\n");
}

function duplicateComment(feedback: Feedback): string {
  return [
    "A Discord user reported what appears to be the same feedback:",
    "",
    `> ${withoutGitHubMentions(feedback.details).replace(/\n/g, "\n> ")}`,
    "",
    `**Category:** ${feedback.category}`,
    `**Reported by:** ${withoutGitHubMentions(feedback.reporter.displayName)} (Discord user \`${feedback.reporter.discordUserId}\`)`,
    `**Discord context:** ${discordLocation(feedback)}`,
    "",
    subscriberMarker(feedback),
  ].join("\n");
}

export class FeedbackIntake {
  readonly #tracker: IssueTracker;
  readonly #labels: string[];
  #submissionTail: Promise<void> = Promise.resolve();

  constructor(tracker: IssueTracker, labels: string[]) {
    this.#tracker = tracker;
    this.#labels = labels;
  }

  async submit(feedback: Feedback): Promise<FeedbackIntakeResult> {
    const previousSubmission = this.#submissionTail;
    let releaseSubmission!: () => void;
    this.#submissionTail = new Promise<void>((resolve) => {
      releaseSubmission = resolve;
    });

    await previousSubmission;
    try {
      return await this.#submitSerially(feedback);
    } finally {
      releaseSubmission();
    }
  }

  async #submitSerially(feedback: Feedback): Promise<FeedbackIntakeResult> {
    const issues = await this.#tracker.listOpenIssues();
    const existing = findSimilarIssue(feedback.summary, issues);

    if (existing) {
      await this.#tracker.addComment(existing.number, duplicateComment(feedback));
      return { outcome: "matched", issue: existing };
    }

    const issue = await this.#tracker.createIssue({
      title: withoutGitHubMentions(feedback.summary.trim()),
      body: issueBody(feedback),
      labels: this.#labels,
    });
    return { outcome: "created", issue };
  }
}
