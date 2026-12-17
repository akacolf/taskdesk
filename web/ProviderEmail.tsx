import { useState } from 'react';
import { api, type ProviderStatus } from './api.ts';
import { useT } from './i18n.ts';
import { record } from './undo.ts';
import { Input } from './components/ui/input.tsx';
import { Button, Notice } from './ui.tsx';

export function ProviderEmailForm({ provider, onSaved, onClose }: { provider: ProviderStatus; onSaved: () => void; onClose: () => void }) {
  const tr = useT();
  const [email, setEmail] = useState(provider.email ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="mrow-form" onSubmit={async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await api.providerEmail(provider.id, email.trim());
      record(tr('Account email'), async () => {
        await api.providerEmail(provider.id, provider.email ?? '');
        onSaved();
      });
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }}>
    {/* The same row as the key form beside it (ModelsPage `team-keyform`): the field, Cancel and Save. */}
    <div className="team-keyform provider-email">
      <Input className="plain" autoFocus type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)}
        placeholder={tr('Account email')} aria-label={tr('Account email')} autoComplete="off" />
      <Button type="button" variant="ghost" size="sm" onClick={onClose}>{tr('Cancel')}</Button>
      <Button type="submit" variant="primary" size="sm" busy={busy}>{tr('Save')}</Button>
    </div>
    {error && <Notice tone="danger" inline>{error}</Notice>}
  </form>;
}
