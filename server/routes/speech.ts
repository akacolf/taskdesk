// Settings › Voice (web/VoiceSettings.tsx): the local speech models (download, use, delete), where speech becomes text,
// the person's language, dictionary, filtering and clean-up, the machine's hardware and idle time, a test recording,
// and cloud keys. Like T3 Code's voice settings. Agents may change the person's choices (every button of the app);
// keys and the machine's own settings only the person (an admin on a shared server).
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { isAdmin } from '../authz.ts';
import { isMultiplayer } from '../people.ts';
import { caps } from '../mode.ts';
import { getSettings } from '../settings.ts';
import { setLocalKey } from '../providers.ts';
import { deleteProviderKey, writeProviderKey } from '../tokenstore.ts';
import { dictationStatus, speechRoute, transcribe } from '../dictate.ts';
import { SPEECH_MODELS, recommend, speechModel } from '../speech/catalog.ts';
import { CLOUD_LABELS, DEFAULT_MODELS, KEY_NAMES, cloudKey, openRouterSpeechModels } from '../speech/cloud.ts';
import { engineLoaded, engineSupported, machineConfig, setMachineConfig, speechDevices, speechTier } from '../speech/engine.ts';
import { cleanupChoices } from '../speech/llm.ts';
import { CLOUD_PROVIDERS, DEFAULT_CLEANUP_PROMPT, setSpeechPrefs, speechPrefs, type CloudProvider } from '../speech/prefs.ts';
import { MODELS_DIR, cancel, download, ensureSilero, remove, stateOf, usedBytes } from '../speech/store.ts';

async function appleInfo(): Promise<{ available: boolean; locales: string[] }> {
  try {
    const a = await import('../speech/apple.ts');
    if (!a.appleSpeechHelper()) return { available: false, locales: [] };
    const locales = await a.appleSpeechLocales();
    return { available: locales.length > 0, locales };
  } catch {
    return { available: false, locales: [] };
  }
}

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[1] !== 'speech') return false;
    const person = ctx.person;
    const byPerson = ctx.actor.kind !== 'agent' && !ctx.via;
    const machineOwner = isAdmin(ctx) && byPerson;

    if (parts.length === 2 && method === 'GET') {
      const prefs = speechPrefs(person);
      const supported = engineSupported();
      const tier = supported ? await speechTier() : undefined;
      // No languages picked yet: the app's language and English, so the badges show from the start.
      if (!prefs.languages.length) prefs.languages = [...new Set([getSettings().language, 'en'])];
      const roles = recommend(SPEECH_MODELS, prefs.languages, tier);
      const r = speechRoute(person);
      return json(res, 200, {
        supported,
        ...(supported ? {} : { reason: `no native speech library for ${process.platform}-${process.arch}` }),
        tier,
        devices: supported ? (await speechDevices()).map((d) => ({ name: d.description || d.name, type: d.deviceType })) : [],
        machine: { ...machineConfig(), editable: machineOwner, loaded: engineLoaded(), used: usedBytes(), dir: isMultiplayer() ? undefined : MODELS_DIR },
        canDownload: !isMultiplayer() || isAdmin(ctx),
        prefs,
        route: { engine: r.engine, label: r.label },
        status: dictationStatus(person),
        models: SPEECH_MODELS.map((m) => ({ ...m, ...stateOf(m.id), active: (prefs.engine === 'local' || prefs.engine === 'auto') && r.model?.id === m.id, role: roles.get(m.id) })),
        apple: caps.keychain ? await appleInfo() : { available: false, locales: [] },
        cloud: CLOUD_PROVIDERS.map((p) => ({ id: p, label: CLOUD_LABELS[p], key: KEY_NAMES[p], hasKey: !!cloudKey(p, person), defaultModel: DEFAULT_MODELS[p] })),
        keysHere: caps.keychain || isMultiplayer(),
        cleanupChoices: cleanupChoices(),
        defaultPrompt: DEFAULT_CLEANUP_PROMPT,
      });
    }
    if (parts[2] === 'prefs' && method === 'POST') {
      const body = await readBody(req);
      if (body.model !== undefined && body.model !== null && !speechModel(String(body.model))) return json(res, 400, { error: 'Unknown model' });
      return json(res, 200, { prefs: setSpeechPrefs(person, body) });
    }
    if (parts[2] === 'machine' && method === 'POST') {
      if (!machineOwner) return json(res, 403, { error: isMultiplayer() ? 'Only an admin changes this server’s speech hardware.' : 'Only the person can do this.' });
      const body = await readBody(req);
      try {
        return json(res, 200, setMachineConfig({ ...(body.acceleration !== undefined ? { acceleration: body.acceleration as never } : {}), ...(body.unload !== undefined ? { unload: Number(body.unload) as never } : {}) }));
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }
    if (parts[2] === 'models' && parts[3] && method === 'POST') {
      const id = decodeURIComponent(parts[3]);
      const m = speechModel(id);
      if (!m) return json(res, 404, { error: 'Unknown model' });
      const action = parts[4];
      if (action === 'download') {
        if (isMultiplayer() && !isAdmin(ctx)) return json(res, 403, { error: 'Ask an admin to download models on this server.' });
        if (!engineSupported()) return json(res, 400, { error: 'Local speech to text does not run on this machine.' });
        void download(m).then(() => ensureSilero()).catch(() => {});
        return json(res, 200, stateOf(id));
      }
      if (action === 'cancel') return json(res, 200, { cancelled: cancel(id) });
      if (action === 'delete') {
        if (isMultiplayer() && !isAdmin(ctx)) return json(res, 403, { error: 'Ask an admin to delete models on this server.' });
        remove(m);
        return json(res, 200, stateOf(id));
      }
      if (action === 'use') {
        void download(m).catch(() => {});
        return json(res, 200, { prefs: setSpeechPrefs(person, { engine: 'local', model: id }) });
      }
    }
    // The person's own key for a cloud service: kept like a provider key, never sent back.
    if (parts[2] === 'key' && method === 'POST') {
      if (!byPerson) return json(res, 403, { error: 'Only the person can set a key.' });
      const body = await readBody(req);
      const provider = body.provider as CloudProvider;
      if (!CLOUD_PROVIDERS.includes(provider)) return json(res, 400, { error: 'Unknown provider' });
      const value = typeof body.value === 'string' ? body.value.trim() : '';
      try {
        if (isMultiplayer()) {
          if (!person) return json(res, 403, { error: 'Sign in first.' });
          if (value) writeProviderKey(person, KEY_NAMES[provider], value);
          else deleteProviderKey(person, KEY_NAMES[provider]);
        } else setLocalKey(KEY_NAMES[provider], value);
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
      return json(res, 200, { hasKey: !!cloudKey(provider, person) });
    }
    if (parts[2] === 'openrouter-models' && method === 'GET') return json(res, 200, { models: await openRouterSpeechModels() });
    // A test recording: the text the person's engine makes of it now, and how long it took.
    if (parts[2] === 'test' && method === 'POST') {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > 30 * 1024 * 1024) return json(res, 413, { error: 'The recording is too long.' });
        chunks.push(chunk as Buffer);
      }
      const started = Date.now();
      try {
        const text = await transcribe(Buffer.concat(chunks), 'auto', { person });
        return json(res, 200, { text, ms: Date.now() - started, engine: speechRoute(person).label });
      } catch (e) {
        return json(res, 503, { error: (e as Error).message });
      }
    }
    return false;
  });
}
