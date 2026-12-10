// Settings › Webhooks: create and revoke per-person incoming webhook URLs (server/routes/webhooks.ts).
// Tokens are shown once on creation and never retrievable afterwards.
import { useEffect, useState } from "react";
import { api, type WebhookItem } from "./api.ts";
import { useT } from "./i18n.ts";
import { SetGroup, SetRow, SetTitle } from "./Settings.tsx";
import { Badge, Button } from "./ui.tsx";

function curlExample(url: string): string {
  return `curl -X POST '${url}' -H 'Content-Type: application/json' -d '{"title":"CI failed","text":"Build #42 failed on main"}'`;
}

export function WebhooksPane({ onFlash }: { onFlash: (msg: string) => void }) {
  const tr = useT();
  const [items, setItems] = useState<WebhookItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [cwd, setCwd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; url: string } | null>(null);
  const [sessionUrls, setSessionUrls] = useState<Record<string, string>>({});
  const [revoking, setRevoking] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    api
      .webhooks()
      .then((res) => {
        setItems(res.webhooks);
        setError(null);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.createWebhook({ name: trimmed, ...(cwd.trim() ? { cwd: cwd.trim() } : {}) });
      setItems((prev) => [res.webhook, ...prev]);
      setCreated({ name: res.webhook.name, url: res.url });
      setSessionUrls((prev) => ({ ...prev, [res.webhook.id]: res.url }));
      setName("");
      setCwd("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (item: WebhookItem) => {
    if (revoking) return;
    setRevoking(item.id);
    setError(null);
    try {
      await api.revokeWebhook(item.id);
      setItems((prev) => prev.filter((w) => w.id !== item.id));
      setSessionUrls((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      onFlash(tr("Webhook “{name}” revoked", { name: item.name }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRevoking(null);
    }
  };

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onFlash(label);
    } catch {
      onFlash(tr("Could not copy to clipboard"));
    }
  };

  return (
    <>
      <SetTitle
        title={tr("Webhooks")}
        sub={tr("Start a task or message an existing one from CI, Sentry, or a form. Off by default; reachable only where you expose Taskdesk (Tailscale Funnel or your own proxy).")}
      />

      {created && (
        <SetGroup
          title={tr("New webhook URL")}
          note={tr("This secret URL is shown once. Copy it now — Taskdesk stores only a hash of the token.")}
          actions={
            <Button variant="ghost" size="sm" onClick={() => setCreated(null)}>
              {tr("Done")}
            </Button>
          }
        >
          <SetRow label={created.name} sub={created.url}>
            <Button variant="primary" size="sm" onClick={() => void copy(created.url, tr("Webhook URL copied"))}>
              {tr("Copy URL")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void copy(curlExample(created.url), tr("curl example copied"))}>
              {tr("Copy curl")}
            </Button>
          </SetRow>
        </SetGroup>
      )}

      <SetGroup
        title={tr("Create webhook")}
        note={tr("POST JSON with text (required), plus optional title, cwd, taskId, and source. Limited to 10 requests per minute and 64 KiB per payload; text is marked as untrusted input for the agent.")}
      >
        <SetRow label={tr("Name")} sub={tr("Shown on tasks started by this webhook")}>
          <input
            className="set-input"
            type="text"
            value={name}
            maxLength={80}
            placeholder={tr("GitHub CI, Sentry alerts…")}
            aria-label={tr("Name")}
            spellCheck={false}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void create();
            }}
          />
        </SetRow>
        <SetRow label={tr("Default folder")} sub={tr("Optional folder when the payload does not pass one")}>
          <input
            className="set-input mono"
            type="text"
            value={cwd}
            placeholder={tr("~/code/app (optional)")}
            aria-label={tr("Default folder")}
            spellCheck={false}
            onChange={(e) => setCwd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void create();
            }}
          />
        </SetRow>
        <SetRow label={tr("Secret token")} sub={error ? error : tr("Generated once and never shown again")}>
          <Button variant="primary" size="sm" disabled={busy || !name.trim()} onClick={() => void create()}>
            {busy ? tr("Creating…") : tr("Create webhook")}
          </Button>
        </SetRow>
      </SetGroup>

      <SetGroup title={tr("Active webhooks")}>
        {loading ? (
          <SetRow label={tr("Loading…")}>{null}</SetRow>
        ) : items.length === 0 ? (
          <SetRow label={tr("No incoming webhooks yet")} sub={tr("Incoming webhooks stay off until you create one.")}>
            <Badge>{tr("Off")}</Badge>
          </SetRow>
        ) : (
          items.map((item) => {
            const url = sessionUrls[item.id];
            return (
              <SetRow
                key={item.id}
                label={item.name}
                sub={`${item.prefix}…${item.cwd ? ` · ${item.cwd}` : ""} · ${tr("{n} uses", { n: item.useCount })}`}
              >
                {url && (
                  <>
                    <Button variant="outline" size="sm" onClick={() => void copy(url, tr("Webhook URL copied"))}>
                      {tr("Copy URL")}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => void copy(curlExample(url), tr("curl example copied"))}>
                      {tr("Copy curl")}
                    </Button>
                  </>
                )}
                <Button variant="danger-solid" size="sm" disabled={revoking === item.id} onClick={() => void revoke(item)}>
                  {revoking === item.id ? tr("Revoking…") : tr("Revoke")}
                </Button>
              </SetRow>
            );
          })
        )}
      </SetGroup>
    </>
  );
}
