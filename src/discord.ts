import type {
  Feedback,
  FeedbackCategory,
  FeedbackIntakeResult,
  FeedbackStatus,
  TrackedIssue,
} from "./types.js";
import type { ReleaseEvent } from "./github.js";

export const InteractionType = {
  Ping: 1,
  ApplicationCommand: 2,
  ModalSubmit: 5,
} as const;

export const InteractionResponseType = {
  Pong: 1,
  ChannelMessage: 4,
  DeferredChannelMessage: 5,
  Modal: 9,
} as const;

export const EPHEMERAL = 64;

interface ModalComponent {
  type?: number;
  custom_id?: string;
  value?: string;
  component?: ModalComponent;
  components?: ModalComponent[];
}

export interface DiscordInteraction {
  type: number;
  token: string;
  guild_id?: string;
  channel_id?: string;
  member?: {
    nick?: string | null;
    user?: { id: string; username: string; global_name?: string | null };
  };
  user?: { id: string; username: string; global_name?: string | null };
  data?: {
    name?: string;
    custom_id?: string;
    components?: ModalComponent[];
  };
}

function label(
  labelText: string,
  component: Record<string, unknown>,
  description?: string,
): Record<string, unknown> {
  return {
    type: 18,
    label: labelText,
    ...(description ? { description } : {}),
    component,
  };
}

export function feedbackModalResponse(): Record<string, unknown> {
  return {
    type: InteractionResponseType.Modal,
    data: {
      custom_id: "feedback:create",
      title: "Share game-night feedback",
      components: [
        label("Short summary", {
          type: 4,
          custom_id: "summary",
          style: 1,
          min_length: 5,
          max_length: 100,
          placeholder: "The buzzer stays disabled after a round",
          required: true,
        }),
        label(
          "What happened—or what should change?",
          {
            type: 4,
            custom_id: "details",
            style: 2,
            min_length: 10,
            max_length: 2000,
            placeholder: "Tell us what you expected, what happened, and how to reproduce it.",
            required: true,
          },
          "Specific steps and device/browser details are especially helpful.",
        ),
        label("Feedback type", {
          type: 3,
          custom_id: "category",
          min_values: 1,
          max_values: 1,
          options: [
            { label: "Bug", value: "bug", description: "Something did not work as expected" },
            { label: "Idea", value: "idea", description: "A feature or improvement request" },
            { label: "Other", value: "other", description: "Anything else worth sharing" },
          ],
        }),
      ],
    },
  };
}

function flattenComponents(components: ModalComponent[]): ModalComponent[] {
  return components.flatMap((item) => [
    item,
    ...(item.component ? flattenComponents([item.component]) : []),
    ...(item.components ? flattenComponents(item.components) : []),
  ]);
}

function componentValue(
  components: ModalComponent[],
  customId: string,
): string | undefined {
  const component = flattenComponents(components).find((item) => item.custom_id === customId);
  if (typeof component?.value === "string") return component.value;
  const values = (component as ModalComponent & { values?: unknown })?.values;
  return Array.isArray(values) && typeof values[0] === "string" ? values[0] : undefined;
}

export function feedbackFromInteraction(interaction: DiscordInteraction): Feedback {
  const components = interaction.data?.components || [];
  const summary = componentValue(components, "summary")?.trim();
  const details = componentValue(components, "details")?.trim();
  const category = componentValue(components, "category") as FeedbackCategory | undefined;
  const user = interaction.member?.user || interaction.user;

  if (!summary || !details || !["bug", "idea", "other"].includes(category || "")) {
    throw new Error("The feedback form was incomplete.");
  }
  if (!user || !interaction.guild_id || !interaction.channel_id) {
    throw new Error("Feedback must be submitted from the configured Discord server.");
  }

  return {
    summary,
    details,
    category: category as FeedbackCategory,
    reporter: {
      discordUserId: user.id,
      displayName: interaction.member?.nick || user.global_name || user.username,
    },
    source: {
      guildId: interaction.guild_id,
      channelId: interaction.channel_id,
    },
  };
}

function responseText(result: FeedbackIntakeResult): string {
  if (result.outcome === "matched") {
    return `Thanks—this looks related to an existing report. I added your details to [issue #${result.issue.number}](${result.issue.htmlUrl}).`;
  }
  return `Thanks—your feedback is now [issue #${result.issue.number}](${result.issue.htmlUrl}).`;
}

export class DiscordClient {
  readonly #applicationId: string;
  readonly #botToken: string;
  readonly #releaseChannelId: string;

  constructor(options: {
    applicationId: string;
    botToken: string;
    releaseChannelId: string;
  }) {
    this.#applicationId = options.applicationId;
    this.#botToken = options.botToken;
    this.#releaseChannelId = options.releaseChannelId;
  }

  async #request(path: string, init: RequestInit, botAuth = true): Promise<void> {
    const response = await fetch(`https://discord.com/api/v10${path}`, {
      ...init,
      headers: {
        ...(botAuth ? { Authorization: `Bot ${this.#botToken}` } : {}),
        "Content-Type": "application/json",
        ...init.headers,
      },
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      throw new Error(`Discord request failed (${response.status}): ${detail}`);
    }
  }

  async finishFeedback(token: string, result: FeedbackIntakeResult): Promise<void> {
    await this.#request(`/webhooks/${this.#applicationId}/${token}/messages/@original`, {
      method: "PATCH",
      body: JSON.stringify({
        content: responseText(result),
        allowed_mentions: { parse: [] },
      }),
    }, false);
  }

  async failFeedback(token: string): Promise<void> {
    await this.#request(`/webhooks/${this.#applicationId}/${token}/messages/@original`, {
      method: "PATCH",
      body: JSON.stringify({
        content: "I couldn't save that feedback just now. Please try again in a moment.",
        allowed_mentions: { parse: [] },
      }),
    }, false);
  }

  async acknowledgeFeedback(
    feedback: Feedback,
    result: FeedbackIntakeResult,
  ): Promise<void> {
    const issue = result.issue;
    const action = result.outcome === "created" ? "is now tracked as" : "was added to";
    await this.#request(`/channels/${feedback.source.channelId}/messages`, {
      method: "POST",
      body: JSON.stringify({
        content: `<@${feedback.reporter.discordUserId}> Thanks for the feedback! It ${action} [issue #${issue.number}](${issue.htmlUrl}).`,
        allowed_mentions: { users: [feedback.reporter.discordUserId] },
      }),
    });
  }

  async notifyFeedbackSubscribers(input: {
    channelId: string;
    userIds: string[];
    issue: TrackedIssue;
    status: FeedbackStatus;
    nonce: string;
  }): Promise<void> {
    const mentions = input.userIds.map((userId) => `<@${userId}>`).join(" ");
    const update =
      input.status === "released"
        ? `The fix for [issue #${input.issue.number}](${input.issue.htmlUrl}) is now live.`
        : `Your feedback in [issue #${input.issue.number}](${input.issue.htmlUrl}) has been marked complete.`;
    await this.#request(`/channels/${input.channelId}/messages`, {
      method: "POST",
      body: JSON.stringify({
        content: `${mentions} Good news—${update} Thanks for helping improve Wangz Game Night!`,
        allowed_mentions: { users: input.userIds },
        nonce: input.nonce,
        enforce_nonce: true,
      }),
    });
  }

  async announceRelease(event: ReleaseEvent): Promise<void> {
    const release = event.release;
    const title = release.name?.trim() || release.tag_name;
    const notes = release.body?.trim() || "A new version of Wangz Game Night is available.";
    await this.#request(`/channels/${this.#releaseChannelId}/messages`, {
      method: "POST",
      body: JSON.stringify({
        embeds: [
          {
            title: `🎉 ${title}`.slice(0, 256),
            url: release.html_url,
            description: notes.slice(0, 4000),
            color: release.prerelease ? 0xf0b232 : 0x57f287,
            footer: { text: release.prerelease ? "Pre-release" : "New release" },
            timestamp: release.published_at || undefined,
          },
        ],
        allowed_mentions: { parse: [] },
      }),
    });
  }
}
