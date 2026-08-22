import { loadConfig } from "./config.js";
import { DiscordClient } from "./discord.js";
import { FeedbackIntake } from "./feedback-intake.js";
import { GitHubIssueTracker } from "./github.js";
import { createApp } from "./server.js";

const config = loadConfig();
const issueTracker = new GitHubIssueTracker(config.github);
const feedbackIntake = new FeedbackIntake(issueTracker, config.github.feedbackLabels);
const discord = new DiscordClient(config.discord);
const app = createApp({ config, feedbackIntake, discord });

app.listen(config.port, () => {
  console.log(`Wayne's Game Night bot listening on port ${config.port}`);
});
