import { loadConfig } from "./config.js";
import { DiscordClient } from "./discord.js";
import { FeedbackIntake } from "./feedback-intake.js";
import { FeedbackNotifier } from "./feedback-notifier.js";
import { GitHubIssueTracker } from "./github.js";
import { createApp } from "./server.js";

const config = loadConfig();
const issueTracker = new GitHubIssueTracker(config.github);
const feedbackIntake = new FeedbackIntake(issueTracker, config.github.feedbackLabels);
const discord = new DiscordClient(config.discord);
const feedbackNotifier = new FeedbackNotifier(issueTracker, discord, [config.discord.guildId]);
const app = createApp({ config, feedbackIntake, feedbackNotifier, discord });

app.listen(config.port, () => {
  console.log(`Wangz Game Night bot listening on port ${config.port}`);
});
