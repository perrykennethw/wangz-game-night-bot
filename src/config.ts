import "dotenv/config";

export interface Config {
  port: number;
  discord: {
    applicationId: string;
    publicKey: string;
    botToken: string;
    guildId: string;
    releaseChannelId: string;
  };
  github: {
    token: string;
    owner: string;
    repo: string;
    feedbackLabels: string[];
    releasedLabel: string;
    webhookSecret: string;
  };
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function port(): number {
  const raw = process.env.PORT?.trim() || "8080";
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65_535) {
    throw new Error(`PORT must be a valid port number; received ${raw}`);
  }
  return value;
}

export function loadConfig(): Config {
  return {
    port: port(),
    discord: {
      applicationId: required("DISCORD_APPLICATION_ID"),
      publicKey: required("DISCORD_PUBLIC_KEY"),
      botToken: required("DISCORD_BOT_TOKEN"),
      guildId: required("DISCORD_GUILD_ID"),
      releaseChannelId: required("DISCORD_RELEASE_CHANNEL_ID"),
    },
    github: {
      token: required("GITHUB_TOKEN"),
      owner: process.env.GITHUB_OWNER?.trim() || "perrykennethw",
      repo: process.env.GITHUB_REPO?.trim() || "Wangz-Gamenight",
      feedbackLabels: (process.env.GITHUB_FEEDBACK_LABELS || "user-feedback,discord")
        .split(",")
        .map((label) => label.trim())
        .filter(Boolean),
      releasedLabel: process.env.GITHUB_RELEASED_LABEL?.trim() || "released",
      webhookSecret: required("GITHUB_WEBHOOK_SECRET"),
    },
  };
}
