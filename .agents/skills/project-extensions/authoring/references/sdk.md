# SDK and editor support

Use `@nimrod/sdk` for extension types and `defineExtension`, `@nimrod/ui` for sidebar primitives, `@nimrod/cards` for cards and `@nimrod/layout` for layout placeholders. The app supplies the Solid client and supports static imports of `solid-js`, `solid-js/store` and `solid-js/web`. No local bundler, dependency installation, dynamic imports, cycles or top-level await. Use relative imports for package scripts and side-effect CSS.

The app ships an `extension-sdk/tsconfig.json` beside these customization resources for editor-only type checking. Extend it by path from the package's editor tsconfig. No emitted files are needed.
