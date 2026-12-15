// The accounts of one agent (Codex, Antigravity) under its card, like the Claude accounts: one low row each, in the
// person's order (new tasks take the first with room), with its state, usage bars and a ⋯ menu (move up or down, use
// first, account email, sign in again, remove, and what the page adds: sharing on a shared server). The same rows on
// the Models page (ModelsPage.tsx) and in ⇧A on a computer (AccountSwitch in dialogs.tsx). One provider per agent:
// server/routes/accounts.ts foldAccounts; the rules in provideraccount.ts.
import type { ReactNode } from 'react';
import { signsIn, type ProviderStatus } from './api.ts';
import { Badge, Button, Shimmer } from './ui.tsx';
import { I } from './icons.tsx';
import { LimitBars, resetText } from './dialogs.tsx';
import { ProviderCard } from './ProviderCard.tsx';
import { type Item } from './RowMenu.tsx';
import { providerLimit, providerWins } from './vendors.ts';
import { accountLabel, firstInOrder, movedOrder } from './provideraccount.ts';
import { useT } from './i18n.ts';

/** Kinds whose sign-ins are accounts of one agent (server/providers.ts accountOf). */
export const ACCOUNT_KINDS = new Set(['codex', 'antigravity']);

export function ProviderAccounts({
  provider,
  checking = [],
  canRemove,
  onOrder,
  onSignIn,
  onRemove,
  onEmail,
  items,
  more,
}: {
  provider: ProviderStatus;
  /** Accounts whose sign-in just finished and whose status is on the way. */
  checking?: string[];
  canRemove: boolean;
  /** Saves the new order of the account ids (POST /api/providers/<agent>/account-order). */
  onOrder: (order: string[]) => void;
  onSignIn?: (a: ProviderStatus) => void;
  onRemove: (a: ProviderStatus) => void;
  onEmail?: (a: ProviderStatus) => void;
  /** More menu items of an account (sharing, a grant to use first). */
  items?: (a: ProviderStatus) => Item[];
  /** Forms under an account (sharing, its email). */
  more?: (a: ProviderStatus) => ReactNode;
}) {
  const tr = useT();
  const list = provider.accounts ?? [];
  const ids = list.map((a) => a.id);
  // The account a new task takes: the first ready one with room.
  const next = list.find((a) => a.ready && !providerLimit(a));
  return (
    <>
      {list.map((a, i) => {
        const limit = a.ready ? providerLimit(a) : null;
        const isChecking = !a.ready && checking.includes(a.id);
        const canSignIn = !!(onSignIn && a.loginCommand && signsIn(a));
        const menu: Item[] = [
          ...(list.length > 1
            ? [
                { label: tr('Move up'), icon: '↑', disabled: i === 0, run: () => onOrder(movedOrder(ids, a.id, -1)) },
                { label: tr('Move down'), icon: '↓', disabled: i === list.length - 1, run: () => onOrder(movedOrder(ids, a.id, 1)) },
                ...(i > 0 ? [{ label: tr('Use first'), run: () => onOrder(firstInOrder(ids, ids, a.id)) }] : []),
              ]
            : []),
          ...(onEmail && !a.emailReported && !a.sharedFrom ? [{ label: a.email ? tr('Account: {email}', { email: a.email }) : tr('Account email'), run: () => onEmail(a) }] : []),
          ...(canSignIn ? [{ label: a.ready ? tr('Sign in again') : a.signIn ? tr('Sign in with {with}', { with: a.signIn }) : tr('Sign in'), run: () => onSignIn!(a) }] : []),
          ...(items?.(a) ?? []),
          ...(canRemove ? [{ label: tr('Remove'), danger: true, confirm: true, run: () => onRemove(a) }] : []),
        ];
        return (
          <ProviderCard
            key={a.id}
            className="pcard-account"
            current={a === next}
            logo={<span className="pcard-acct-num" aria-hidden="true">{i + 1}</span>}
            name={accountLabel(a)}
            badges={
              isChecking ? (
                <Badge><Shimmer>{tr('Checking…')}</Shimmer></Badge>
              ) : !a.ready ? (
                <Badge tone="bad">{/^not signed in/i.test(a.status) ? tr('Not signed in') : tr('Not ready')}</Badge>
              ) : limit ? (
                <Badge tone="bad">{limit.resetsAt ? tr('Limited · {reset}', { reset: resetText(limit.resetsAt) }) : tr('Limited')}</Badge>
              ) : a === next ? (
                <Badge tone="now">{tr('Takes new tasks')}</Badge>
              ) : (
                <Badge tone="ok">{tr('Ready')}</Badge>
              )
            }
            sub={a.email && a.email !== a.name ? a.name : undefined}
            note={
              !a.ready && !isChecking ? (
                canSignIn ? (
                  <Button size="sm" variant="outline" className="pcard-warn pcard-signin" icon={<I.warn />} onClick={() => onSignIn!(a)} tip={a.status}>
                    {tr('Sign in again')}
                  </Button>
                ) : (
                  <span className="pcard-warn" data-tip={a.status} aria-label={a.status}>
                    <I.warn />
                    <span>{a.status.split(':')[0]}</span>
                  </span>
                )
              ) : undefined
            }
            noteBad={!a.ready && !isChecking}
            bars={a.ready ? <LimitBars wins={providerWins(a.usage)} /> : undefined}
            items={menu}
          >
            {more?.(a)}
          </ProviderCard>
        );
      })}
    </>
  );
}
