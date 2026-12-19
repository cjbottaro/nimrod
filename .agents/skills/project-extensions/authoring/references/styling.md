# Styling

Declare workspace styles under `contributes.styles`. They apply to descendants of the project workspace shell, not native windows, Settings dialogs or other projects. For styles used only inside your mounted cards or sidebar views, use side-effect CSS imports instead; those are scoped to activation-owned mounts. Prefer your own classes and existing published layout or theme hooks.

Use flat style rules, optionally inside `@media` or `@supports`. No external resources, CSS imports, nesting or selectors that start with a combinator. Keep focus, notices, input and scrolling affordances usable.
