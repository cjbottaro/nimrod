# Activation and reload

Export `activate({ project, signal })` by name or export `defineExtension({ activate })` as default. Return the declared contributions and handlers. Keep activation-local mutable state inside `activate`; abort pending work and remove external subscriptions on abort or in optional `dispose()`. Mounted views are shorter-lived: use Solid cleanup for resources owned by a view.

Reload customizations rescans the current project window. Previously approved installations do not require reapproval after edits. A newly discovered package stays inactive until approved. An unapproved or failed package does not execute or provide presentation. Use Project settings → Extensions to see status or disable a package. A reload is not a harness restart and does not send a prompt. Executable packages are trusted webview code, not sandboxed.
