# Solid views

Use reactive props in JSX/accessors, not destructured snapshots. Keep view cleanup in the component owner. The host supplies sidebar view props and primitives from `@nimrod/ui`; use nested components only where they do not duplicate native behavior. Cards use their own mounted adapter and layout components are synchronous, inert snapshots rather than live views.
