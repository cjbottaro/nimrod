# Manifest and installation

Install under `.nimrod/extensions/<id>/` in the exact project, or `extensions/<id>/` beside global settings. Use a unique lowercase ID with letters, digits and hyphens (maximum 40 characters); folder and manifest ID must match. Duplicate IDs in both scopes are blocked rather than inheriting another package's settings, associations or approval.

```json
{
  "version": 2,
  "id": "my-nimrod-ui",
  "name": "My Nimrod UI",
  "entry": "extension.tsx",
  "contributes": {
    "cards": true,
    "layout": true,
    "projectBar": true,
    "styles": ["workspace.css"],
    "themes": ["evening.theme.json"]
  }
}
```

Include only contributions you use. `cards`, `layout` and `projectBar` must match fields returned by `activate`. When contributing only styles or themes, omit `entry`; no script or activation is needed. v1 project packages remain supported unchanged for legacy behavior. Files are relative, local and not symlinks. v2 fingerprints cover the manifest and snapshot of scripts, CSS and theme JSON. Approve or deny each installation in the startup **Review extensions** modal or manage it later in **Project settings → Extensions**. Decisions persist across edits and are scoped by project, installation scope and ID.

Activate one package per project window. Where more than one active extension can present the same card or region, project packages precede global packages and IDs sort within each scope. Bundled presentation is the fallback after applicable compatibility paths. CSS cascade specificity still applies.
