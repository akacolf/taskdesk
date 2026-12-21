[← README](../README.md)

# Coordinator (optional)

One Claude Code session acts as the coordinator: it plans, hands every piece of work to parallel subagents, watches and checks them, and reports. You follow along on a small local status page and can hand the whole thing to a new session (or another account) at any time through a handoff file.

```bash
taskdesk setup --coordinator
```

Then, in a session: `/subagents` (or "work in coordinator mode") and describe the goal.

## What setup does

1. **Skill.** Links `coordinator/skills/subagents` into `~/.claude/skills/subagents`, the same way profile skills are linked, so `git pull` updates it. If you already have your own `~/.claude/skills/subagents` (a folder or a link elsewhere), setup moves it to `~/.config/taskdesk/backups/skills/subagents-<time>` first, so Claude Code never sees two. `--no-coordinator` puts it back.
2. **State folder.** `~/.config/taskdesk/coordinator/` with `STATUS.json` (and later `HANDOFF.md`). Another folder: `--coordinator-dir <path>`.
3. **Status page.** A LaunchAgent (`com.taskdesk.kit.dashboard`, log `~/Library/Logs/taskdesk-dashboard.log`) serves the page at **http://status.localhost:5250**, on 127.0.0.1 only. Another port: `--coordinator-port <n>`. If the port is taken by another program, setup says so and leaves the page off.
4. **Writing style.** Plain by default. `--ste` makes the coordinator write to you in ASD-STE100 Simplified Technical English (short active sentences, one idea each); `--no-ste` switches back.

`taskdesk doctor` shows the state in its `Coordinator:` line. Setup is safe to repeat; the options are remembered.

## What the skill does

- **Delegates everything.** It never edits files or runs builds itself; it sends independent tasks as one wave of up to 10 subagents, one writer per file, one builder at a time, and checks every result before it believes it.
- **Keeps agents apart.** Each brief names a unique scratch-file prefix, its own ports, databases and worktree, and forbids killing processes by name (only by the PID the agent started). Parallel agents once overwrote each other's logs and stopped another session's server that way.
- **Watches for silent stops.** Agents can stop without a report. The coordinator runs `taskdesk agents` before status updates and relaunches stopped ones.
- **Reviews sensitive changes.** Anything touching sign-in, permissions, secrets, payments, data deletion or outside input gets an independent read-only review agent before the merge.
- **Merges cleanly.** Between merges it waits for that PR's CI only and checks the main branch once at the end; it retargets stacked PRs before their base branch goes, and keeps task documents (`TASKS.md`, a decisions log) current if the project has them.
- **Nothing left running.** Every brief makes the agent record the PIDs, ports, containers, databases and worktrees it starts, stop them itself and end its report with `Left running: none` (or a list with reasons). After every agent the coordinator checks that line and runs `taskdesk leftovers`, and cleans up the orphaned items ([Leftovers](leftovers.md)). The `leftovers-reminder` hook reminds it at most every 30 minutes.
- **No loose ends.** After each merge round it lists open PRs, PRs closed without merge, stray branches and worktrees, and issues that an integration closed although work remains.
- **Status.** It keeps the status page current and answers "status?" with exactly one table: ✓ | PR | What | State | Where to check.
- **Partner check.** Every 30 minutes it looks for new Slack messages from your team partner and works them in; silent when nothing is new ([below](#partner-check)).
- **Handoff.** Before big steps and when the usage limit is near it writes `HANDOFF.md` (see below). At the grace notice or at 98% usage it refreshes the handoff file first, finishes only the current step and then asks you to click the switch dialog. It never switches the account itself.

The project's own `CLAUDE.md` and your instructions win over the skill.

## The status page

One calm page: what waits for you, what is ready to check, what is in progress, what comes next; notes and the handoff link small at the bottom. Empty sections are hidden. It refreshes every 15 seconds without flicker, follows the system's light or dark mode, works on a phone and needs no internet. With `repos` set, items with a PR number show a small CI dot and the page lists the PRs merged in the last 24 hours (via the GitHub CLI, `gh`).

Sessions change it with `taskdesk status`, never by editing JSON:

```bash
taskdesk status add progress "Fix login redirect" --pr 42 --where "worktree ~/src/app-wt-login"
taskdesk status move progress login check      # ready for you to check
taskdesk status add waiting "Approve the release" --note "all checks green"
taskdesk status done check 1
taskdesk status set repos owner/name
taskdesk status                                 # print it
```

For long coordinator sessions see [Token budget](token-budget.md): earlier compaction, a status snapshot before each one, and a fresh session (`taskdesk handoff --brief`) at natural boundaries; the coordinator starts it by itself only with `taskdesk setup --rotate` (opt-in per person, off by default).

With the `team` profile, the `status-reminder` hook nudges the coordinator when the page is more than 10 minutes old while work is in progress, or still shows a merged or closed PR as in progress ([Profiles › Hooks](profiles.md#hooks)).

Sections: `waiting`, `check`, `progress`, `next`, `notes`. Items are picked by number or by a piece of their title. Every change sets `updatedAt` and `updatedBy` (`--by <session name>`, default `coordinator`). Parallel writers wait for each other (lock file), so agents can update it too.

### STATUS.json

```json
{
  "updatedAt": "2026-11-15T10:00:00Z",
  "updatedBy": "coordinator",
  "title": "My project",
  "waitingForYou": [{ "title": "Approve the release PR", "pr": 12, "note": "all checks green" }],
  "checkNow": [{ "title": "New sign-in screen", "pr": 11, "where": "http://localhost:3000/login" }],
  "inProgress": [{ "title": "Fix login redirect", "pr": 14, "where": "worktree ~/src/app-wt-login", "since": "2026-11-15T09:40:00Z" }],
  "nextUp": ["Release notes"],
  "notes": ["Staging is green at abc1234"],
  "handoff": "/Users/you/.config/taskdesk/coordinator/HANDOFF.md",
  "repos": ["owner/name"],
  "links": [{ "title": "Staging", "url": "https://staging.example.com" }]
}
```

| Key | Meaning |
|---|---|
| `updatedAt`, `updatedBy` | When and by which session; the page shows "Updated 3 min ago by …" and turns amber after 2 hours |
| `title` | Page title (default "Status") |
| `waitingForYou` | Decisions or actions only you can take; shown first and highlighted |
| `checkNow` | Work that is ready for you to look at |
| `inProgress` | Running work; `since` is shown as a relative time |
| `nextUp` | The next steps, in order |
| `notes` | Small notes at the bottom |
| `handoff` | Absolute path of the handoff file; the page links it (only files named `HANDOFF*.md` are served) |
| `repos` | GitHub repos (`owner/name`, up to 5) for CI dots and "Merged today"; the first is the default for `pr` |
| `links` | Optional links in the footer |

An item is a string or an object with `title` and optional `note`, `where` (text or URL), `url` (makes the title a link), `pr` (number), `repo` (overrides `repos[0]`) and `since`. No secrets in this file: it is plain text on your Mac.

## Handoff to a new session

A usage limit or an account switch can end the coordinator in the middle of a task. The skill keeps a handoff file so a new session can take over:

```bash
taskdesk status handoff
```

creates `HANDOFF.md` in the state folder from [`coordinator/HANDOFF.template.md`](../coordinator/HANDOFF.template.md) (goal and approvals in your words, done, running now, next steps, rules to keep, open questions, log) and links it on the page. Pass a path to keep it elsewhere (the name must start with `HANDOFF` and end in `.md`). The coordinator refreshes it before big steps and when the limit is near. In the new session, the whole prompt is:

```text
continue from ~/.config/taskdesk/coordinator/HANDOFF.md
```

### Near the limit

With [`taskdesk setup --usage`](accounts.md#early-warning-at-98-optional) the terminal status line records the 5-hour and weekly usage. `taskdesk status` then prints a `Usage:` line, the page shows it in the footer, and at 98% (`--usage-threshold n`) both show "Usage 98% of the 5-hour limit: switch account" under *Waiting for you*. That item comes from `~/.config/taskdesk/usage.json` and is never written to `STATUS.json`, so it goes away by itself after the switch or the reset. At the same moment the watcher shows the switch dialog.

In the terminal the usage comes from the status line. In the desktop app, which never runs the status line, the coordinator reads it with its `get_usage` tool at the start of each turn and after each merge or agent notification and passes it on with `taskdesk usage report` (see [accounts](accounts.md#early-warning-at-98-optional)); the watcher then shows the app's switch dialog.

The coordinator reads the usage with `taskdesk status` (or the output of `usage report`). At that item, or at the grace notice ("Usage limit reached; a short grace allowance remains"), it refreshes the handoff file, finishes only the current step and tells you to click the dialog. It never switches the account itself. Then continue in a new session with the prompt above.

## Partner check

Two people who work together (Alice and Bob) each run a coordinator. Each one watches the other's Slack messages, so a question or a task does not wait until its owner looks:

- Alice's coordinator checks Bob's messages, Bob's coordinator checks Alice's.
- At the start of every coordinator session the skill creates a recurring session job (`CronCreate`, default `7,37 * * * *`). Session jobs expire after 7 days or with the session, so the skill checks `CronList` and creates it again when it is gone.
- Each run reads only Slack: the DM with the partner including thread replies, and a search for the partner's messages in all channels since the last check. GitHub comments and PRs are left out on purpose; you see those anyway.
- Nothing new: the coordinator says nothing (no status report, no tokens spent on it).
- Something new: one short table for you. Factual questions it can answer from the work it knows get one Slack message per topic, in your own Slack style from your instructions. Decisions that are yours are only reported (and go under "Waiting for you"), never answered. Tasks go into the workflow: agents, `TASKS.md`, the handoff file, a memory note. If your own rules say to ask before writing to the partner, it drafts the answer and asks.

It uses the Slack connector the kit registered (`slack` or `slack-<account>`, e.g. `slack-acme`); the tool names follow it (`mcp__slack-acme__…`).

### Set your partner

Put a `partner` into your personal profile (it holds ids, no secrets):

```json
{ "partner": { "name": "Bob", "slackUser": "U00000001", "slackDm": "D00000001", "everyMinutes": 30 } }
```

| Key | Meaning |
|---|---|
| `name` | How the coordinator calls your partner |
| `slackUser` | Your partner's Slack user id (profile → ⋯ → Copy member ID) |
| `slackDm` | The channel id of your DM with them (open the DM → channel name → bottom of the dialog); the same id from both sides |
| `everyMinutes` | Interval, default 30; a divisor of 60 or whole hours that divide a day |

Alice's profile names Bob, Bob's names Alice. Personal profiles usually live in a private profile folder ([Profiles](profiles.md#private-profile-folders)); a profile only counts when it is active (`taskdesk setup --profile team,alice`).

Per Mac, without a profile (wins over the profiles, kept like the other choices):

```bash
taskdesk setup --partner-name Bob --partner-slack U00000001 --partner-dm D00000001 --partner-interval 30
taskdesk setup --no-partner-check     # off on this Mac; --partner-check turns it on again
```

`taskdesk doctor` shows it in its `Partner:` line, `taskdesk status` in one line. `taskdesk partner` prints what a check needs (partner, Slack connector, cron expression, the window since the last check, the job prompt); `taskdesk partner seen --at <time>` records a finished check in `partner-check.json` in the state folder. The first check looks back 24 hours, later ones never more than 7 days.

## Silent stops: `taskdesk agents`

```console
$ taskdesk agents
! a3f19c02   58m  Search filters for the inbox    STOPPED without a report
… a71be4d9   now  Fix login redirect              running
✓ ac05e8b1    6m  Translate settings page         done
```

It reads the subagent transcripts of the current session (`~/.claude/projects/<project>/<session>/subagents/`): `!` stopped (the transcript ends with an interruption marker such as `[Request interrupted by user]`), `?` no activity for 15 minutes (`--minutes`), `…` running, `✓` done. Finished agents older than 3 hours are left out unless `--all`. Outside a session: `--session <id>`.

## Turn it off

```bash
taskdesk setup --no-coordinator
```

Stops the page, removes its LaunchAgent, unlinks the skill and brings back your own earlier `subagents` skill if setup had moved it aside. The state folder stays; delete it by hand if you want.
