# Actions, metadata and events

Declare actions with ID, label and detail; default scope is session. Project actions have no session. Return matching handlers from `activate` in `actions[id]`; receive `({ session, input }, api)`. An input dialog or row menu must be declared. Throw to report failures. No implicit selected-session fallback.

Return `{ metadata }` from a session action to write a string or JSON object; null clears it. Return `{ refresh: true }` to request refresh. `refresh(sessions, api)` returns indicators keyed by opaque session ID. `observe: "linked"` restricts observations to sessions with metadata. Use declared `refreshSeconds`, `refreshOnSettlement`, or declared lifecycle events (opened, closed, settled) with `onEvent`. Settlement is not a claim about a tool or its success.
