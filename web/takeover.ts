// A task or Bot takeover offer as a card in its chat (server handover.ts, proposal kind "takeover"): only the person it
// is offered to sees it and answers it (Take it over / No); the owner and the rest of the team only see the activity
// row. Pure; the cases are in takeover.cases.json (also run by the iPhone's TakeoverTests and Android's TakeoverTest).

export type ProposalLike = { kind: string; to?: string } | null | undefined;

/** Whether a card with this proposal shows to `me` (null: single-user, no person). */
export const proposalShown = (p: ProposalLike, me: string | null): boolean => p?.kind !== 'takeover' || (!!me && p.to === me);

/** The replies of the card's two buttons (server routes/tasks.ts answerProposal). */
export const TAKEOVER_YES = 'takeover-yes';
export const TAKEOVER_NO = 'takeover-no';

/** Whether "Hand over to…" (⇧L, the task menu, ⌘K) is offered on this task to `me`: a shared Taskdesk, my own task,
 *  not a Bot (Bot settings › Owner hands those over), not incognito or a chat task, and not already accepted. */
export const handoverShown = (
  t: { owner?: string; bot?: unknown; incognito?: boolean; channel?: string | null; ownerOffer?: { taken?: boolean } | null; status?: string },
  me: string | null,
): boolean => !!me && t.owner === me && !t.bot && !t.incognito && !t.channel && !t.ownerOffer?.taken && t.status !== 'archived';

/** The event ⇧L and ⌘K send to the open chat: it opens the person picker (or takes a standing offer back). */
export const HANDOVER_EVENT = 'taskdesk:handover';
