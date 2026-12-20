// The brief of the task that connects one service for the person (GET /api/connectors/prompt, the phone apps'
// Connect a service, and the web's Connect when a key, an own OAuth app or an account is needed): the agent does every
// step it can itself (the server browser, the person's saved logins), so the person does as little as possible.
// Moved here from web/connectorCatalog.ts so the server builds it from the catalog (connectorpicks.ts), not a fixed list.
import type { Pick } from "./connectorpicks.ts";

/**
 * Google: the open connector (workspace-mcp) needs a Google OAuth client, and a self-hosted install ships none
 * (kit/docs/connectors.md "Google": Google's terms keep Dreamshift's own clients out of this repository; only Dreamshift
 * Cloud servers have them). So the brief tries every way without a new Google Cloud project first, in this order:
 * which account; a client already here (the key store, or Dreamshift Cloud's); on a person's own computer Claude's own
 * Gmail/Calendar/Drive connectors (a shared server's Claude accounts are setup tokens everyone shares, which carry no
 * one's claude.ai connectors); and only then a card that says why a project is needed and what it takes, the project
 * itself only after a yes.
 */
function googleSteps({
  shared,
  signIn,
}: {
  shared: boolean;
  signIn: (n: string) => string;
}): string[] {
  const add = `\`taskdesk add google --account <short name> --email <address>\`, then sign it in: ${signIn("<the connector's name>")} Only a step only I can do goes on a card.`;
  const kit =
    'the kit is two folders up from `readlink -f "$(command -v taskdesk)"`';
  return [
    "Ask me on a card which Google account to connect (offer the addresses you know from my saved logins), unless only one fits.",
    `Use a Google OAuth client that is already here: \`taskdesk secret list --all\` names GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET (someone of the team made one; never print a value), or this is a Dreamshift Cloud server and \`/etc/taskdesk/oauth/google.json\` has a \`desktop\` client (the kit takes it by itself). Then ${add}`,
    ...(!shared
      ? [
          `No client here: on this computer of mine, offer Claude's own Gmail, Google Calendar and Google Drive connectors on a card, when Claude Code here is signed in with my claude.ai login (\`claude auth status\`; an API key or a long-lived setup token does not count). They need no Google Cloud project: I turn them on at claude.ai › Settings › Connectors and Claude sessions here get them by themselves (\`claude mcp list\` shows them as "claude.ai Gmail" and so on). Say on the card that they reach only Claude sessions, not Codex, Antigravity or other models, and have fewer tools than the open connector (no archive, labels or filters in Gmail). On my pick, wait until I turned them on, then check them.`,
        ]
      : []),
    `Only when none of these fits${shared ? "" : " (or I want the open connector after all)"}: put up one card that says why a Google Cloud project is needed (Google gives no OAuth client without one, and this install has none yet) and what it takes (about 10 minutes in the Google Cloud console under my Google account: a project, the APIs, the consent screen published, a Desktop client; one client serves the whole team), with No as an option. Never start a project on your own. Only on my yes: make it yourself in ${shared ? "the server browser" : "the browser"} (sign in with \`login_fill\` where you can), following the kit's docs/connectors.md, section "Google" (${kit}). Import its JSON with \`taskdesk secret import <file>\` (never print it), delete the file, \`taskdesk apply\`, then ${add}`,
  ];
}

/**
 * The prompt of the task that connects one service for the person: a key, an OAuth app of their own or an account
 * (`byAgent`), a failed in-place sign-in, or every Connect on a computer on its own. The agent does every step it
 * can itself (the server browser, the person's saved logins), so the person does as little as possible.
 * `shared`: a shared server (Dreamshift's own sign-in and its redirect), else a computer on its own (the kit's).
 */
export function connectPrompt(
  e: Pick,
  {
    shared = false,
    failed,
    name: existing,
  }: { shared?: boolean; failed?: string; name?: string } = {},
): string {
  // `existing`: a connector of this service that is there already (a retry after its sign-in failed, slack-2): the
  // brief finishes that one and never adds the service a second time.
  const name = existing ?? e.id;
  const there = `\`${name}\` is added already (\`taskdesk list\`): never add it again`;
  // On a shared server Dreamshift's own sign-in (its link comes back to the server); on a computer on its own the kit's,
  // which comes back to localhost.
  const kitSignIn = (n: string, browser: string) =>
    `\`taskdesk gateway login ${n} --start\` gives the link (JSON, \`url\`); open it in ${browser} and sign in; the browser then ends on a http://localhost:53682/callback… page that does not load: pass that whole address to \`taskdesk gateway login --finish '<address>'\`.`;
  const signIn = (n: string) =>
    shared
      ? `\`api\` POST /api/logins/login with {"name": "${n}"} gives the link; open it in the server browser and finish it with \`login_fill\`.`
      : kitSignIn(n, "Chrome");
  const redirectStep = shared
    ? `the address from \`api\` GET /api/logins/redirect?name=${name}`
    : "`http://localhost:53682/callback`";
  const steps =
    e.how === "none"
      ? [
          existing
            ? `${there}. Nothing to sign in to: \`taskdesk apply\`.`
            : `\`taskdesk add ${e.add} --name ${name}\`. Nothing to sign in to.`,
        ]
      : e.how === "key"
        ? [
            existing
              ? `${there}; \`taskdesk list --json\` names the key it waits for.`
              : `\`taskdesk add ${e.add} --name ${name}\`. It names the key it waits for.`,
            `Get that key yourself: open the service's API key page in the server browser, sign in with \`login_fill\` (a "Sign in with Google" button, then \`login_fill\` on Google's page), create a key named "Dreamshift" with the least rights the connector needs.`,
            "Put it straight into the key store, never into a message to me, a file or a log: pipe it into `taskdesk secret set <NAME> --stdin` without printing it. Then `taskdesk apply`.",
            "Only when the service blocks you (no saved login, 2FA on my phone, a paid plan): ask me on a card for exactly that one step, or for the key through a command card with `taskdesk secret set <NAME>` and `secret: true`.",
          ]
        : e.how === "app"
          ? [
              `${e.title} does not let apps register themselves, so the sign-in needs an OAuth app of my own. Create it yourself in ${e.title}'s developer console in the server browser (sign in with \`login_fill\`): name "Dreamshift", redirect URL ${redirectStep}, the scopes the connector needs.`,
              "Store its client secret (if it has one) like a key: pipe it into `taskdesk secret set " +
                name.toUpperCase().replace(/[^A-Z0-9]+/g, "_") +
                "_OAUTH_CLIENT_SECRET --stdin` without printing it.",
              `${existing ? `${there}, unless it lacks this app's client id: then \`taskdesk remove ${name}\` and ` : ""}\`taskdesk add ${e.add} --name ${name} --client-id <its client id> --client-secret-key ${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_OAUTH_CLIENT_SECRET\` (leave out the secret part when the app has none).`,
              `Then the sign-in: ${signIn(name)} Only a step only I can do (2FA, a consent only I may give) goes on a card, with the link.`,
              "When the service has no developer console for me, or another official way works without an own app (a personal access token), use that instead.",
            ]
          : existing && e.how === "account"
            ? [
                `${there}. Sign it in: ${signIn(name)} Only a step only I can do goes on a card.`,
              ]
            : e.id === "google"
              ? googleSteps({ shared, signIn })
              : e.how === "account"
                ? [
                    `Ask me on a card which ${e.title} account to connect (offer the addresses you know from my saved logins), unless only one fits.`,
                    `\`taskdesk add ${e.add} --account <short name> --email <address>\`, then sign it in: ${signIn("<the connector's name>")} Only a step only I can do goes on a card.`,
                  ]
                : [
                    existing
                      ? `${there}.`
                      : `\`taskdesk add ${e.add} --name ${name}\`.`,
                    `Sign it in: ${signIn(name)} Only a step only I can do (2FA, a consent only I may give) goes on a card, with the link.`,
                    // Vercel, Intercom and Square register apps only for a return address on this machine (localhost), not
                    // for the server's https one: the kit's own sign-in uses localhost and works from the server browser.
                    ...(shared
                      ? [
                          `When the service refuses this server's return address (the registration or sign-in names the redirect URI, "invalid_redirect_uri", "not in allowlist"), sign in the kit's way instead: ${kitSignIn(name, "the server browser")}`,
                        ]
                      : []),
                  ];
  return `${existing ? `Finish my ${e.title} connector \`${name}\`` : `Connect ${e.title}`} as a connector for all my agents, and do every step yourself.
${failed ? `\nConnecting it right on the Connectors page failed: ${failed}\n` : ""}
${steps.map((x, i) => `${i + 1}. ${x}`).join("\n")}
${steps.length + 1}. Check it: \`taskdesk doctor\`, then one real call of a read-only tool of the new connector. Fix what fails.
${steps.length + 2}. Tell me in one line that it works (Settings › Connectors shows it as connected).

Never ask for a password and never write a key into a message to me. Ask me only for what only I can do.`;
}
