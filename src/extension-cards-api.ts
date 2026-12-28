/** Declaration entry for @nimrod/cards. No host implementation imports. */
import type { Component } from 'solid-js';
import type { CardPlugin, CardPluginContext, CardPresentation, CardUpdateState, ToolCardData } from './card-plugin-api';
export type * from './card-plugin-api';

export interface SolidCardProps<Data = ToolCardData> {
  /** Read live props in JSX/accessors, not in destructured setup snapshots. */
  readonly data: Readonly<Data>;
  readonly state: Readonly<CardUpdateState>;
  /** Host capabilities and target document. The slots are managed by this adapter. */
  readonly context: CardPluginContext;
}

export interface SolidCardDefinition<Data> extends Omit<CardPlugin<Data>, 'apiVersion' | 'mount'> {
  /** The host owns the summary row, outer disclosure and raw recovery. */
  readonly Summary?: Component<SolidCardProps<Data>>;
  readonly Body?: Component<SolidCardProps<Data>>;
}

export interface SolidToolCardDefinition extends Omit<SolidCardDefinition<ToolCardData>, 'supports'> {
  /** Defaults to matching the supplied normalized tool names or kinds. */
  supports?(data: Readonly<ToolCardData>): boolean;
}

/** Retained Solid components for a mounted card. Mount/update run outside an open Solid batch. */
export declare function defineSolidCard<Data>(definition: SolidCardDefinition<Data>): CardPlugin<Data>;
export declare function defineSolidToolCard(definition: SolidToolCardDefinition): CardPlugin;

export interface CodeSearchFile { path: string; fragments: readonly string[]; }
export interface WebSource { title: string; url: string; }

export declare function definePresentationPlugin<Data>(definition: {
  id: string;
  supports(data: Readonly<Data>): boolean;
  matches?(data: Readonly<Data>): boolean;
  mount(context: CardPluginContext): { update(data: Readonly<Data>, state: Readonly<CardUpdateState>): CardPresentation; dispose(): void };
}): CardPlugin<Data>;
export declare function defineToolPlugin(id: string, tools: readonly string[], present: (data: Readonly<ToolCardData>, state: Readonly<CardUpdateState>) => CardPresentation): CardPlugin;
export declare function defineKindPlugin(id: string, kinds: readonly string[], present: (data: Readonly<ToolCardData>) => CardPresentation): CardPlugin;
export declare function displayFilePath(path: string, projectDirectory?: string): string;
export declare function operationPreview(document: Document, value: { title: string; description?: string; content?: readonly string[]; notes?: readonly string[]; raw: unknown }): HTMLElement;
export declare function namedToolPresentation(value: { title: string; preview?: string; diffStats?: CardPresentation['diffStats']; sections: CardPresentation['sections'] }): CardPresentation;
export declare function codeSearchText(value: { files: readonly CodeSearchFile[]; totalCount?: number; incomplete?: boolean; notice?: string }): string;
export declare function webUrl(value: unknown): string | undefined;
export declare function displayWebUrl(value: string): string;
export declare function markdownWebLink(label: string, value: string): string;
export declare function constrainWebLinks(root: HTMLElement, baseUrl?: string): void;
export declare function webSearchPresentation(value: { query: string; sections: CardPresentation['sections']; sources?: readonly WebSource[] }): CardPresentation;
export declare function webFetchPresentation(value: { url: string; startIndex?: number; sections: CardPresentation['sections'] }): CardPresentation;
export declare function bindCardValue<T>(read: () => T, apply: (value: T) => void, equals?: (a: T, b: T) => boolean): (force?: boolean) => void;
export declare function filePath(args: unknown): string | undefined;
export declare function fileInputPreview(args: unknown, complete?: boolean): string | undefined;
export declare function searchInputPreview(args: unknown, complete?: boolean): string | undefined;
export declare function argumentRecord(value: unknown): Record<string, unknown> | undefined;
export declare function firstString(value: Record<string, unknown> | undefined, keys: string[]): string | undefined;
export declare function fieldCountPreview(args: unknown, complete: boolean): string | undefined;
export declare function normalizedToolName(name: unknown): string;
export declare function rawToolPresentation(data: Readonly<ToolCardData>): CardPresentation;
export declare function fileReadPresentation(value: { path: string; projectDirectory?: string; range?: string; sections: CardPresentation['sections'] }): CardPresentation;
export declare function searchPresentation(value: { title?: string; query: string; scope?: string | readonly string[]; projectDirectory?: string; glob?: string; sections: CardPresentation['sections'] }): CardPresentation;
export declare function questionAnswerPresentation(value: { question: string; answer: string; sections: CardPresentation['sections'] }): CardPresentation;
export declare function consoleOutputSuffix(live: string, final: string): string | undefined;
export declare function shellPresentation(value: { title: string; command?: string; sections: CardPresentation['sections']; format?: 'console' | 'text' }): CardPresentation;
