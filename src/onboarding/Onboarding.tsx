/**
 * Install-time onboarding and consent screen (#19). Contribution is on by default (#18) and
 * shown pre-ticked; on Chrome, so is "Send anonymous error counts" (#46). On Firefox the error
 * counts are the optional technicalAndInteraction data-collection permission, chosen in
 * Firefox's own install prompt, so this screen only explains where to change it.
 *
 * Every change is saved straight away, so closing the tab without pressing Done keeps what
 * the screen shows. The copy must match README.md ("What leaves your device") and
 * docs/privacy.md.
 */
import { useEffect, useState } from 'preact/hooks';
import { getContributeEnabled, setContributeEnabled } from '@/src/contribute/settings';
import { getSendErrorCounts, setSendErrorCounts } from '@/src/telemetry/consent';

export const PRIVACY_POLICY_URL = 'https://foodish.fyi/privacy';

export interface OnboardingSettings {
  getContribute: () => Promise<boolean>;
  setContribute: (value: boolean) => Promise<void>;
  getErrorCounts: () => Promise<boolean>;
  setErrorCounts: (value: boolean) => Promise<void>;
}

export const defaultSettings: OnboardingSettings = {
  getContribute: getContributeEnabled,
  setContribute: setContributeEnabled,
  getErrorCounts: getSendErrorCounts,
  setErrorCounts: setSendErrorCounts,
};

/** Close this tab. tabs.getCurrent needs no permission; window.close is the fallback. */
export async function closeOnboardingTab(): Promise<void> {
  try {
    const tab = await browser.tabs.getCurrent();
    if (tab?.id !== undefined) {
      await browser.tabs.remove(tab.id);
      return;
    }
  } catch {
    // Fall through.
  }
  window.close();
}

export interface OnboardingProps {
  /** Target browser, as in import.meta.env.BROWSER. */
  browser: string;
  settings?: OnboardingSettings;
  close?: () => void | Promise<void>;
}

interface Choices {
  contribute: boolean;
  errorCounts: boolean;
}

function ErrorCountsWhen({ firefox }: { firefox: boolean }) {
  if (firefox) {
    return (
      <>
        With your consent (the optional “technical and interaction data” choice when you installed),
        at most hourly, aggregated
      </>
    );
  }
  return <>When “Send anonymous error counts” is on (the default), at most hourly, aggregated</>;
}

function DataTable({ firefox }: { firefox: boolean }) {
  return (
    <table>
      <caption class="visually-hidden">What leaves your device</caption>
      <thead>
        <tr>
          <th scope="col">Data</th>
          <th scope="col">When</th>
          <th scope="col">Linked to you?</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">Product record (identity, ingredients, nutrition)</th>
          <td>When contribution is on (the default), only when new or changed</td>
          <td>No: a token that rotates daily</td>
        </tr>
        <tr>
          <th scope="row">Confirmation that a pending record matches</th>
          <td>When contribution is on, only for pending records</td>
          <td>No: a token that rotates daily</td>
        </tr>
        <tr>
          <th scope="row">Count of page fields Foodish failed to read</th>
          <td>
            <ErrorCountsWhen firefox={firefox} />
          </td>
          <td>No</td>
        </tr>
        <tr>
          <th scope="row">Daily dataset download</th>
          <td>Daily</td>
          <td>Cloudflare sees your IP address, as with any download</td>
        </tr>
      </tbody>
    </table>
  );
}

export function Onboarding(props: OnboardingProps) {
  const settings = props.settings ?? defaultSettings;
  const close = props.close ?? closeOnboardingTab;
  const firefox = props.browser === 'firefox';
  const [choices, setChoices] = useState<Choices | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    Promise.all([settings.getContribute(), settings.getErrorCounts()]).then(
      ([contribute, errorCounts]) => setChoices({ contribute, errorCounts }),
      // Storage unreadable: show the defaults, which are also what applies.
      () => setChoices({ contribute: true, errorCounts: true }),
    );
  }, [settings]);

  async function save(next: Choices): Promise<boolean> {
    try {
      await settings.setContribute(next.contribute);
      if (!firefox) await settings.setErrorCounts(next.errorCounts);
      setSaveFailed(false);
      return true;
    } catch {
      setSaveFailed(true);
      return false;
    }
  }

  function update(change: Partial<Choices>) {
    if (!choices) return;
    const next = { ...choices, ...change };
    setChoices(next);
    void save(next);
  }

  async function done() {
    if (choices && !(await save(choices))) return;
    await close();
  }

  return (
    <main>
      <h1>Welcome to Foodish</h1>
      <p>
        Foodish shows how processed each product is on Coles and Woolworths online, and flags
        additives with the evidence behind each flag. It also shows how much of your cart’s energy
        comes from ultra-processed food.
      </p>
      <p>
        Scoring runs on your device, using a copy of the product data that Foodish downloads each
        day.
      </p>

      <h2>What leaves your device</h2>
      <DataTable firefox={firefox} />
      <p>
        What never leaves your device: your cart, your browsing history, your watch-lists, your
        settings and your install ID.
      </p>

      <h2>Your choices</h2>
      {choices === null ? (
        <p>Loading your settings…</p>
      ) : (
        <fieldset>
          <legend class="visually-hidden">Your choices</legend>
          <div class="choice">
            <input
              type="checkbox"
              id="contribute"
              checked={choices.contribute}
              aria-describedby="contribute-hint"
              onChange={(e) => update({ contribute: e.currentTarget.checked })}
            />
            <label for="contribute">
              Share new or changed product data to help keep Foodish accurate
            </label>
            <p id="contribute-hint" class="hint">
              Sends the product facts from pages you open (ingredients, allergens, nutrition and
              similar) only when they are new to Foodish or differ from its copy, and confirms
              pending records. Each send carries a token that changes daily. Nothing about you is
              sent.
            </p>
          </div>
          {firefox ? (
            <p id="error-counts-firefox" class="choice">
              Anonymous error counts (counts of page fields Foodish failed to read) are the
              “technical and interaction data” choice in Firefox’s install prompt. You can change it
              in about:addons → Foodish → Permissions and data.
            </p>
          ) : (
            <div class="choice">
              <input
                type="checkbox"
                id="error-counts"
                checked={choices.errorCounts}
                aria-describedby="error-counts-hint"
                onChange={(e) => update({ errorCounts: e.currentTarget.checked })}
              />
              <label for="error-counts">Send anonymous error counts</label>
              <p id="error-counts-hint" class="hint">
                Counts of page fields Foodish failed to read, sent at most hourly, so it can be
                fixed when a retailer changes its website. No product, page or user details. Foodish
                works the same without them.
              </p>
            </div>
          )}
        </fieldset>
      )}
      <p>
        Your choices are saved as you make them. You can change them later in Foodish’s settings.
      </p>
      {saveFailed && (
        <p role="alert" class="error">
          Your choice could not be saved. Please try again.
        </p>
      )}

      <p>
        <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
          Read the privacy policy
        </a>
      </p>
      <button type="button" onClick={() => void done()} disabled={choices === null}>
        Done
      </button>
    </main>
  );
}
