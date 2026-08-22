export type FeedbackCategory = "bug" | "idea" | "other";

export interface Feedback {
  summary: string;
  details: string;
  category: FeedbackCategory;
  reporter: {
    discordUserId: string;
    displayName: string;
  };
  source: {
    guildId: string;
    channelId: string;
  };
}

export interface TrackedIssue {
  number: number;
  title: string;
  body: string | null;
  htmlUrl: string;
}

export interface IssueComment {
  body: string | null;
}

export interface IssueTracker {
  listOpenIssues(): Promise<TrackedIssue[]>;
  createIssue(input: {
    title: string;
    body: string;
    labels: string[];
  }): Promise<TrackedIssue>;
  listIssueComments(issueNumber: number): Promise<IssueComment[]>;
  addComment(issueNumber: number, body: string): Promise<void>;
}

export type FeedbackStatus = "completed" | "released";

export type FeedbackIntakeResult =
  | { outcome: "created"; issue: TrackedIssue }
  | { outcome: "matched"; issue: TrackedIssue };
