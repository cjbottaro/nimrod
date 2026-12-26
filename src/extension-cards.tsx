/** Runtime exports of @nimrod/cards. All components use the host's Solid client. */
import { catchError, createComponent, createEffect, createMemo, createRenderEffect, createRoot, createSignal, on, onCleanup, type Component } from 'solid-js';
import { insert } from 'solid-js/web';
import type { CardPlugin, CardPluginContext, CardPluginInstance, CardUpdateState } from './card-plugin-api';
import { normalizedToolName } from './card-plugin-ui';
import type { SolidCardDefinition, SolidCardProps, SolidToolCardDefinition } from './extension-cards-api';

export type * from './card-plugin-api';
export { bindCardValue } from './pi/card-shell';
export { fileInputPreview, filePath, searchInputPreview } from './pi/card-plugins/tool-input';
export type { SolidCardDefinition, SolidCardProps, SolidToolCardDefinition, CodeSearchFile, WebSource } from './extension-cards-api';
export {
  argumentRecord, codeSearchText, consoleOutputSuffix, constrainWebLinks,
  defineKindPlugin, definePresentationPlugin, defineToolPlugin, displayFilePath, displayWebUrl,
  fieldCountPreview, fileReadPresentation, firstString, markdownWebLink, namedToolPresentation,
  normalizedToolName, operationPreview, questionAnswerPresentation, rawToolPresentation,
  searchPresentation, shellPresentation, webFetchPresentation, webSearchPresentation, webUrl,
} from './card-plugin-ui';

export function defineSolidCard<Data>(definition: SolidCardDefinition<Data>): CardPlugin<Data> {
  const { Summary, Body, ...plugin } = definition;
  return { ...plugin, apiVersion: 2, mount: context => mountSolidCard(context, Summary, Body) };
}

export function defineSolidToolCard(definition: SolidToolCardDefinition): CardPlugin {
  return defineSolidCard({ ...definition, supports: data => definition.supports ? definition.supports(data)
    : !!(definition.tools?.includes(normalizedToolName(data.name)) || (data.kind && definition.kinds?.includes(data.kind))) });
}

function mountSolidCard<Data>(context: CardPluginContext,
  Summary?: Component<SolidCardProps<Data>>, Body?: Component<SolidCardProps<Data>>): CardPluginInstance<Data> {
  type Snapshot = { data: Readonly<Data>; state: Readonly<CardUpdateState> };
  let publish: ((next: Snapshot) => Snapshot) | undefined;
  let releaseRoot: (() => void) | undefined;
  let committed: Snapshot | undefined;
  let disposed = false, publishing = false;
  let failure: { error: unknown } | undefined;

  function fail(error: unknown) {
    if (disposed || failure) return;
    failure = { error };
    // During a host update, rethrow from that update. For a later reactive
    // failure (e.g. local component state), use the same host recovery path.
    if (!publishing) context.mutate(() => { throw error; });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    const release = releaseRoot;
    releaseRoot = undefined;
    publish = undefined;
    committed = undefined;
    failure = undefined;
    if (!release) return;
    try { release(); }
    finally {
      if (Summary) context.summary.replaceChildren();
      if (Body) context.body.replaceChildren();
    }
  }

  function mountSlot(slot: HTMLElement, component: Component<SolidCardProps<Data>> | undefined, props: SolidCardProps<Data>) {
    if (!component || disposed) return;
    const content = createComponent(component, props);
    if (content && typeof content === 'object' && 'then' in content && typeof content.then === 'function') {
      void Promise.resolve(content).catch(() => {});
      throw new Error('Card components must render synchronously');
    }
    if (!disposed) insert(slot, content);
  }

  return { update(data, state) {
    if (disposed || context.signal.aborted) return;
    const next = { data, state };
    publishing = true;
    try {
      if (publish) publish(next);
      else createRoot(release => {
        // Capture the disposer before any extension code. A partial first
        // render must not leak effects or leave content in the host's slots.
        releaseRoot = release;
        catchError(() => {
          const [snapshot, setSnapshot] = createSignal(next);
          publish = setSnapshot;
          const props: SolidCardProps<Data> = Object.freeze({ get data() { return snapshot().data; },
            get state() { return snapshot().state; }, context });
          mountSlot(context.summary, Summary, props);
          if (Body) {
            const visible = createMemo(() => !snapshot().state.summaryOnly);
            createRenderEffect(on(visible, open => {
              if (!open) return;
              onCleanup(() => context.body.replaceChildren());
              mountSlot(context.body, Body, props);
            }));
          }
          if (!disposed) createEffect(() => { committed = snapshot(); });
        }, fail);
      }, null);
      if (failure) throw failure.error;
      // Solid has no public flushSync for an already open batch. Do not let
      // stale slots escape to host scroll anchoring or raw-output inspection.
      if (!disposed && committed !== next) throw new Error('Solid card updates must run outside an open Solid batch');
    } catch (error) {
      try { dispose(); } catch { /* Preserve the original render failure for the host. */ }
      throw error;
    } finally { publishing = false; }
  }, dispose };
}
