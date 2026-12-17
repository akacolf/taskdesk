import type { LoadHistory } from "./api.ts";

/**
 * Settings › Load on Taskdesk Cloud: where the plan changes when this server should be bigger. Only for the server's own
 * history (not the paired computer's), with the upgrade verdict, and when the server sent the account page (an admin
 * on a Cloud server, server/routes/system.ts). A hosted customer cannot resize the server themselves: a bigger server
 * is a bigger plan. The phones do the same (LoadView.swift `cloudPlanURL`, LoadScreen.kt `cloudPlanUrl`).
 */
export const cloudPlanUrl = (h: Pick<LoadHistory, "advice" | "cloudUrl"> | null, computer: boolean): string | null =>
  h && !computer && h.advice.verdict === "upgrade" && h.cloudUrl?.startsWith("https://") ? h.cloudUrl : null;
