/** Internal consumer contract, not a harness protocol or public plugin API. */
export interface StatusAreaControl {
  readonly id: string;
  readonly label: string;
  readonly title: string;
  readonly disabled: boolean;
  readonly readOnly?: boolean;
}
export interface StatusAreaMetricPart {
  readonly text: string;
  readonly title?: string;
  readonly actionId?: string;
}
export interface StatusAreaInformation { readonly label: string; readonly text: string; }
export interface StatusAreaCapabilities {
  /** Missing means unsupported; supported metrics may still have no reported value. */
  readonly metrics?: { readonly label: string };
  readonly information?: boolean;
  readonly backgroundActivity?: boolean;
  readonly queue?: boolean;
}
/**
 * Immutable-by-convention publication through the owning conversation's ordered
 * snapshot channel. Producers retain this object on content-only updates.
 * Controls themselves advertise support: absent = unsupported, disabled =
 * temporarily unavailable. IDs are opaque, session-bound action contributions.
 */
export interface StatusAreaSnapshot {
  readonly capabilities: StatusAreaCapabilities;
  readonly controlsLabel: string;
  readonly controls: readonly StatusAreaControl[];
  readonly backgroundActivity?: string;
  readonly information?: readonly StatusAreaInformation[];
  readonly metrics?: string;
  /** Account quota, not session consumption. Omitted when unreported. */
  readonly quota?: { readonly text: string; readonly title: string };
  /** Optional structured form used when one integration-owned segment is actionable. */
  readonly metricParts?: readonly StatusAreaMetricPart[];
  /** Integration-owned metric detail/units; shared rendering never interprets billing. */
  readonly metricsTitle?: string;
}
