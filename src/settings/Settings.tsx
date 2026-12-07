// Mimi's Settings window: one section at a time, picked in the sidebar. Every change goes to the main process
// (panel.set), which saves it, tells Mimi and the tray, and sends the new state back here. So this page never
// keeps its own copy of a setting: it shows what main says.

import { useEffect, useState, type ReactNode } from 'react';
import { panel, type PanelState } from './bridge';

const SECTIONS = [
  ['look', 'Look'],
  ['movement', 'Movement'],
  ['brain', 'Brain'],
  ['voice', 'Voice'],
  ['privacy', 'Privacy & memory'],
  ['general', 'General'],
] as const;
type Section = (typeof SECTIONS)[number][0];
const isSection = (s: string): s is Section => SECTIONS.some(([id]) => id === s);

export function SettingsPanel() {
  const [state, setState] = useState<PanelState | null>(null);
  const hash = location.hash.slice(1);
  const [section, setSection] = useState<Section>(isSection(hash) ? hash : 'look');

  useEffect(() => {
    panel.get().then(setState);
    const offs = [panel.onState(setState), panel.onGoto((s) => { if (isSection(s)) setSection(s); })];
    return () => offs.forEach((off) => off());
  }, []);

  if (!state) return null;
  const set = (key: string) => (value: string | boolean) => { panel.set(key, value); };
  const props = { state, set };

  return (
    <div className="panel">
      <nav>
        <h1>Mimi</h1>
        {SECTIONS.map(([id, label]) => (
          <button key={id} type="button" className={id === section ? 'on' : ''} onClick={() => setSection(id)}>{label}</button>
        ))}
      </nav>
      <main>
        {section === 'look' && <Look {...props} />}
        {section === 'movement' && <Movement {...props} />}
        {section === 'brain' && <Brain {...props} />}
        {section === 'voice' && <Voice {...props} />}
        {section === 'privacy' && <Privacy {...props} />}
        {section === 'general' && <General {...props} />}
      </main>
    </div>
  );
}

type Props = { state: PanelState; set: (key: string) => (value: string | boolean) => void };

/* ---------- small controls ---------- */

type Option = { value: string; label: string; hint?: string; disabled?: boolean };
/** Main's list for a radio setting, as options (its labels, unless `labels` gives better ones). */
const optionsOf = (state: PanelState, key: string, labels: Record<string, Partial<Option>> = {}): Option[] =>
  (state.choices[key] ?? []).map(([value, label]) => ({ value, label, ...labels[value] }));

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="row">
      <div className="what">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      <div className="how">{children}</div>
    </div>
  );
}

/** A few short choices side by side (Small · Medium · Large). */
function Segmented({ options, value, onChange }: { options: Option[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} disabled={o.disabled}
          className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Choices that need a line of explanation each (her brain, her hearing): stacked cards. */
function Cards({ options, value, onChange }: { options: Option[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="cards" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} disabled={o.disabled}
          className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          <b>{o.label}</b>
          {o.hint && <small>{o.hint}</small>}
        </button>
      ))}
    </div>
  );
}

function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`toggle ${disabled ? 'off' : ''}`}>
      <div className="what">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/* ---------- sections ---------- */

function Look({ state, set }: Props) {
  const s = state.settings;
  return (
    <>
      <h2>Look</h2>
      <Row label="Style" hint="Her 3D body, or pixel art drawn from it.">
        <Segmented options={optionsOf(state, 'style')} value={s.style} onChange={set('style')} />
      </Row>
      <Row label="Size">
        <Segmented options={optionsOf(state, 'size')} value={s.size} onChange={set('size')} />
      </Row>
      <Row label="Personality" hint="How often she does the less obvious thing.">
        <Segmented options={optionsOf(state, 'personality')} value={s.personality} onChange={set('personality')} />
      </Row>
      <p className="status">
        Low power is <b>{state.power.low ? `on (${state.power.why})` : 'off (plugged in)'}</b>. It follows your
        computer by itself: on battery, in Low Power Mode or when it runs hot, she's drawn less often.
      </p>
    </>
  );
}

function Movement({ state, set }: Props) {
  const s = state.settings;
  return (
    <>
      <h2>Movement</h2>
      <Row label="Speed" hint="How fast she flies, on her own and when you call her.">
        <Segmented options={optionsOf(state, 'speed')} value={s.speed} onChange={set('speed')} />
      </Row>
      {(state.choices.screen?.length ?? 0) > 1 && (
        <Row label="Screen" hint="Where she lives. You can also drag her to another screen; she stays where you leave her.">
          <Segmented options={optionsOf(state, 'screen')} value={s.screen} onChange={set('screen')} />
        </Row>
      )}
      <Toggle label="Stay put" checked={s.stayPut} onChange={set('stayPut')}
        hint={'She stays where you put her (she still bobs, reacts and talks). "Call her over" in the menu still brings her.'} />
      <Toggle label="Keep near the edges" checked={s.edges} onChange={set('edges')} disabled={s.stayPut}
        hint="When she wanders, she keeps to the edges and corners of your screen, out of the middle of your work." />
    </>
  );
}

function Brain({ state, set }: Props) {
  const s = state.settings, key = state.cf.saved;
  return (
    <>
      <h2>Brain</h2>
      <p className="intro">Who answers when you talk to her. Her memory of you stays on this computer either way.</p>
      <Cards value={s.brain} onChange={set('brain')} options={optionsOf(state, 'brain', {
        local: { label: 'On this computer', hint: 'Private: runs in Ollama, a free app. Nothing leaves your computer.' },
        cloudflare: {
          label: 'Cloudflare',
          hint: key ? 'Fast and smart. Sends your chats, and what she remembers about you, to Cloudflare.' : 'Add your key below first.',
          disabled: !key,
        },
        tiny: { label: 'Her own little brain', hint: 'Tiny and offline: very simple chat. She mostly keeps you company.' },
      })} />
      <LocalModel model={s.localModel} />
      <CloudflareKey state={state} />
      <Row label="Replies" hint="Careful sticks to what she knows best; playful takes chances.">
        <Segmented options={optionsOf(state, 'replies')} value={s.replies} onChange={set('replies')} />
      </Row>
    </>
  );
}

/** Her local model: is Ollama there, is her model downloaded? Download it from here (no commands to type). */
function LocalModel({ model }: { model: string }) {
  const [st, setSt] = useState<{ running: boolean; hasModel: boolean } | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [error, setError] = useState('');
  const check = () => panel.ollamaStatus().then(setSt);
  useEffect(() => {
    check();
    return panel.onPullProgress((p) => setPct(p));
  }, []);
  const download = async () => {
    setError('');
    setPct(0);
    const r = await panel.ollamaPull();
    setPct(null);
    if (!r.ok) setError(r.error ?? 'the download failed');
    check();
  };
  return (
    <div className="box">
      <h3>On this computer <small>model: {model}</small></h3>
      {!st ? <p>checking…</p>
        : !st.running ? (
          <>
            <p>Ollama isn't running. Install it (a free app), open it, then check again.</p>
            <div className="buttons">
              <button type="button" className="primary" onClick={() => panel.getOllama()}>Get Ollama</button>
              <button type="button" onClick={check}>Check again</button>
            </div>
          </>
        ) : !st.hasModel ? (
          pct !== null ? (
            <>
              <p>Downloading her model… {pct}%</p>
              <div className="progress"><i style={{ width: `${pct}%` }} /></div>
            </>
          ) : (
            <>
              <p>Ollama is running, but her model isn't downloaded yet (a big download, once).</p>
              <div className="buttons"><button type="button" className="primary" onClick={download}>Download</button></div>
            </>
          )
        ) : <p className="good">Ready ✓</p>}
      {error && <p className="bad">{error}</p>}
    </div>
  );
}

/** Your own Cloudflare key: checked, then stored encrypted by the main process. The token never comes back here. */
function CloudflareKey({ state }: { state: PanelState }) {
  const [account, setAccount] = useState(state.cf.accountId);
  const [token, setToken] = useState('');
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg({ text: 'checking…', ok: true });
    const r = await panel.cfSave(account.trim(), token.trim());
    setBusy(false);
    if (r.ok) setToken('');
    setMsg(r.ok ? { text: 'checked and saved ✓', ok: true } : { text: r.error ?? 'not saved', ok: false });
  };
  const remove = async () => {
    await panel.cfRemove();
    setAccount('');
    setToken('');
    setMsg({ text: 'key removed', ok: true });
  };
  return (
    <form className="box" onSubmit={save}>
      <h3>Cloudflare key {state.cf.saved && <small className="good">saved</small>}</h3>
      <p>
        In the Cloudflare dashboard, open Workers AI, copy your Account ID and create an API token with the
        "Workers AI" template. It's checked, then stored encrypted on this computer.
      </p>
      <div className="fields">
        <input value={account} onChange={(e) => setAccount(e.target.value)} placeholder="Account ID (32 letters and numbers)" autoComplete="off" spellCheck={false} aria-label="Account ID" />
        <input value={token} onChange={(e) => setToken(e.target.value)} type="password" placeholder={state.cf.saved ? 'new token (to replace it)' : 'API token'} autoComplete="off" spellCheck={false} aria-label="API token" />
      </div>
      <div className="buttons">
        <button type="submit" className="primary" disabled={busy || !account || !token}>Check &amp; save</button>
        {state.cf.saved && <button type="button" onClick={remove}>Remove key</button>}
        {msg && <span className={msg.ok ? 'good' : 'bad'}>{msg.text}</span>}
      </div>
    </form>
  );
}

function Voice({ state, set }: Props) {
  const s = state.settings, key = state.cf.saved;
  const keys = (list: PanelState['hotkeys']) => [...list, { value: 'off', label: 'None' }];
  return (
    <>
      <h2>Voice</h2>
      <Toggle label="Speak her replies" checked={s.speak} onChange={set('speak')}
        hint="Read out loud with your computer's own voice, offline." />
      <Toggle label={'Listen for "mimi"'} checked={s.listen} onChange={set('listen')}
        hint="The microphone stays on and listens for her name, on this computer. Without it, use the talk shortcut." />
      <h3 className="sub">Hearing</h3>
      <p className="intro">Who turns the sentence you say into text.</p>
      <Cards value={s.hearing} onChange={set('hearing')} options={optionsOf(state, 'hearing', {
        local: { label: 'On this computer', hint: 'Private and accurate (Whisper). A one-time download of ~75 MB.' },
        cloudflare: { label: 'Cloudflare', hint: key ? 'Sends the sentence you say (never the listening for "mimi").' : 'Add a key in Brain first.', disabled: !key },
        basic: { label: 'Basic', hint: 'Fastest, less accurate. On this computer.' },
      })} />
      <Row label="Talk shortcut" hint={state.taken.talk ? <span className="bad">That one is taken by another app.</span> : 'Press once, then say one sentence.'}>
        <Segmented options={keys(state.listenKeys)} value={s.listenHotkey} onChange={set('listenHotkey')} />
      </Row>
      <Row label="Summon shortcut" hint={state.taken.summon ? <span className="bad">That one is taken by another app.</span> : 'Calls her over and opens the chat.'}>
        <Segmented options={keys(state.hotkeys)} value={s.hotkey} onChange={set('hotkey')} />
      </Row>
    </>
  );
}

/** "app:spotify" → Spotify · app, "site:youtube.com" → youtube.com · website. */
function allowedLabel(k: string) {
  const [kind, name] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
  return { name: kind === 'app' ? name.replace(/\b\w/g, (c) => c.toUpperCase()) : name, kind: kind === 'app' ? 'app' : 'website' };
}

function Privacy({ state, set }: Props) {
  const s = state.settings;
  return (
    <>
      <h2>Privacy &amp; memory</h2>
      <Toggle label="Notice which app I'm using" checked={s.noticeApps} onChange={set('noticeApps')}
        hint="She sees only the app's name (like Safari), never window titles or what's in them. It stays on this computer." />
      <Toggle label="Find and switch app windows" checked={s.noticeWindows} onChange={set('noticeWindows')}
        hint="When you ask, she can use app names and window titles to switch to an open window or help with a work session. She never reads window contents; titles stay on this computer and are saved only with a quest." />
      <h3 className="sub">Apps and sites she may open</h3>
      {s.allowed.length === 0 ? (
        <p className="intro">None yet. She asks the first time she opens an app or website for you.</p>
      ) : (
        <ul className="allowed">
          {s.allowed.map((k) => {
            const l = allowedLabel(k);
            return (
              <li key={k}>
                <span>{l.name} <small>{l.kind}</small></span>
                <button type="button" onClick={() => panel.forgetAllowed(k)}>Remove</button>
              </li>
            );
          })}
          <li className="all"><button type="button" onClick={() => panel.forgetAllowed()}>Remove all</button></li>
        </ul>
      )}
      <h3 className="sub">Her memory</h3>
      <p className="intro">What she knows about you, your notes, to-dos and reminders: a file on this computer.</p>
      <div className="buttons">
        <button type="button" onClick={() => panel.open('memory')}>Open memory file</button>
        <button type="button" onClick={() => panel.open('log')}>Open action log</button>
        <button type="button" className="danger" onClick={() => panel.open('forget')}>Forget everything…</button>
      </div>
    </>
  );
}

function General({ state, set }: Props) {
  const s = state.settings;
  return (
    <>
      <h2>General</h2>
      <Toggle label="Start at login" checked={s.startAtLogin} onChange={set('startAtLogin')} disabled={!state.packaged}
        hint={state.packaged ? 'She comes up when you log in.' : 'Only in the installed app.'} />
      <Toggle label="Show her thoughts" checked={s.showThoughts} onChange={set('showThoughts')}
        hint="A small panel beside her: what she wants to do and why." />
      <Toggle label="Check for updates" checked={s.updates} onChange={set('updates')} disabled={!state.update.updatable}
        hint={state.update.updatable ? 'She looks for a newer version now and then, and asks before updating.' : 'Only in the installed app.'} />
      <Updates state={state} />
      {state.lab && (
        <div className="buttons">
          <button type="button" onClick={() => panel.open('lab')}>Open her lab</button>
        </div>
      )}
    </>
  );
}

/** Her version, and what the last update check found. */
function Updates({ state }: { state: PanelState }) {
  const u = state.update;
  const line = !u.updatable ? null
    : u.state === 'checking' ? 'Checking…'
    : u.state === 'none' ? "That's the newest version."
    : u.state === 'available' ? <b>Version {u.version} is out.</b>
    : u.state === 'downloading' ? `Updating to ${u.version}… ${u.pct}%`
    : u.state === 'error' ? <span className="bad">{u.version ? "The update didn't work" : "Couldn't check"}: {u.error}</span>
    : null;
  return (
    <div className="box">
      <p>Mimi {state.version}{line && <> · {line}</>}</p>
      {u.updatable && (
        <div className="buttons">
          {u.version && u.state !== 'downloading' && u.state !== 'checking'
            ? <button type="button" className="primary" onClick={() => panel.startUpdate()}>Update now</button>
            : <button type="button" disabled={u.state === 'checking' || u.state === 'downloading'} onClick={() => panel.checkUpdates()}>Check now</button>}
        </div>
      )}
    </div>
  );
}
