# Sidebar collections

Declare `sidebar.label` and implement `list(api)`. Return items with stable string IDs, title, detail, group and sessionName. Optional createdAt is Unix milliseconds; attention marks actionable items. Keep item data bounded and JSON. Return optional `ui.Toolbar`, `ui.Item` and `ui.Session` for v2 views. Item and Session run inside host buttons: do not nest controls. Use the host's UI primitives for common fields.

Link by storing the exact item ID as string session metadata. Multiple sessions can link to the same item. Never create sessions from polling. An optional `sidebar.refreshAction` names an input-free project action returning `{ refresh: true }`.
