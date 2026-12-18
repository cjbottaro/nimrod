# Sidebar collections

Declare `sidebar.label` and implement `list(api)`. Return items with stable string IDs, title, detail, group and sessionName. Optional createdAt is Unix milliseconds; attention marks actionable items. Keep item data bounded and JSON. Return optional `ui.Toolbar`, `ui.Item` and `ui.Session` for v2 views. Item and Session run inside host buttons: do not nest controls. Use the host's UI primitives for common fields.

Link by storing the exact item ID as string session metadata. Multiple sessions can link to the same item. Never create sessions from polling. An optional `sidebar.refreshAction` names an input-free project action returning `{ refresh: true }`. Set `sidebar.search: true` to place local title/detail search alongside the toolbar below the group subtabs. `RefreshButton` accepts `iconOnly` and keeps the action label as its tooltip and accessible name.

For editable items, set `titleEdit: { value, prefix?, label? }` on the item and implement `editItemTitle(item, title, api)`. `value` is the editable text, `prefix` stays outside the editor (for example an item number), and `label` names the editor. Persist only the supplied item ID and return the canonical title if different. The host previews the edit immediately, restores the authoritative title on failure and refreshes after success. Throw a useful error rather than simulating success. No retry or linked-session rename is implied.

Custom `Session` views may read `props.model`. It is the harness-reported current model or the last known model saved on Close. Omit the field from your layout when it is unknown.
