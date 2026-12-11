# Changelog

All notable changes to Adapt Icons will be documented in this file.

## [0.12.0] - 2026-12-11

### Fixed
- Adapt Icons no longer modifies its own install folder, so Cursor and Grok Build no longer block it for changed extension files (#9). No more regenerated SVGs, rewritten theme JSON (with a per-run nonce) or cache files in the extension folder.

### Changed
- Icons in your exact accent now come from a generated companion extension, **Adapt Icons (Accent)**, which Adapt Icons builds and installs with the editor's extension installer, and reinstalls (as a new version) when the accent changes. Adapt Icons switches the icon theme to it automatically.
- The **Adapt Icons** theme itself is now static, built at package time from the default accent `#5B9BD5`. It is used for the default accent, as a fallback when the companion cannot be installed, and when `adaptIcons.exactAccent` is off.
- Icons are only generated while an Adapt Icons theme is selected, or when you run **Refresh from System Accent**.

### Added
- `adaptIcons.exactAccent` setting (on by default) and **Adapt Icons: Remove Accent Icons (Use Static Theme)** command

## [0.11.0] - 2026-12-01

### Changed
- Republished to refresh registry signatures; no functional changes

## [0.10.0] - 2026-11-24

### Added
- Cursor support, and icons for the `.cursor` folder, `.cursorrules`, `.cursorignore`, `.cursorindexingignore` and `.mdc` rule files
- Published to Open VSX, so the extension can be installed from Cursor's Extensions view
