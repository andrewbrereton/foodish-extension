import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchNavigation } from '../../src/extract/navigation';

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
  const watcher = watchNavigation({ onPageChange, win: win as never });
  return { win, events, document, onPageChange, watcher };
}

beforeEach(() => {
  vi.useFakeTimers();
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
    const { win, events, document, onPageChange } = setup();
    win.location.href = 'https://www.coles.com.au/product/x-123';
    events.dispatchEvent(new Event('popstate'));
    vi.advanceTimersByTime(100);
    document.title = 'Product X';
    vi.advanceTimersByTime(100);
    events.dispatchEvent(new Event('popstate')); // t=200: restarts the debounce
    vi.advanceTimersByTime(200);
    events.dispatchEvent(new Event('popstate')); // t=400
    vi.advanceTimersByTime(100); // t=500: the poll sees the change and restarts it again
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

  it('fires when the JSON-LD changes after the URL already did (the poll reads it)', () => {
    const { win, document, onPageChange } = setup();
    win.location.href = 'https://www.coles.com.au/product/x-123';
    vi.advanceTimersByTime(750);
    expect(onPageChange).toHaveBeenCalledTimes(1);
    const script = document.querySelector('script') as Element;
    script.textContent = '{"sku":"123"}';
    vi.advanceTimersByTime(750);
    expect(onPageChange).toHaveBeenCalledTimes(2);
  });

  it('fires when a JSON-LD script appears in the body, inside a wrapper', () => {
    const { win, document, onPageChange } = setup();
    win.location.href = 'https://www.coles.com.au/product/x-123';
    vi.advanceTimersByTime(750);
    expect(onPageChange).toHaveBeenCalledTimes(1);
    const wrapper = document.createElement('section');
    wrapper.innerHTML = '<script type="application/ld+json">{"sku":"123"}</script>';
    (document.body as Element).appendChild(wrapper);
    vi.advanceTimersByTime(750);
    expect(onPageChange).toHaveBeenCalledTimes(2);
  });

  it('fires when only the title changes', () => {
    const { document, onPageChange } = setup();
    document.title = 'Page B';
    vi.advanceTimersByTime(750);
    expect(onPageChange).toHaveBeenCalledOnce();
  });

  it('ignores unrelated DOM changes and signals that change nothing', () => {
    const { events, document, onPageChange } = setup();
    (document.getElementById('x') as Element).textContent = 'changed';
    events.dispatchEvent(new Event('popstate')); // URL unchanged
    vi.advanceTimersByTime(5000);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it('does not fire when a change is undone before the debounce settles', () => {
    const { document, onPageChange } = setup();
    document.title = 'Loading…';
    vi.advanceTimersByTime(500); // the poll sees it and schedules a check
    document.title = 'Page A';
    vi.advanceTimersByTime(5000);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  it('stops everything on dispose', () => {
    const { win, events, document, onPageChange, watcher } = setup();
    win.location.href = 'https://www.coles.com.au/product/x-123';
    vi.advanceTimersByTime(600); // poll has scheduled a check
    watcher.dispose();
    watcher.dispose(); // idempotent
    vi.advanceTimersByTime(5000);
    events.dispatchEvent(new Event('popstate'));
    document.title = 'Other';
    vi.advanceTimersByTime(5000);
    expect(onPageChange).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
