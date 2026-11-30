# Claude Code Heatmap

Miss the old Claude Code home screen that showed every day you used it and your all-time token usage? This mod brings it back as a **Usage** panel that opens beside the chat.

![The Usage panel in dark mode: eight stat tiles above a day-by-day heatmap](assets/overview-dark.png)

<sub>Example data. Your panel shows your own usage.</sub>

- **Overview:** Sessions, Messages, Total tokens, Active days, Current streak, Longest streak, Peak hour and Favorite model, plus a GitHub-style day heatmap (hover a square for that day's message count).
- **Models:** messages and tokens per model, with a bar for each model's share.
- **Ranges:** All, 30d and 7d, and a ↻ button to refresh.
- A fun footnote: how many times *The Little Prince* your token count adds up to.

## More examples

| All time, light mode | Last 30 days |
| --- | --- |
| ![All-time heatmap in light mode](assets/overview-light.png) | ![Last 30 days highlighted, older days faded](assets/30d-light.png) |

The **Models** tab breaks usage down by model:

![The Models tab: messages, tokens and share per model](assets/models-dark.png)

Everything is read from Claude Code's own session logs on your computer (`~/.claude/projects`). Nothing is sent anywhere. Total tokens counts input, output, cache writes and cache reads.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install usage-home --marketplace cadenladov21-cloud/claude-code-heatmap
```

Answer `y` to add the marketplace, then pick a scope (Enter for user scope).

From a shell:

```
claude plugin install usage-home --marketplace cadenladov21-cloud/claude-code-heatmap
```

In the Claude desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `cadenladov21-cloud/claude-code-heatmap`, then **Add plugin**.

## Use

The panel opens by itself when a session starts. If you close it, type `/usage-home` to bring it back.

## Requirements

- macOS or Linux with Python 3 at `/usr/bin/python3` (standard on macOS).
- The first scan of your history takes about a second; later scans reuse a cache at `~/.claude/usage-home-cache.json`.

## Good to know

- Claude Code deletes session logs it hasn't touched in 30 days by default, so older history drops out of the totals. To keep more, add `"cleanupPeriodDays": 365` to `~/.claude/settings.json`.
- Only Claude Code sessions on this machine are counted, not claude.ai chats.

## License

MIT
