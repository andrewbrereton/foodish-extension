/**
 * The toolbar popup (#22): watch-list (with presets, export and import), colour thresholds,
 * data choices (contribution, error counts, contributor ID reset, sync) and links.
 *
 * Everything is saved to storage.local as soon as it changes; nothing here leaves the device.
 * Confirmations are inline (no alert() or confirm()). Text is rendered as text nodes only.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { getContributeEnabled, setContributeEnabled } from '@/src/contribute/settings';
import { clearInstallId } from '@/src/contribute/token';
import { type AdditiveEntry, additives, lookup } from '@/src/evidence';
import { normaliseCode, normaliseName } from '@/src/evidence/normalise';
import { insKey, type ScoreSettings } from '@/src/score';
import { mergeCodes, presets, type WatchlistPreset } from '@/src/score/presets';
import {
  exportWatchlist,
  parseWatchlistFile,
  WATCHLIST_FILE_MAX_BYTES,
} from '@/src/score/watchlist-file';
import { getSyncStatus, type SyncOutcome, type SyncStatus, syncNow } from '@/src/store';
import { loadSettings, saveSettings } from '@/src/store/settings';
import { getSendErrorCounts, setSendErrorCounts } from '@/src/telemetry/consent';

export const LINKS = {
  methodology: 'https://foodish.fyi/methodology',
  privacy: 'https://foodish.fyi/privacy',
  donate: 'https://foodish.fyi/donate',
} as const;

const SEARCH_LIMIT = 8;

export interface PopupDeps {
  loadSettings: () => Promise<ScoreSettings>;
  saveSettings: (settings: ScoreSettings) => Promise<void>;
  getContribute: () => Promise<boolean>;
  setContribute: (value: boolean) => Promise<void>;
  getErrorCounts: () => Promise<boolean>;
  setErrorCounts: (value: boolean) => Promise<void>;
  resetContributorId: () => Promise<void>;
  getSyncStatus: () => Promise<SyncStatus>;
  syncNow: () => Promise<{ outcome: SyncOutcome; status: SyncStatus }>;
  /** Open this page in a tab (Firefox closes a popup when a file picker opens). */
  openInTab: () => void | Promise<void>;
  /** Save a text file to the user's downloads. */
  download: (filename: string, text: string) => void;
}

function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const defaultDeps: PopupDeps = {
  loadSettings,
  saveSettings,
  getContribute: getContributeEnabled,
  setContribute: setContributeEnabled,
  getErrorCounts: getSendErrorCounts,
  setErrorCounts: setSendErrorCounts,
  resetContributorId: clearInstallId,
  getSyncStatus,
  syncNow,
  openInTab: async () => {
    await browser.tabs.create({ url: `${browser.runtime.getURL('/popup.html')}?tab=1` });
    window.close();
  },
  download: downloadText,
};

export interface PopupProps {
  /** Target browser, as in import.meta.env.BROWSER. */
  browser: string;
  /** True when the page is open in a tab rather than as the toolbar popup. */
  inTab?: boolean;
  deps?: Partial<PopupDeps>;
}

// ── Additive search ──────────────────────────────────────────────────────────

/** Display label for an INS number: "Tartrazine (102)", or "INS 102" with no evidence entry. */
export function codeLabel(code: string): string {
  const entry = lookup(code);
  return entry ? `${entry.names[0]} (${entry.ins})` : `INS ${code}`;
}

/** Number-ish queries ("4", "E47", "ins 472") without the prefix, else null. */
function numberQuery(query: string): string | null {
  const m = /^(?:ins|e)?\s*-?\s*(\d[\da-z()\s]*)$/i.exec(query.trim());
  return m?.[1] ? m[1].toLowerCase().replace(/[\s()]/g, '') : null;
}

/** Evidence entries matching a number prefix or a name or alias fragment. */
export function searchAdditives(
  query: string,
  entries: readonly AdditiveEntry[] = additives,
  limit = SEARCH_LIMIT,
): AdditiveEntry[] {
  const q = query.trim();
  if (!q) return [];
  const num = numberQuery(q);
  if (num) return entries.filter((e) => insKey(e.ins).startsWith(num)).slice(0, limit);
  const name = normaliseName(q);
  if (!name) return [];
  return entries
    .filter((e) => [...e.names, ...e.aliases].some((n) => normaliseName(n).includes(name)))
    .slice(0, limit);
}

// ── Sections ─────────────────────────────────────────────────────────────────

function Section(props: { id: string; title: string; children: ComponentChildren }) {
  return (
    <section aria-labelledby={`${props.id}-heading`}>
      <h2 id={`${props.id}-heading`}>{props.title}</h2>
      {props.children}
    </section>
  );
}

interface WatchlistProps {
  firefox: boolean;
  inTab: boolean;
  watchlist: string[];
  update: (watchlist: string[]) => Promise<boolean>;
  deps: PopupDeps;
}

function Watchlist({ firefox, inTab, watchlist, update, deps }: WatchlistProps) {
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const keys = new Set(watchlist.map(insKey));
  const results = searchAdditives(query);
  const rawCode = normaliseCode(query);
  const offerRaw = rawCode !== null && !results.some((e) => insKey(e.ins) === rawCode);

  async function add(codes: readonly string[], done: (added: number) => string) {
    const next = mergeCodes(watchlist, codes);
    if (await update(next)) setMessage({ text: done(next.length - watchlist.length) });
  }

  async function remove(code: string) {
    const next = watchlist.filter((c) => insKey(c) !== insKey(code));
    if (await update(next)) setMessage({ text: `Removed ${codeLabel(code)}.` });
  }

  function applyPreset(preset: WatchlistPreset) {
    void add(preset.codes, (n) =>
      n === 0
        ? `Everything in ${preset.name} is already on your watch-list.`
        : `Added ${n} ${n === 1 ? 'additive' : 'additives'} from ${preset.name}.`,
    );
  }

  async function importFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > WATCHLIST_FILE_MAX_BYTES) {
      setMessage({ text: 'The file is too large to be a Foodish watch-list.', error: true });
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setMessage({ text: 'The file could not be read.', error: true });
      return;
    }
    const result = parseWatchlistFile(text);
    if (!result.ok) {
      setMessage({ text: `Nothing imported. ${result.error}`, error: true });
      return;
    }
    await add(result.codes, (n) =>
      n === 0
        ? 'Imported. Everything in the file was already on your watch-list.'
        : `Imported ${n} ${n === 1 ? 'additive' : 'additives'}.`,
    );
  }

  function exportFile() {
    const day = new Date().toISOString().slice(0, 10);
    deps.download(`foodish-watch-list-${day}.json`, exportWatchlist(watchlist));
    setMessage({ text: 'Watch-list exported to your downloads.' });
  }

  return (
    <Section id="watchlist" title="Watch-list">
      <p class="hint">
        A product with an additive on your watch-list is shown red. Your watch-list stays on this
        device.
      </p>

      <label for="watch-search">Find an additive by number or name</label>
      <input
        type="search"
        id="watch-search"
        value={query}
        autocomplete="off"
        placeholder="e.g. 471 or lecithin"
        onInput={(e) => setQuery(e.currentTarget.value)}
      />
      {query.trim() !== '' && (
        <ul class="rows" aria-label="Matching additives">
          {results.map((e) => (
            <li key={e.ins}>
              <span>
                {e.names[0]} ({e.ins})
              </span>
              {keys.has(insKey(e.ins)) ? (
                <span class="hint">On your list</span>
              ) : (
                <button
                  type="button"
                  aria-label={`Add ${e.names[0]} (${e.ins})`}
                  onClick={() => void add([e.ins], () => `Added ${e.names[0]} (${e.ins}).`)}
                >
                  Add
                </button>
              )}
            </li>
          ))}
          {offerRaw && rawCode && (
            <li>
              <span>INS {rawCode} (no evidence entry yet)</span>
              {keys.has(rawCode) ? (
                <span class="hint">On your list</span>
              ) : (
                <button
                  type="button"
                  aria-label={`Add INS ${rawCode}`}
                  onClick={() => void add([rawCode], () => `Added INS ${rawCode}.`)}
                >
                  Add
                </button>
              )}
            </li>
          )}
          {results.length === 0 && !offerRaw && <li class="hint">No matching additive.</li>}
        </ul>
      )}

      <h3>
        {watchlist.length === 0 ? 'On your watch-list' : `On your watch-list (${watchlist.length})`}
      </h3>
      {watchlist.length === 0 ? (
        <p class="hint">Your watch-list is empty.</p>
      ) : (
        // Scrolls inside its own box once long, so the settings below stay in reach (#61).
        <ul class="rows watchlist" aria-label="Your watch-list">
          {watchlist.map((code) => (
            <li key={code}>
              <span>{codeLabel(code)}</span>
              <button
                type="button"
                aria-label={`Remove ${codeLabel(code)}`}
                onClick={() => void remove(code)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <h3>Presets</h3>
      <p class="hint">
        A preset adds its additives to your watch-list. You can remove any of them.
      </p>
      <ul class="presets">
        {presets.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => applyPreset(p)}
              aria-describedby={`preset-${p.id}`}
            >
              Add {p.name}
            </button>
            <p id={`preset-${p.id}`} class="hint">
              {p.description} ({p.codes.length} {p.codes.length === 1 ? 'additive' : 'additives'})
            </p>
          </li>
        ))}
      </ul>

      <h3>Export and import</h3>
      <div class="actions">
        <button type="button" onClick={exportFile} disabled={watchlist.length === 0}>
          Export watch-list
        </button>
        {firefox && !inTab ? (
          <button type="button" onClick={() => void deps.openInTab()} aria-describedby="import-tab">
            Import a watch-list…
          </button>
        ) : (
          <span class="file">
            <label for="watch-import">Import a watch-list file</label>
            <input
              type="file"
              id="watch-import"
              accept="application/json,.json"
              onChange={(e) => void importFile(e.currentTarget)}
            />
          </span>
        )}
      </div>
      {firefox && !inTab && (
        <p id="import-tab" class="hint">
          Firefox closes this popup when a file picker opens, so import opens Foodish’s settings in
          a tab.
        </p>
      )}
      <p class="hint">Importing adds the file’s additives to your watch-list.</p>

      <p role="status" class={message?.error ? 'error' : 'status'}>
        {message?.text ?? ''}
      </p>
    </Section>
  );
}

const LEVEL_LABELS: Record<1 | 2 | 3, string> = {
  1: 'Level 1: animal or lab evidence only',
  2: 'Level 2: human cohort associations',
  3: 'Level 3: controlled human trials',
};

function toLevel(value: string): 1 | 2 | 3 | null {
  return value === '1' ? 1 : value === '2' ? 2 : value === '3' ? 3 : null;
}

function Thresholds(props: {
  settings: ScoreSettings;
  update: (change: Partial<ScoreSettings>) => void;
}) {
  const { settings, update } = props;
  const levels = [1, 2, 3] as const;
  return (
    <Section id="thresholds" title="Thresholds">
      <p class="hint">
        A product is amber or red when it has an additive at or above the evidence level you choose.
        Watch-list matches are always red, and unknown is always grey.
      </p>
      <div class="field">
        <label for="amber-level">Amber from</label>
        <select
          id="amber-level"
          value={String(settings.amberLevel)}
          onChange={(e) => {
            const level = toLevel(e.currentTarget.value);
            if (level)
              update({
                amberLevel: level,
                redLevel: Math.max(level, settings.redLevel) as 1 | 2 | 3,
              });
          }}
        >
          {levels.map((l) => (
            <option key={l} value={String(l)} selected={settings.amberLevel === l}>
              {LEVEL_LABELS[l]}
            </option>
          ))}
        </select>
      </div>
      <div class="field">
        <label for="red-level">Red from</label>
        <select
          id="red-level"
          value={String(settings.redLevel)}
          onChange={(e) => {
            const level = toLevel(e.currentTarget.value);
            if (level)
              update({
                redLevel: level,
                amberLevel: Math.min(level, settings.amberLevel) as 1 | 2 | 3,
              });
          }}
        >
          {levels.map((l) => (
            <option key={l} value={String(l)} selected={settings.redLevel === l}>
              {LEVEL_LABELS[l]}
            </option>
          ))}
        </select>
      </div>
      <div class="choice">
        <input
          type="checkbox"
          id="nova4-amber"
          checked={settings.nova4IsAmber}
          aria-describedby="nova4-amber-hint"
          onChange={(e) => update({ nova4IsAmber: e.currentTarget.checked })}
        />
        <label for="nova4-amber">NOVA 4 (ultra-processed) alone is amber</label>
        <p id="nova4-amber-hint" class="hint">
          When off, an ultra-processed product with no additive at your amber level is green.
        </p>
      </div>
    </Section>
  );
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' });
}

function syncLine(status: SyncStatus | null | 'error'): string {
  if (status === null) return 'Checking the product data…';
  if (status === 'error') return 'Sync status is unavailable.';
  if (!status.lastSyncAt) return 'Product data has not been downloaded yet.';
  return `Product data last updated ${formatTime(status.lastSyncAt)} (${status.records.toLocaleString('en-AU')} products).`;
}

const SYNC_MESSAGES: Record<SyncOutcome, string> = {
  synced: 'Product data is up to date.',
  failed: 'The product data could not be updated. Foodish will try again later.',
  skipped: 'Foodish has already checked for product data several times today. Try again tomorrow.',
};

function Data({ firefox, deps }: { firefox: boolean; deps: PopupDeps }) {
  const [choices, setChoices] = useState<{ contribute: boolean; errorCounts: boolean } | null>(
    null,
  );
  const [saveFailed, setSaveFailed] = useState(false);
  const [status, setStatus] = useState<SyncStatus | null | 'error'>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [reset, setReset] = useState<'idle' | 'confirm' | 'done' | 'error'>('idle');
  const confirmRef = useRef<HTMLButtonElement>(null);
  const resetRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    Promise.all([deps.getContribute(), deps.getErrorCounts()]).then(
      ([contribute, errorCounts]) => setChoices({ contribute, errorCounts }),
      () => setChoices({ contribute: true, errorCounts: true }),
    );
    deps.getSyncStatus().then(setStatus, () => setStatus('error'));
  }, [deps]);

  useEffect(() => {
    if (reset === 'confirm') confirmRef.current?.focus();
  }, [reset]);

  async function setChoice(change: { contribute?: boolean; errorCounts?: boolean }) {
    if (!choices) return;
    setChoices({ ...choices, ...change });
    try {
      if (change.contribute !== undefined) await deps.setContribute(change.contribute);
      if (change.errorCounts !== undefined) await deps.setErrorCounts(change.errorCounts);
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }

  async function confirmReset() {
    try {
      await deps.resetContributorId();
      setReset('done');
    } catch {
      setReset('error');
    }
    resetRef.current?.focus();
  }

  async function runSync() {
    setSyncing(true);
    setSyncMessage('Checking for new product data…');
    try {
      const reply = await deps.syncNow();
      setStatus(reply.status);
      setSyncMessage(SYNC_MESSAGES[reply.outcome]);
    } catch {
      setSyncMessage(SYNC_MESSAGES.failed);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Section id="data" title="Data">
      {choices === null ? (
        <p>Loading your settings…</p>
      ) : (
        <>
          <div class="choice">
            <input
              type="checkbox"
              id="contribute"
              checked={choices.contribute}
              aria-describedby="contribute-hint"
              onChange={(e) => void setChoice({ contribute: e.currentTarget.checked })}
            />
            <label for="contribute">
              Share new or changed product data to help keep Foodish accurate
            </label>
            <p id="contribute-hint" class="hint">
              Sends product facts only when they are new to Foodish or differ from its copy, with a
              token that changes daily. Nothing about you is sent.
            </p>
          </div>
          {firefox ? (
            <p id="error-counts-firefox" class="hint">
              Anonymous error counts are Firefox’s “technical and interaction data” choice. Change
              it in about:addons → Foodish → Permissions and data.
            </p>
          ) : (
            <div class="choice">
              <input
                type="checkbox"
                id="error-counts"
                checked={choices.errorCounts}
                aria-describedby="error-counts-hint"
                onChange={(e) => void setChoice({ errorCounts: e.currentTarget.checked })}
              />
              <label for="error-counts">Send anonymous error counts</label>
              <p id="error-counts-hint" class="hint">
                Counts of page fields Foodish failed to read, at most hourly. No product, page or
                user details.
              </p>
            </div>
          )}
          {saveFailed && (
            <p role="alert" class="error">
              Your choice could not be saved. Please try again.
            </p>
          )}
        </>
      )}

      <h3>Contributor ID</h3>
      <p class="hint">
        A random ID kept on this device. Contributions carry a token made from it that changes
        daily. Resetting makes a new ID, so later contributions can’t be linked to earlier ones.
      </p>
      {reset === 'confirm' ? (
        <fieldset class="confirm">
          <legend>Reset your contributor ID? This can’t be undone.</legend>
          <div class="actions">
            <button type="button" ref={confirmRef} onClick={() => void confirmReset()}>
              Yes, reset it
            </button>
            <button
              type="button"
              onClick={() => {
                setReset('idle');
                setTimeout(() => resetRef.current?.focus(), 0);
              }}
            >
              Cancel
            </button>
          </div>
        </fieldset>
      ) : (
        <button type="button" ref={resetRef} onClick={() => setReset('confirm')}>
          Reset contributor ID
        </button>
      )}
      <p role="status" class={reset === 'error' ? 'error' : 'status'}>
        {reset === 'done'
          ? 'Your contributor ID has been reset.'
          : reset === 'error'
            ? 'Your contributor ID could not be reset. Please try again.'
            : ''}
      </p>

      <h3>Product data</h3>
      <p id="sync-line">{syncLine(status)}</p>
      <button type="button" onClick={() => void runSync()} disabled={syncing} aria-busy={syncing}>
        Sync now
      </button>
      <p role="status" class="status">
        {syncMessage}
      </p>
    </Section>
  );
}

// ── Popup ────────────────────────────────────────────────────────────────────

export function Popup(props: PopupProps) {
  const deps: PopupDeps = { ...defaultDeps, ...props.deps };
  const [depsOnce] = useState(deps);
  const firefox = props.browser === 'firefox';
  const [settings, setSettings] = useState<ScoreSettings | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    depsOnce.loadSettings().then(setSettings, () => setSaveFailed(true));
  }, [depsOnce]);

  async function save(next: ScoreSettings): Promise<boolean> {
    setSettings(next);
    try {
      await depsOnce.saveSettings(next);
      setSaveFailed(false);
      return true;
    } catch {
      setSaveFailed(true);
      return false;
    }
  }

  return (
    <main class={props.inTab ? 'tab' : undefined}>
      <h1>Foodish settings</h1>
      {saveFailed && (
        <p role="alert" class="error">
          Your settings could not be saved. Please try again.
        </p>
      )}
      {settings === null ? (
        <p>Loading your settings…</p>
      ) : (
        <>
          <Watchlist
            firefox={firefox}
            inTab={props.inTab === true}
            watchlist={settings.watchlist}
            update={(watchlist) => save({ ...settings, watchlist })}
            deps={depsOnce}
          />
          <Thresholds
            settings={settings}
            update={(change) => void save({ ...settings, ...change })}
          />
        </>
      )}
      <Data firefox={firefox} deps={depsOnce} />
      <nav aria-label="About Foodish">
        <ul class="links">
          <li>
            <a href={LINKS.methodology} target="_blank" rel="noopener noreferrer">
              Methodology
            </a>
          </li>
          <li>
            <a href={LINKS.privacy} target="_blank" rel="noopener noreferrer">
              Privacy
            </a>
          </li>
          <li>
            <a href={LINKS.donate} target="_blank" rel="noopener noreferrer">
              Donate
            </a>
          </li>
        </ul>
      </nav>
    </main>
  );
}
