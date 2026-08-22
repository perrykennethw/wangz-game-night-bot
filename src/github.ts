import { createHmac, timingSafeEqual } from "node:crypto";
import type { IssueComment, IssueTracker, TrackedIssue } from "./types.js";

interface GitHubIssueResponse {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  pull_request?: unknown;
}

export interface ReleaseEvent {
  action: string;
  release: {
    id: number;
    name: string | null;
    tag_name: string;
    body: string | null;
    html_url: string;
    draft: boolean;
    prerelease: boolean;
    published_at: string | null;
  };
  repository: {
    full_name: string;
  };
}

export interface IssueEvent {
  action: string;
  issue: {
    number: number;
    title: string;
    body: string | null;
    html_url: string;
    state_reason: string | null;
  };
  label?: {
    name: string;
  } | null;
  repository: {
    full_name: string;
  };
}

export function trackedIssueFromEvent(event: IssueEvent): TrackedIssue {
  return {
    number: event.issue.number,
    title: event.issue.title,
    body: event.issue.body,
    htmlUrl: event.issue.html_url,
  };
}

function trackedIssue(issue: GitHubIssueResponse): TrackedIssue {
  return {
    number: issue.number,
    title: issue.title,
    body: issue.body,
    htmlUrl: issue.html_url,
  };
}

export class GitHubIssueTracker implements IssueTracker {
  readonly #token: string;
  readonly #owner: string;
  readonly #repo: string;

  constructor(options: { token: string; owner: string; repo: string }) {
    this.#token = options.token;
    this.#owner = options.owner;
    this.#repo = options.repo;
  }

  async #request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`https://api.github.com${path}`, {
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.#token}`,
        "Content-Type": "application/json",
        "User-Agent": "wangz-game-night-bot",
        "X-GitHub-Api-Version": "2022-11-28",
        ...init?.headers,
      },
    });

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      throw new Error(`GitHub request failed (${response.status}): ${detail}`);
    }

    return (await response.json()) as T;
  }

  async listOpenIssues(): Promise<TrackedIssue[]> {
    const issues = await this.#request<GitHubIssueResponse[]>(
      `/repos/${encodeURIComponent(this.#owner)}/${encodeURIComponent(this.#repo)}/issues?state=open&sort=updated&direction=desc&per_page=100`,
    );
    return issues.filter((issue) => !issue.pull_request).map(trackedIssue);
  }

  async createIssue(input: {
    title: string;
    body: string;
    labels: string[];
  }): Promise<TrackedIssue> {
    const issue = await this.#request<GitHubIssueResponse>(
      `/repos/${encodeURIComponent(this.#owner)}/${encodeURIComponent(this.#repo)}/issues`,
      { method: "POST", body: JSON.stringify(input) },
    );
    return trackedIssue(issue);
  }

  async addComment(issueNumber: number, body: string): Promise<void> {
    await this.#request(
      `/repos/${encodeURIComponent(this.#owner)}/${encodeURIComponent(this.#repo)}/issues/${issueNumber}/comments`,
      { method: "POST", body: JSON.stringify({ body }) },
    );
  }

  async listIssueComments(issueNumber: number): Promise<IssueComment[]> {
    return this.#request<IssueComment[]>(
      `/repos/${encodeURIComponent(this.#owner)}/${encodeURIComponent(this.#repo)}/issues/${issueNumber}/comments?per_page=100&sort=created&direction=desc`,
    );
  }
}

export function verifyGitHubSignature(
  body: Buffer,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature?.startsWith("sha256=")) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const receivedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return (
    receivedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(receivedBuffer, expectedBuffer)
  );
}
