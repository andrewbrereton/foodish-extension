import type { ComponentChild } from 'preact';
import { render } from 'preact';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import {
  createShadowRootUi,
  type ShadowRootContentScriptUi,
} from 'wxt/utils/content-script-ui/shadow-root';
import type { ContentScriptAppendMode } from 'wxt/utils/content-script-ui/types';

export interface MountOptions {
  /** Custom element name for the shadow host. Must contain a hyphen, e.g. `foodish-panel`. */
  name: string;
  /** Where to insert the host. A CSS selector, element, or function returning one. */
  anchor: string | Element | (() => Element | null | undefined);
  append?: ContentScriptAppendMode;
  /** The Preact tree to render inside the shadow root. */
  render: () => ComponentChild;
}

/**
 * Mount a Preact tree inside a Shadow DOM so retailer CSS can't leak in and
 * ours can't leak out. The UI is unmounted automatically when the content
 * script context is invalidated (extension reload or update).
 */
export async function mountShadowUi(
  ctx: ContentScriptContext,
  options: MountOptions,
): Promise<ShadowRootContentScriptUi<HTMLElement>> {
  const ui = await createShadowRootUi(ctx, {
    name: options.name,
    position: 'inline',
    anchor: options.anchor,
    append: options.append ?? 'last',
    onMount(container) {
      const root = document.createElement('div');
      container.append(root);
      render(options.render(), root);
      return root;
    },
    onRemove(root) {
      if (root) render(null, root);
      root?.remove();
    },
  });
  ui.mount();
  return ui;
}
