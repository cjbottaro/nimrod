/** Public host capabilities. The optional UI contract has no runtime dependency here. */
import type { Component } from 'solid-js';
import type { ExtensionCard } from './card-plugin-api';
import type { ExtensionViews } from './extension-ui-api';
export type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };
export type Metadata = string | { readonly [key: string]: Json };
export interface ExtensionSession {
  readonly id: string;
  readonly title: string;
  readonly harness: string;
  readonly metadata?: Metadata;
}
export type LifecycleEvent = 'opened' | 'closed' | 'settled';
export interface ExtensionAction {
  id: string; label: string; detail: string; input?: string;
  scope?: 'project' | 'session'; rowMenu?: boolean; requiresMetadata?: boolean;
}
export interface ExtensionSetting {
  id: string; label: string; description: string; default?: string; choices?: string[];
}
export interface Executable { executable: string; pathSetting: string }
export interface ExtensionContributions {
  styles?: string[];
  themes?: string[];
  cards?: true;
  layout?: true;
  projectBar?: true;
}
export type ExtensionManifest = ({ version: 1; entry?: never; contributes?: never } |
  { version: 2; entry?: string; contributes?: ExtensionContributions }) & {
  id: string; name: string;
  actions?: ExtensionAction[]; settings?: ExtensionSetting[];
  processes?: Record<string, Executable>;
  refreshSeconds?: number; refreshOnSettlement?: boolean;
  /** refreshAction is a local, input-free project action ID, not a handler or namespaced shortcut ID. */
  sidebar?: { label: string; refreshAction?: string; search?: boolean };
  observe?: 'all' | 'linked'; events?: LifecycleEvent[];
}
export interface Indicator {
  icon: 'check' | 'x' | 'sync' | 'status';
  tone: 'muted' | 'green' | 'red' | 'purple' | 'amber';
  label: string; path?: string; href?: string;
}
/** Each linked session stores the item's stable ID as string metadata. */
export interface SidebarItem {
  id: string;
  title: string;
  detail: string;
  /** Enables title editing for this item when the extension implements editItemTitle. */
  titleEdit?: { readonly value: string; readonly prefix?: string; readonly label?: string };
  /** Items with the same group share a collection subtab. */
  group: string;
  /** Unix milliseconds. Unlinked items sort newest first; undated items retain list order. */
  createdAt?: number;
  /** Editable initial name in the linked-session form for harnesses that support naming. */
  sessionName: string;
  /** Collection-only label when a linked title exactly matches sessionName. */
  sessionLabel?: string;
  /** Bounded JSON for custom view props. Never used for session lookup. */
  data?: Readonly<Record<string, Json>>;
  attention?: boolean;
  indicators?: Indicator[];
}
export interface RowResult { id: string; indicators: Indicator[]; error?: string }
export interface ExtensionApi {
  readonly signal: AbortSignal;
  readonly settings: Readonly<Record<string, string>>;
  exec(name: string, args: string[]): Promise<{ stdout: string; code: number | null }>;
}
export interface ActionResult { refresh?: boolean; metadata?: Metadata | null; pickCollectionItem?: true }
type Async<T> = T | Promise<T>;
export interface ExtensionInstance {
  /** Solid composition slots for version 2 packages only. */
  ui?: ExtensionViews;
  cards?: readonly ExtensionCard[];
  layout?: Component;
  projectBar?: Component;
  list?(api: ExtensionApi): Async<readonly SidebarItem[]>;
  /** Persist an explicit edit. Throw on failure; return the authoritative value if it differs. */
  editItemTitle?(item: Readonly<SidebarItem>, title: string, api: ExtensionApi): Async<string | void>;
  readItemDetails?(item: Readonly<SidebarItem>, api: ExtensionApi): Async<Readonly<Record<string, Json>>>;
  actions?: Record<string, (target: { session?: ExtensionSession; input?: string }, api: ExtensionApi) => Async<ActionResult | void>>;
  refresh?(sessions: readonly ExtensionSession[], api: ExtensionApi): Async<readonly RowResult[]>;
  onEvent?(event: LifecycleEvent, session: ExtensionSession, api: ExtensionApi): Async<void>;
  dispose?(): void;
}
export interface ActivationContext {
  readonly project: string;
  readonly signal: AbortSignal;
}
export interface ExtensionModule {
  activate(context: ActivationContext): Async<ExtensionInstance>;
}
