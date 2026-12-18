/** @nimrod/layout: a synchronous, declarative snapshot, not a mounted view.
 * Only named actions and value bindings stay live. Do not attach event handlers.
 */
import type { Component, JSX } from 'solid-js';

export type SlotName = 'project-bar' | 'session-sidebar' | 'sidebar-resizer' | 'content';
export type ActionName = 'sidebar' | 'reload' | 'delete' | 'settings';
export type TextKey = 'project.name' | 'project.parent' | 'project.path'
  | 'session.title' | 'session.badge' | 'session.badgeTitle' | 'session.harness';
export type VisibilityKey = 'session.present';
export type PartName = 'project-identity' | 'project-name' | 'workspace-label' | 'project-session'
  | 'project-session-separator' | 'project-session-name' | 'mode-badge';

export interface SlotProps { name: SlotName }
export interface SidebarLayoutProps { side?: 'left' | 'right'; class?: string; children: JSX.Element }
export interface ActionProps { name: ActionName; class?: string; children: JSX.Element }
interface Bindings {
  class?: string;
  /** Optional bundled styling hook; use each at most once. */
  part?: PartName;
  title?: TextKey;
  visible?: VisibilityKey;
}
export interface ValueProps extends Bindings { name: TextKey }
export interface GroupProps extends Bindings { as?: 'span' | 'div'; children: JSX.Element }

/** Use each slot once. Place the Project bar outside SidebarLayout. */
export declare const Slot: Component<SlotProps>;
/** Directly contains the sidebar, resizer and content slots in visual order. */
export declare const SidebarLayout: Component<SidebarLayoutProps>;
/** A retained Project bar button. Nimrod owns availability, hints and dispatch. */
export declare const Action: Component<ActionProps>;
/** Project bar text, optionally with a live tooltip and visibility. */
export declare const Value: Component<ValueProps>;
/** Project bar children with optional live tooltip and visibility. */
export declare const Group: Component<GroupProps>;
