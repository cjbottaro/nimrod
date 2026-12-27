/** Shared immutable transcript records, not a harness protocol or execution schema. */
export interface ContentBlock {
  type: string;
  source?: import('./card-plugin-api').CardSource;
  title?: string;
  kind?: string;
  native?: unknown;
  data?: string;
  mimeType?: string;
  text?: string;
  thinking?: string;
  thinkingComplete?: boolean;
  uiPhase?: "thinking" | "stopped";
  id?: string;
  name?: string;
  arguments?: unknown;
  /** Pi-reported nesting; never inferred from invocation IDs. */
  parentToolCallId?: string;
  nestedCalls?: unknown;
  executionOutput?: string;
  hasStreamingOutput?: boolean;
  resultOutput?: string;
  isError?: boolean;
  toolStatus?: "running" | "finished" | "result";
}

/** Presentation for a tool whose child rows belong in its disclosure. */
export interface ToolGroup {
  status?: 'Running' | 'Completed' | 'Failed' | 'Stopped' | 'Reported';
  summary?: string;
  failure?: string;
}

export interface DisplayMessage {
  /** Saved history is not evidence of live submission delivery. */
  fromHistory?: boolean;
  key: string;
  role: string;
  originLabel?: string;
  /** Original Composer invocation for a correlated skill user turn. */
  skillCommand?: string;
  /** The integration is still looking for this turn's instructions. */
  skillBodyPending?: boolean;
  parallelCluster?: import("./pi/tool-progress").ParallelToolCluster;
  /** Parsed, core-owned immutable inputs for standalone tool envelopes. */
  toolArguments?: unknown;
  parentToolCallId?: string;
  toolNestedCalls?: unknown;
  uiPhase?: "thinking" | "stopped";
  content?: string | ContentBlock[];
  toolCallId?: string;
  toolName?: string;
  toolSource?: import('./card-plugin-api').CardSource;
  customMessage?: import('./card-plugin-api').CustomMessageCardData;
  toolTitle?: string;
  toolGroup?: ToolGroup;
  toolKind?: string;
  toolNative?: unknown;
  isError?: boolean;
  timestamp?: number;
  streaming?: boolean;
  output?: string;
  hasStreamingOutput?: boolean;
  resultOutput?: string;
  toolStatus?: "running" | "finished" | "result";
}
