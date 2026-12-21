/** Public @nimrod/ui declarations. Components run inside Nimrod's Solid owner. */
import type { Component, JSX } from 'solid-js';
import type { Indicator, Json, SidebarItem } from './extension-api';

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
  /** Current or last known model; absent when none has been reported. */
  readonly model?: string;
  readonly modelCached?: boolean;
}
export interface CollectionSession {
  /** Opaque to the extension, scoped to this view. */
  readonly id: string;
  readonly title: string;
  readonly label: string;
  readonly harness: string;
  readonly model?: string;
  /** True when the row displays a last-known value rather than a live report. */
  readonly modelCached?: boolean;
  readonly timestamp?: number;
  readonly open: boolean;
  readonly selected: boolean;
  readonly opening: boolean;
  readonly status: Readonly<{ state: string; label: string; mark: string }>;
}
export interface CollectionRow {
  readonly item: Readonly<SidebarItem>;
  readonly sessions: readonly CollectionSession[];
  readonly creating: boolean;
  readonly canEditTitle: boolean;
  readonly editingTitle: boolean;
}
export interface CollectionProps extends ToolbarProps {
  readonly label: string;
  /** Linked items first in host session order, followed by unlinked items. */
  readonly rows: readonly CollectionRow[];
  /** Initial load or manual refresh, not background polling. */
  readonly refreshing: boolean;
  /** Clock for relative ages. Updates on the host's age tick. */
  readonly now: number;
  /** The latest newly linked session to reveal, if any. */
  readonly reveal?: Readonly<{ itemId: string; sessionId: string }>;
  /** Current detail target; picker selections request a reveal in the unfiltered list. */
  readonly inspection?: Readonly<{ itemId: string; reveal: boolean }>;
  inspectItem(itemId: string): void;
  createSession(itemId: string): Promise<void>;
  openSession(itemId: string, sessionId: string): Promise<void>;
  cancelNavigation(): void;
  editTitle(itemId: string): Promise<void>;
  openIndicator(itemId: string, index: number): void;
}
export interface CollectionPickerProps {
  readonly items: readonly Readonly<SidebarItem>[];
  readonly loading: boolean;
  readonly error?: string;
  choose(itemId: string): void;
}
export interface ItemDetailsProps {
  readonly item: Readonly<SidebarItem>;
  readonly loading: boolean;
  readonly data?: Readonly<Record<string, Json>>;
  readonly error?: string;
  readonly sessions: readonly CollectionSession[];
  readonly now: number;
  readonly canEditTitle: boolean;
  readonly editingTitle: boolean;
  close(): void;
  editTitle(): Promise<void>;
  openSession(sessionId: string): Promise<void>;
  openLink(href: string): void;
  openIndicator(index: number): void;
}
export interface ExtensionViews {
  /** Replaces the panel body; Toolbar, Item and Session are used only as fallback. */
  Collection?: Component<CollectionProps>;
  /** Optional chooser body; the host supplies the modal shell and cancellation. */
  CollectionPicker?: Component<CollectionPickerProps>;
  /** Optional full conversation-area replacement for the inspected item. */
  ItemDetails?: Component<ItemDetailsProps>;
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
/** Toolbar or Collection only. ID is local to this extension. */
export declare const ActionButton: Component<{ action: string; children?: JSX.Element; class?: string }>;
export declare const RefreshButton: Component<{ iconOnly?: boolean }>;
/** Artwork only; the view owns layout, color, label and click target. */
/** Icon-only native clipboard write with transient feedback. */
export declare const CopyButton: Component<{ text: string; label?: string; class?: string }>;
/** Sanitized Markdown. Only absolute HTTP(S) links can open, through the host. */
export declare const Markdown: Component<{ text: string; class?: string }>;
export declare const IndicatorGlyph: Component<{ indicator: Readonly<Indicator>; class?: string }>;
/** Item-only fields. */
export declare const ItemTitle: Component;
export declare const ItemDetail: Component;
/** Session-only fields. These are live host bindings, not copies of a snapshot. */
export declare const SessionStatus: Component;
export declare const SessionName: Component;
export declare const SessionHarness: Component;
export declare const SessionAge: Component;
