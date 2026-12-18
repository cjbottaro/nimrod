# Starter package

For an entirely declarative project customization, use `.nimrod/extensions/shell-style/extension.json`:

```json
{"version":2,"id":"shell-style","name":"Shell style","contributes":{"styles":["workspace.css"]}}
```

Put `workspace.css` beside it. A package that also mounts a card would add an entry, declare `cards: true` and return a card list from activate; it can keep the same CSS declaration. Choose a new ID when making a separate extension. See `nimrod extension cards` and `nimrod extension layout` for the relevant contracts.
