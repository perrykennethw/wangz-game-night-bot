import { loadConfig } from "../src/config.js";

const config = loadConfig();
const url = `https://discord.com/api/v10/applications/${config.discord.applicationId}/guilds/${config.discord.guildId}/commands`;

const response = await fetch(url, {
  method: "POST",
  headers: {
    Authorization: `Bot ${config.discord.botToken}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    name: "feedback",
    description: "Send feedback about Wayne's Game Night",
    type: 1,
    dm_permission: false,
  }),
});

if (!response.ok) {
  throw new Error(`Command registration failed (${response.status}): ${await response.text()}`);
}

const command = (await response.json()) as { id: string; name: string };
console.log(`Registered /${command.name} (${command.id})`);
