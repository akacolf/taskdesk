# Local callers: the person or an agent?

On a computer (Mac, single-user) and on a single-user server, Taskdesk's API listens on `127.0.0.1:5270`. The `Host`
check and the `x-taskdesk` header stop other websites, not other processes: any process of this machine can call it.
Agents run as the same Unix user as the person, so until this change an agent that used `curl` from its shell instead
of its `api` tool was the person, and every "only the person may" rule (pairing a computer, "without asking", the
WhatsApp allowlist, vault levels, join codes, bug reports, GitHub sign-in, …) did not hold for it.

The rule now: **a request on that port acts as the person only when the process that sent it is the person's own.**
Every other local caller acts as an agent and gets exactly what the `api` tool gets (`server/identity.ts`
`withLocalCaller`, `server/localcaller.ts`).

A shared server (several people) is unchanged: there only `tailscale serve`'s socket names a person, a request that
starts on the server itself acts as nobody (`localRefused`), and agents run as their own Linux users.

## Who is who

The kernel tells which process holds the other end of the TCP connection (Linux: `/proc/net/tcp` and
`/proc/<pid>/fd`; macOS: `lsof`). That process and its ancestors decide, in this order, walking up from the caller:

| Found | Counts as |
| --- | --- |
| a terminal the person opened in the app (their click: the terminal button, a card's Run, a sign-in terminal) | the person |
| this service's own process (the caller was started by Taskdesk: an agent session, a tool, a connector, a scheduled job's gate, a terminal an agent opened) | an agent (of the nearest task in `TASKDESK_TASK`, else of no known task) |
| `TASKDESK_TASK=<a task of this service>` in the environment (every session has it, children inherit it, also across `setsid` and daemons) | that task's agent |
| a Chrome whose `--user-data-dir` is one Taskdesk runs for agents (the server browser, the Mac's Taskdesk Chrome, the re-login Chrome) | an agent, also when the page is Taskdesk's own |
| Linux, the service started by systemd: the caller runs in the service's own cgroup or the browser host's (a double fork leaves the process tree, not the cgroup) | an agent |
| none of these: the desktop app, a browser, the person's own terminal, a launchd job of theirs | the person |
| no process found (another Unix user, it went away, the lookup failed) | an agent (fails closed) |

An agent's request gets the same `Ctx` as the `api` tool in single-user mode: `via` = its task, or `local-agent` when
the task is not known. Every route that refuses agents (`byAgent` in `server/ctx.ts`) refuses it. An agent may not
attach to (type into) a terminal the person opened (`/pty/` in `server/index.ts`).

A `TASKDESK_TASK` of a task this service does not know does not count: that is an agent of the real service trying a
second (test) instance, which it started itself. To that instance it is not an agent (it did not start it).

## Why the process, not a secret

- **A secret in the page or a cookie set on `GET /`:** any local process can `curl` the page or the cookie. Worthless.
- **A secret the desktop app gets through its preload:** the desktop app's main process would have to get it from
  somewhere first: a file, the environment, the Keychain, or the API. Agents run as the same user and can read the same
  file, start the same command and call the same API. It only moves the question to "who may fetch the secret", which
  is this question again.
- **A cookie issued after a checked request:** Electron keeps cookies in a plain SQLite file in the app's folder,
  readable by every process of the user.
- **The peer process** is the one fact an agent cannot fake by reading files: the kernel says which process holds the
  socket, and the tree and environment of that process say who started it. A plain browser on this computer needs
  nothing extra either: its network process is not below the service and carries no task.

## Cost

One lookup per TCP connection, kept for the connection's life (keep-alive, 60 s on this port). On the Mac the
connections that wait at the same moment share one `lsof` and one `ps` (the app opens several at once); on Linux it is
a read of `/proc` for this user's processes only. A lookup that fails is not kept, so the next request tries again.

## Terminals, the kit, scripts

- **Terminals in the app** are the person's when the person opened them (`byPerson` in `server/terminal.ts`): the
  terminal button, a card command the person ran, the sign-in terminals. A terminal an agent opens (the `command`
  action through its `api` tool) is the agent's, and so is everything that runs in it.
- **The kit** (`taskdesk …`) does not call the service's API. Run by the person in their own terminal it would be the
  person; inside an agent's shell, the agent.
- **Scripts** that call the local API: `restart-service.sh`, `doctor-server.sh`, `install-server.sh` and
  `smoke-server.sh` only read or use calls agents may make; `smoke-server.sh` and `design-audit.mjs` start their own
  instance, so their calls are not below it.

## Limits

This makes the API's rules hold for agents. It is not a sandbox: agents run as the same Unix user as the person.

- A same-user process can change Taskdesk's files directly (`~/.taskdesk`, the settings, the launchd plist) and restart
  the service; the API's rules do not cover that. The real boundaries are the ones that need the person's device:
  the Mac guard (Touch ID or the phone), protected connectors, on-request vaults ([security-model.md](security-model.md)).
- On a Mac a process can leave the tree and drop `TASKDESK_TASK` by asking the system to start it: `open -a`, an
  AppleScript to Terminal, `launchctl`, `ssh localhost`, cron. Such a process is then the person. Linux closes the
  double-fork case with the cgroup; `systemd-run --user` or `ssh localhost` still leave it.
- An agent that drives the person's own browser or the desktop app (computer use, `chrome-devtools` on the person's
  Chrome in a private session) clicks as the person. That is the same as a person's click, and is guarded where it
  matters by the approvals above.
- A Claude Code session the person runs by hand in their own terminal (outside Taskdesk) is the person's tool and
  counts as the person.

`TASKDESK_LOCAL_CALLERS=off` in the service's environment brings back the old rule (every local caller is the person),
for an emergency only.
