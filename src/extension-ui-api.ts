/** Public @nimrod/ui declarations. Components run inside Nimrod's Solid owner. */
import type { Component, JSX } from 'solid-js';
import type { SidebarItem } from './extension-api';

export interface ToolbarProps {
  /** True while fetching, including quiet background refreshes. */
  readonly loading: boolean;
  readonly error?: string;
  readonly count: number;
  readonly attention: number;
}
export interface ItemProps {
  readonly item: Readonly<SidebarItem>;
  readonly group: string;
  readonly expanded: boolean | undefined;
}
export interface SessionProps {
  readonly item: Readonly<SidebarItem>;
  readonly selected: boolean;
  readonly open: boolean;
  /** Current model, or last known at Close; absent when the harness has not reported one. */
  readonly model?: string;
}
export interface ExtensionViews {
  Toolbar?: Component<ToolbarProps>;
  /** Presentational children of the host's disclosure/creation button. */
  Item?: Component<ItemProps>;
  /** Presentational children of the host's switch/resume button. */
  Session?: Component<SessionProps>;
}

export interface LayoutProps { children?: JSX.Element; class?: string }
export declare const Row: Component<LayoutProps>;
export declare const Column: Component<LayoutProps>;
export declare const Spacer: Component;
export declare const Badge: Component<LayoutProps>;
/** Toolbar only. ID is local to this extension; dispatch uses the action registry. */
export declare const ActionButton: Component<{ action: string; children?: JSX.Element; class?: string }>;
export declare const RefreshButton: Component<{ iconOnly?: boolean }>;
/** Item-only fields. */
export declare const ItemTitle: Component;
export declare const ItemDetail: Component;
/** Session-only fields. These are live host bindings, not copies of a snapshot. */
export declare const SessionStatus: Component;
export declare const SessionName: Component;
export declare const SessionHarness: Component;
export declare const SessionAge: Component;
