# Adapt Icons

**A dynamic icon theme for VS Code and Cursor that automatically matches your system's accent color.**

Adapt Icons takes a comprehensive set of 2,400+ file and folder icons and converts them to a cohesive monochrome palette derived from your OS accent color. Every icon updates in real time when your system theme changes — no manual configuration needed.

![VS Code](https://img.shields.io/badge/VS%20Code-1.85+-blue)
![Cursor](https://img.shields.io/badge/Cursor-supported-black)
![License](https://img.shields.io/badge/license-MIT-green)

## Screenshots

|  |  |
|---|---|
| ![red](./.img/README/red.png) | ![green](./.img/README/green.png) |
| ![purple](./.img/README/purple.png) | ![yellow](./.img/README/yellow.png) |

## Features

- **System accent detection** — Automatically reads your accent color from KDE Plasma, GNOME, macOS, and Windows
- **Real-time updates** — Icons refresh when you change your system accent color
- **2,400+ icons** — Covers 1,700+ file types and 330+ folder types with dedicated open/closed states
- **Dark mode variants** — Select icons ship with dark variants for better visibility
- **Custom color override** — Set any hex color manually if you prefer
- **Cursor-aware** — Dedicated icons for the `.cursor/` folder, `.cursorrules`, `.cursorignore`, `.cursorindexingignore` and `.mdc` rule files
- **Never modifies its own files** — Works in editors that verify installed extensions, such as Cursor and Grok Build (see [How It Works](#how-it-works))

## Installation

1. Open the **Extensions** view in VS Code (`Ctrl+Shift+X`)
2. Search for **Adapt Icons**
3. Click **Install**
4. Go to **File > Preferences > File Icon Theme** and select **Adapt Icons**

### Cursor

Cursor is built on VS Code and runs VS Code extensions. It installs extensions from [Open VSX](https://open-vsx.org/) rather than the VS Code Marketplace:

1. Open the **Extensions** view in Cursor (`Ctrl+Shift+X` / `Cmd+Shift+X`) and search for **Adapt Icons**, or
2. Install a packaged `.vsix` directly:

   ```bash
   cursor --install-extension adapt-vscode-icons-0.12.0.vsix
   ```

   (or drag the `.vsix` onto the Extensions view, or use **Extensions: Install from VSIX...** from the Command Palette)

Then pick **Adapt Icons** under **Preferences: File Icon Theme**.

## Usage

Select **Adapt Icons** as your file icon theme. Adapt Icons detects your system accent color, generates icons in that color and switches to them automatically. There is nothing else to configure.

Your icons appear as a second icon theme, **Adapt Icons (Accent)**, which comes from a small companion extension that Adapt Icons generates and installs for you (see [How It Works](#how-it-works)). It also appears in your Extensions view.

### Commands

Open the Command Palette (`Ctrl+Shift+P`) and type:

| Command | Description |
|---------|-------------|
| `Adapt Icons: Refresh from System Accent` | Manually re-detect your system accent color and regenerate icons |
| `Adapt Icons: Set Custom Accent Color` | Override the system color with a custom hex value (e.g. `#3daee9`) |
| `Adapt Icons: Remove Accent Icons (Use Static Theme)` | Uninstall the generated companion, switch to the static theme and turn off `adaptIcons.exactAccent` |
| `Adapt Icons: Debug Info` | Show diagnostic information about the current state |

### Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `adaptIcons.accentColor` | `""` (empty) | Custom accent color in hex. Leave empty to auto-detect from your system. |
| `adaptIcons.exactAccent` | `true` | Use icons in your exact accent through the generated **Adapt Icons (Accent)** companion. When off, the static **Adapt Icons** theme (default accent) is used and the companion is uninstalled. |

## Supported Platforms

| Platform | Detection Method |
|----------|-----------------|
| **KDE Plasma** | `kreadconfig5` / `kreadconfig6` + file watcher |
| **GNOME** | `gsettings` accent color preference |
| **GTK** | `gtk-3.0` / `gtk-4.0` CSS parsing |
| **macOS** | `AppleAccentColor` from system defaults |
| **Windows** | DWM accent color from the Windows Registry |

If detection fails or your DE is unsupported, the extension falls back to a default blue (`#5B9BD5`). You can always set a custom color manually.

## How It Works

Adapt Icons uses a luminance-based color mapping algorithm to convert the source icon set into your accent color palette:

1. Source SVGs use a predefined set of neutral gray tones at different luminance levels
2. On activation, the extension detects your system accent color
3. Each icon's fill and stroke colors are remapped to accent-derived tones that preserve the original visual depth
4. The generated icons are packaged and installed as a companion extension, and the editor's icon theme is switched to it

Icons are only regenerated when the accent color actually changes.

### Why a companion extension?

Editors such as Cursor and Grok Build verify the files of installed extensions and block an extension whose files have changed. An icon theme can only use files inside the extension that contributes it, so Adapt Icons cannot recolor icons in place, and cannot point its theme at files elsewhere.

Instead:

- **Adapt Icons** ships a static icon theme, **Adapt Icons**, built from the default accent (`#5B9BD5`). Its installed files never change.
- For any other accent, it generates a small extension, **Adapt Icons (Accent)** (`Tone.adapt-vscode-icons-accent`), with no code: just the recolored icons and an icon theme. It is built in memory, handed to the editor's own extension installer as a `.vsix` in Adapt Icons' global storage (deleted afterwards), and the icon theme is switched to it.
- When the accent changes, a new version of the companion is installed. Each version is installed into a new folder, so no installed file is ever modified, and the editor reloads the icons straight away.

Notes:

- Nothing is installed unless an Adapt Icons theme is selected (or you run **Refresh from System Accent**).
- If the editor refuses to install the companion (for example because of an `extensions.allowed` policy), Adapt Icons falls back to the static theme and tells you why. Turn off `adaptIcons.exactAccent` to stop it trying.
- The companion depends on Adapt Icons, so the editor will not quietly leave it behind when you uninstall Adapt Icons. Run **Remove Accent Icons** first, or uninstall both.
- With Settings Sync on, the companion may be listed for your other machines. It is not on any marketplace, so it cannot be installed from there; Adapt Icons generates one on each machine for that machine's accent.

## Building & Publishing

```bash
npm install
npm run package          # builds adapt-vscode-icons-<version>.vsix
npm run publish:vscode   # VS Code Marketplace (needs a VSCE_PAT)
npm run publish:openvsx  # Open VSX, used by Cursor, VSCodium, etc. (needs an OVSX_PAT)
```

Cursor installs extensions from Open VSX, so publish there for the extension to be found in Cursor's Extensions view.

### Releasing with GitHub Actions

`.github/workflows/publish.yml` packages the extension and publishes it to both registries. It needs two repository secrets (**Settings → Secrets and variables → Actions**):

| Secret | Where to get it |
|--------|-----------------|
| `VSCE_PAT` | Azure DevOps personal access token, organization **All accessible organizations**, scope **Marketplace → Manage** |
| `OVSX_PAT` | [open-vsx.org](https://open-vsx.org/user-settings/tokens) access token (the `Tone` namespace must exist and belong to you) |

`npm run compile` (run automatically before packaging) builds the static `icons/` folder and `themes/adapt-icons.json` from `icons-src/` with the default accent (`scripts/build-icons.js`). Both are build output and are not committed.

Then bump `version` in `package.json`, add a CHANGELOG entry, and push a matching tag:

```bash
git tag v0.12.0 && git push origin v0.12.0
```

The workflow can also be run manually from the **Actions** tab, with a choice of registries. Versions already on a registry are skipped, so re-running is safe.

## License

[MIT](LICENSE.md) &copy; Antonis Aristeidou
