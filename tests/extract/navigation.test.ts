import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchNavigation } from '../../src/extract/navigation';

/** A stand-in MutationObserver the test triggers by hand (linkedom's reports no targets). */
class FakeObserver {
  static instances: FakeObserver[] = [];
  connected = false;
  constructor(readonly callback: (records: MutationRecord[]) => void) {
    FakeObserver.instances.push(this);
  }
  observe() {
    this.connected = true;
  }
  disconnect() {
    this.connected = false;
  }
  fire(target: Node, addedNodes: Node[] = []) {
    if (this.connected) {
      this.callback([{ target, addedNodes, removedNodes: [] } as unknown as MutationRecord]);
    }
  }
}

function setup() {
  const { document } = parseHTML(
    '<html><head><title>Page A</title><script type="application/ld+json">{"sku":"1"}</script></head><body><div id="x"></div></body></html>',
  );
  const events = new EventTarget();
  const win = {
    location: { href: 'https://www.coles.com.au/search?q=a' },
    document,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  const onPageChange = vi.fn();
  const watcher = watchNavigation({
    onPageChange,
    win: win as never,
    MutationObserver: FakeObserver as never,
  });
  const observer = FakeObserver.instances.at(-1) as FakeObserver;
  return { win, events, document, onPageChange, watcher, observer };
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeObserver.instances = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe('watchNavigation', () => {
  it('does not fire for the starting page', () => {
    const { onPageChange } = setup();
    vi.advanceTimersByTime(5000);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it('fires once, after the poll and debounce, when the URL changes', () => {
    const { win, onPageChange } = setup();
    win.location.href = 'https://www.coles.com.au/product/x-123';
    vi.advanceTimersByTime(500);
    expect(onPageChange).not.toHaveBeenCalled(); // still debouncing
    vi.advanceTimersByTime(250);
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith('https://www.coles.com.au/product/x-123');
    vi.advanceTimersByTime(5000);
    expect(onPageChange).toHaveBeenCalledOnce();
  });

  it('collapses a burst of signals into one call', () => {
    const { win, events, document, onPageChange, observer } = setup();
    win.location.href = 'https://www.coles.com.au/product/x-123';
    events.dispatchEvent(new Event('popstate'));
    vi.advanceTimersByTime(100);
    document.title = 'Product X';
    observer.fire(document.querySelector('title') as Element);
    vi.advanceTimersByTime(200);
    events.dispatchEvent(new Event('popstate'));
    vi.advanceTimersByTime(200); // t=500: the poll sees the new URL and restarts the debounce
    expect(onPageChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(249);
    expect(onPageChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onPageChange).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(5000);
    expect(onPageChange).toHaveBeenCalledOnce();
  });

  it('fires on popstate without waiting for the poll', () => {
    const { win, events, onPageChange } = setup();
    win.location.href = 'https://www.coles.com.au/trolley';
    events.dispatchEvent(new Event('popstate'));
    vi.advanceTimersByTime(250);
    expect(onPageChange).toHaveBeenCalledOnce();
  });

  it('fires when the JSON-LD changes after the URL already did', () => {
    const { win, document, onPageChange, observer } = setup();
    win.location.href = 'https://www.coles.com.au/product/x-123';
    vi.advanceTimersByTime(750);
    expect(onPageChange).toHaveBeenCalledTimes(1);
    const script = document.querySelector('script') as Element;
    script.textContent = '{"sku":"123"}';
    observer.fire(script.firstChild as Node);
    vi.advanceTimersByTime(250);
    expect(onPageChange).toHaveBeenCalledTimes(2);
  });

  it('fires when a JSON-LD script arrives inside an added wrapper element', () => {
    const { win, document, onPageChange, observer } = setup();
    win.location.href = 'https://www.coles.com.au/product/x-123';
    vi.advanceTimersByTime(750);
    expect(onPageChange).toHaveBeenCalledTimes(1);
    const body = document.body as Element;
    const wrapper = document.createElement('section');
    wrapper.innerHTML = '<script type="application/ld+json">{"sku":"123"}</script>';
    body.appendChild(wrapper);
    observer.fire(body, [wrapper]);
    vi.advanceTimersByTime(250);
    expect(onPageChange).toHaveBeenCalledTimes(2);
  });

  it('ignores unrelated mutations and signals that change nothing', () => {
    const { events, document, onPageChange, observer } = setup();
    const div = document.getElementById('x') as Element;
    div.textContent = 'changed';
    observer.fire(div);
    events.dispatchEvent(new Event('popstate')); // URL unchanged
    vi.advanceTimersByTime(5000);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it('stops everything on dispose', () => {
    const { win, events, document, onPageChange, observer, watcher } = setup();
    win.location.href = 'https://www.coles.com.au/product/x-123';
    vi.advanceTimersByTime(600); // poll has scheduled a check
    watcher.dispose();
    watcher.dispose(); // idempotent
    vi.advanceTimersByTime(5000);
    events.dispatchEvent(new Event('popstate'));
    document.title = 'Other';
    observer.fire(document.querySelector('title') as Element);
    vi.advanceTimersByTime(5000);
    expect(onPageChange).not.toHaveBeenCalled();
    expect(observer.connected).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
