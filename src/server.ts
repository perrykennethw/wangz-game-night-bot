import express from "express";
import type { Config } from "./config.js";
import {
  DiscordClient,
  EPHEMERAL,
  feedbackFromInteraction,
  feedbackModalResponse,
  InteractionResponseType,
  InteractionType,
  type DiscordInteraction,
} from "./discord.js";
import { verifyDiscordRequest } from "./discord-signature.js";
import type { FeedbackIntake } from "./feedback-intake.js";
import {
  type FeedbackNotifier,
  statusForIssueEvent,
} from "./feedback-notifier.js";
import {
  trackedIssueFromEvent,
  verifyGitHubSignature,
  type IssueEvent,
  type ReleaseEvent,
} from "./github.js";

function header(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function jsonBody<T>(body: unknown): T {
  if (!Buffer.isBuffer(body)) throw new Error("Expected a raw request body.");
  return JSON.parse(body.toString("utf8")) as T;
}

function ephemeral(content: string): Record<string, unknown> {
  return {
    type: InteractionResponseType.ChannelMessage,
    data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } },
  };
}

class ReleaseDeliveryTracker {
  readonly #announcedReleaseIds = new Set<number>();
  readonly #inFlight = new Map<number, Promise<void>>();

  async announceOnce(releaseId: number, announce: () => Promise<void>): Promise<boolean> {
    if (this.#announcedReleaseIds.has(releaseId)) return false;

    const pending = this.#inFlight.get(releaseId);
    if (pending) {
      await pending;
      return false;
    }

    const work = announce();
    this.#inFlight.set(releaseId, work);
    try {
      await work;
      this.#mark(releaseId);
      return true;
    } finally {
      this.#inFlight.delete(releaseId);
    }
  }

  #mark(releaseId: number): void {
    this.#announcedReleaseIds.add(releaseId);
    if (this.#announcedReleaseIds.size > 1_000) {
      const oldest = this.#announcedReleaseIds.values().next().value;
      if (oldest !== undefined) this.#announcedReleaseIds.delete(oldest);
    }
  }
}

export function createApp(options: {
  config: Config;
  feedbackIntake: FeedbackIntake;
  feedbackNotifier: FeedbackNotifier;
  discord: DiscordClient;
}) {
  const { config, feedbackIntake, feedbackNotifier, discord } = options;
  const app = express();
  const releases = new ReleaseDeliveryTracker();

  app.get("/health", (_request, response) => {
    response.json({ ok: true });
  });

  app.post("/interactions", express.raw({ type: "application/json", limit: "1mb" }), async (request, response) => {
    const signature = header(request.headers["x-signature-ed25519"]);
    const timestamp = header(request.headers["x-signature-timestamp"]);
    const body = request.body as Buffer;

    if (!(await verifyDiscordRequest(body, signature, timestamp, config.discord.publicKey))) {
      response.status(401).send("Invalid Discord signature");
      return;
    }

    let interaction: DiscordInteraction;
    try {
      interaction = jsonBody<DiscordInteraction>(body);
    } catch {
      response.status(400).send("Invalid JSON");
      return;
    }

    if (interaction.type === InteractionType.Ping) {
      response.json({ type: InteractionResponseType.Pong });
      return;
    }

    if (interaction.guild_id !== config.discord.guildId) {
      response.json(ephemeral("This bot only accepts feedback from the Wangz Game Night server."));
      return;
    }

    if (
      interaction.type === InteractionType.ApplicationCommand &&
      interaction.data?.name === "feedback"
    ) {
      response.json(feedbackModalResponse());
      return;
    }

    if (
      interaction.type === InteractionType.ModalSubmit &&
      interaction.data?.custom_id === "feedback:create"
    ) {
      let feedback;
      try {
        feedback = feedbackFromInteraction(interaction);
      } catch (error) {
        const message = error instanceof Error ? error.message : "The feedback form was invalid.";
        response.json(ephemeral(message));
        return;
      }

      response.json({
        type: InteractionResponseType.DeferredChannelMessage,
        data: { flags: EPHEMERAL },
      });

      void feedbackIntake
        .submit(feedback)
        .then(async (result) => {
          await discord.finishFeedback(interaction.token, result);
          try {
            await feedbackNotifier.acknowledge(feedback, result);
          } catch (acknowledgementError) {
            console.error("Public feedback acknowledgement failed", acknowledgementError);
          }
        })
        .catch(async (error: unknown) => {
          console.error("Feedback submission failed", error);
          try {
            await discord.failFeedback(interaction.token);
          } catch (followupError) {
            console.error("Discord failure response failed", followupError);
          }
        });
      return;
    }

    response.json(ephemeral("I don't recognize that interaction."));
  });

  app.post("/webhooks/github", express.raw({ type: "application/json", limit: "2mb" }), async (request, response) => {
    const body = request.body as Buffer;
    const signature = header(request.headers["x-hub-signature-256"]);
    if (!verifyGitHubSignature(body, signature, config.github.webhookSecret)) {
      response.status(401).send("Invalid GitHub signature");
      return;
    }

    const eventName = header(request.headers["x-github-event"]);
    const expectedRepository = `${config.github.owner}/${config.github.repo}`.toLowerCase();

    if (eventName === "issues") {
      let event: IssueEvent;
      try {
        event = jsonBody<IssueEvent>(body);
      } catch {
        response.status(400).send("Invalid JSON");
        return;
      }
      const status = statusForIssueEvent(event, config.github.releasedLabel);
      if (
        !status ||
        event.repository.full_name.toLowerCase() !== expectedRepository
      ) {
        response.status(204).end();
        return;
      }

      try {
        await feedbackNotifier.notifyIssueStatus(trackedIssueFromEvent(event), status);
        response.status(204).end();
      } catch (error) {
        console.error("Feedback status notification failed", error);
        response.status(502).send("Discord notification failed; GitHub may retry this delivery.");
      }
      return;
    }

    if (eventName === "release") {
      let event: ReleaseEvent;
      try {
        event = jsonBody<ReleaseEvent>(body);
      } catch {
        response.status(400).send("Invalid JSON");
        return;
      }
      const isPublishAction = event.action === "published" || event.action === "created";
      if (
        !isPublishAction ||
        event.release.draft ||
        !event.release.published_at ||
        event.repository.full_name.toLowerCase() !== expectedRepository
      ) {
        response.status(204).end();
        return;
      }

      try {
        await releases.announceOnce(event.release.id, () => discord.announceRelease(event));
        response.status(204).end();
      } catch (error) {
        console.error("Release announcement failed", error);
        response.status(502).send("Discord announcement failed; GitHub may retry this delivery.");
      }
      return;
    }

    if (eventName !== "issues" && eventName !== "release") {
      response.status(204).end();
      return;
    }
  });

  return app;
}
