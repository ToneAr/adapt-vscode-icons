/**
 * Companion extension: "Adapt Icons (Accent)".
 *
 * An icon theme can only use files inside the extension that contributes it,
 * and Cursor / Grok Build block extensions whose installed files change. So
 * instead of recoloring the icons inside this extension's folder, the icons
 * for the exact accent are packed into a small, generated extension (a VSIX
 * built in memory and saved to global storage) and installed with the
 * editor's own installer. Every accent change installs a new version of it,
 * into a new folder, so no installed file is ever modified.
 *
 * The companion has no code. It contributes one icon theme and records the
 * accent it was generated for in its package.json (`adaptIcons.accent`).
 */

import * as vscode from 'vscode';
import * as path from 'path';
import { generateIconThemeJson, renderIconSet, serializeIconTheme } from './iconThemeGenerator';
import { createZip, ZipEntry } from './zip';

/** The static theme shipped in this extension (default accent) */
export const STATIC_THEME_ID = 'adapt-icons';
/** The theme contributed by the generated companion (exact accent) */
export const COMPANION_THEME_ID = 'adapt-icons-accent';
export const COMPANION_LABEL = 'Adapt Icons (Accent)';

/** How long to wait for the editor to load a newly installed companion */
const REGISTER_TIMEOUT_MS = 15000;

interface MainManifest {
	publisher: string;
	name: string;
	version: string;
	license?: string;
	engines: { vscode: string };
}

export interface CompanionInfo {
	/** Accent the installed companion was generated for */
	accent: string | null;
	version: string;
}

function mainManifest(context: vscode.ExtensionContext): MainManifest {
	return context.extension.packageJSON as MainManifest;
}

/** Extension id of the companion, e.g. "Tone.adapt-vscode-icons-accent" */
export function getCompanionId(context: vscode.ExtensionContext): string {
	const pkg = mainManifest(context);
	return `${pkg.publisher}.${pkg.name}-accent`;
}

/** The companion as currently loaded by the editor, if installed */
export function getInstalledCompanion(context: vscode.ExtensionContext): CompanionInfo | undefined {
	const extension = vscode.extensions.getExtension(getCompanionId(context));
	if (!extension) {
		return undefined;
	}
	const accent = extension.packageJSON?.adaptIcons?.accent;
	return {
		accent: typeof accent === 'string' ? accent : null,
		version: String(extension.packageJSON?.version ?? ''),
	};
}

/** A version newer than the installed one, so installing it is an update */
function nextVersion(installed: CompanionInfo | undefined): string {
	const installedPatch = installed ? parseInt(installed.version.split('.')[2] ?? '0', 10) || 0 : 0;
	return `1.0.${Math.max(Math.floor(Date.now() / 1000), installedPatch + 1)}`;
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

/**
 * Build the companion VSIX in memory. Reads icons-src/ from this extension;
 * writes nothing.
 */
export function buildCompanionVsix(
	context: vscode.ExtensionContext,
	accent: string,
	version: string,
): Buffer {
	const pkg = mainManifest(context);
	const mainId = `${pkg.publisher}.${pkg.name}`;
	const name = `${pkg.name}-accent`;
	const srcDir = path.join(context.extensionPath, 'icons-src');

	const icons = renderIconSet(srcDir, accent);
	if (icons.size === 0) {
		throw new Error(`No source icons found in ${srcDir}`);
	}
	const theme = generateIconThemeJson(srcDir);

	// Depending on Adapt Icons means the editor will not uninstall Adapt
	// Icons and silently leave this generated extension behind. Skipped when
	// running from source, where the editor would fetch the published Adapt
	// Icons from the marketplace to satisfy the dependency.
	const dependsOnMain = context.extensionMode === vscode.ExtensionMode.Production;
	const description = `Adapt Icons in your accent color (${accent}). Generated and kept up to date by Adapt Icons. ` +
		'To remove it, run "Adapt Icons: Remove Accent Icons".';

	const manifest = {
		name,
		displayName: COMPANION_LABEL,
		description,
		version,
		publisher: pkg.publisher,
		license: pkg.license,
		engines: { vscode: pkg.engines.vscode },
		categories: ['Themes'],
		...(dependsOnMain ? { extensionDependencies: [mainId] } : {}),
		contributes: {
			iconThemes: [
				{ id: COMPANION_THEME_ID, label: COMPANION_LABEL, path: './themes/adapt-icons.json' },
			],
		},
		adaptIcons: { accent, generatedBy: `${mainId}@${pkg.version}` },
	};

	const vsixManifest = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
	<Metadata>
		<Identity Language="en-US" Id="${escapeXml(name)}" Version="${escapeXml(version)}" Publisher="${escapeXml(pkg.publisher)}" />
		<DisplayName>${escapeXml(COMPANION_LABEL)}</DisplayName>
		<Description xml:space="preserve">${escapeXml(description)}</Description>
		<Tags>theme,icon-theme</Tags>
		<Categories>Themes</Categories>
		<GalleryFlags>Public</GalleryFlags>
		<Properties>
			<Property Id="Microsoft.VisualStudio.Code.Engine" Value="${escapeXml(pkg.engines.vscode)}" />
			<Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value="${dependsOnMain ? escapeXml(mainId) : ''}" />
			<Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value="" />
			<Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui,workspace" />
			<Property Id="Microsoft.VisualStudio.Code.LocalizedLanguages" Value="" />
		</Properties>
	</Metadata>
	<Installation>
		<InstallationTarget Id="Microsoft.VisualStudio.Code" />
	</Installation>
	<Dependencies />
	<Assets>
		<Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
		<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
	</Assets>
</PackageManifest>
`;

	const contentTypes = '<?xml version="1.0" encoding="utf-8"?>\n' +
		'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
		'<Default Extension=".json" ContentType="application/json" />' +
		'<Default Extension=".md" ContentType="text/markdown" />' +
		'<Default Extension=".svg" ContentType="image/svg+xml" />' +
		'<Default Extension=".vsixmanifest" ContentType="text/xml" />' +
		'</Types>\n';

	const readme = `# ${COMPANION_LABEL}\n\n${description}\n\n` +
		'This extension was generated on your machine by Adapt Icons, so that the icons can use your exact accent ' +
		'color without Adapt Icons modifying its own installed files.\n';

	const entries: ZipEntry[] = [
		{ name: '[Content_Types].xml', data: contentTypes },
		{ name: 'extension.vsixmanifest', data: vsixManifest },
		{ name: 'extension/package.json', data: JSON.stringify(manifest, null, 2) + '\n' },
		{ name: 'extension/README.md', data: readme },
		{ name: 'extension/themes/adapt-icons.json', data: serializeIconTheme(theme) },
	];
	for (const [iconPath, svg] of icons) {
		entries.push({ name: `extension/${iconPath}`, data: svg });
	}

	return createZip(entries);
}

/** Wait until the editor has loaded the given companion version */
function waitForCompanion(context: vscode.ExtensionContext, version: string): Promise<boolean> {
	const isLoaded = () => getInstalledCompanion(context)?.version === version;

	return new Promise((resolve) => {
		if (isLoaded()) {
			resolve(true);
			return;
		}
		const subscription = vscode.extensions.onDidChange(() => {
			if (isLoaded()) {
				subscription.dispose();
				clearTimeout(timer);
				resolve(true);
			}
		});
		const timer = setTimeout(() => {
			subscription.dispose();
			resolve(isLoaded());
		}, REGISTER_TIMEOUT_MS);
	});
}

/**
 * Generate the companion for an accent and install it.
 *
 * @returns 'ready' when the editor has loaded it, 'needsReload' when it was
 *          installed but the editor only picks it up after a reload.
 * @throws when the editor refuses the installation (for example because of
 *         an extensions.allowed policy).
 */
export async function installCompanion(
	context: vscode.ExtensionContext,
	accent: string,
): Promise<'ready' | 'needsReload'> {
	const version = nextVersion(getInstalledCompanion(context));
	const vsix = buildCompanionVsix(context, accent, version);

	// Global storage, not the extension folder: the VSIX is only a hand-off
	// to the installer and is deleted afterwards.
	await vscode.workspace.fs.createDirectory(context.globalStorageUri);
	const vsixUri = vscode.Uri.joinPath(context.globalStorageUri, `${COMPANION_THEME_ID}-${version}.vsix`);
	await vscode.workspace.fs.writeFile(vsixUri, vsix);

	try {
		await vscode.commands.executeCommand('workbench.extensions.installExtension', vsixUri);
	} finally {
		try {
			await vscode.workspace.fs.delete(vsixUri);
		} catch {
			// Leftover file in global storage, harmless
		}
	}

	return (await waitForCompanion(context, version)) ? 'ready' : 'needsReload';
}

/** Uninstall the companion, if installed */
export async function uninstallCompanion(context: vscode.ExtensionContext): Promise<void> {
	if (getInstalledCompanion(context)) {
		await vscode.commands.executeCommand('workbench.extensions.uninstallExtension', getCompanionId(context));
	}
}
