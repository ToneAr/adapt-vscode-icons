/**
 * Adapt Icons - VSCode Extension
 * A dynamic icon theme that converts icons to monochrome using system accent color
 *
 * This extension never modifies its own installed files: Cursor and Grok Build
 * block extensions whose files change after install. It ships a static icon
 * theme ("Adapt Icons", default accent), and icons in the exact accent are
 * delivered by a generated companion extension ("Adapt Icons (Accent)", see
 * companion.ts) that is reinstalled whenever the accent changes.
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import {
	DEFAULT_ACCENT,
	getSystemAccent,
	clearAccentCache,
	startAccentWatcher,
	stopAccentWatcher,
	getWatchPaths,
} from './accentDetector';
import { isValidHex, normalizeHex } from './colorUtils';
import {
	COMPANION_LABEL,
	COMPANION_THEME_ID,
	STATIC_THEME_ID,
	getCompanionId,
	getInstalledCompanion,
	installCompanion,
	uninstallCompanion,
} from './companion';

let statusBarItem: vscode.StatusBarItem | null = null;
let currentAccent: string | null = null;
let watchInterval: NodeJS.Timeout | null = null;
let fileWatchers: fs.FSWatcher[] = [];
let nativeWatcherActive = false;

// Mutex to prevent concurrent companion installs from multiple watchers
let isSyncing = false;
// Set when a sync was requested while one was running
let syncQueued = false;
// Debounce timer for auto-refresh
let autoRefreshDebounceTimer: NodeJS.Timeout | null = null;
const AUTO_REFRESH_DEBOUNCE_MS = 1000;
// Accent whose companion install failed this session, so it is not retried in a loop
let failedAccent: string | null = null;
let lastError: string | null = null;

/**
 * Activate the extension
 */
export function activate(context: vscode.ExtensionContext) {
	console.log('Adapt Icons: Activating...');

	// Create status bar item
	statusBarItem = vscode.window.createStatusBarItem(
		vscode.StatusBarAlignment.Right,
		99,
	);
	statusBarItem.command = 'adaptIcons.refresh';
	context.subscriptions.push(statusBarItem);

	// Register commands
	const refreshCommand = vscode.commands.registerCommand(
		'adaptIcons.refresh',
		() => refreshIcons(context),
	);

	const setAccentCommand = vscode.commands.registerCommand(
		'adaptIcons.setAccent',
		async () => {
			const input = await vscode.window.showInputBox({
				prompt: 'Enter a hex color (e.g., #3daee9) or leave empty to use system accent',
				placeHolder: '#3daee9',
				value: vscode.workspace.getConfiguration('adaptIcons').get<string>('accentColor') || '',
				validateInput: (value) => {
					if (value === '') return null;
					if (!isValidHex(value)) {
						return 'Please enter a valid hex color (e.g., #3daee9)';
					}
					return null;
				},
			});

			if (input !== undefined) {
				const config = vscode.workspace.getConfiguration('adaptIcons');
				// The configuration listener picks up the change and syncs the icons
				await config.update(
					'accentColor',
					input,
					vscode.ConfigurationTarget.Global,
				);
			}
		},
	);

	const removeCommand = vscode.commands.registerCommand(
		'adaptIcons.removeAccentIcons',
		async () => {
			// Turning the setting off makes the configuration listener switch
			// to the static theme and uninstall the companion
			await vscode.workspace
				.getConfiguration('adaptIcons')
				.update('exactAccent', false, vscode.ConfigurationTarget.Global);
			vscode.window.showInformationMessage(
				`Adapt Icons: Removed ${COMPANION_LABEL} and switched to the static Adapt Icons theme. ` +
				'Set "adaptIcons.exactAccent" to true to use your exact accent again.',
			);
		},
	);

	const debugCommand = vscode.commands.registerCommand(
		'adaptIcons.debug',
		() => showDebugInfo(context),
	);

	context.subscriptions.push(refreshCommand, setAccentCommand, removeCommand, debugCommand);

	// Store current accent for change detection
	currentAccent = getConfiguredAccent();

	// Set up watching for system accent changes
	setupWatching(context);

	// Listen for configuration changes
	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration(async (e) => {
			if (e.affectsConfiguration('adaptIcons.exactAccent') && !isExactAccentEnabled()) {
				await disableExactAccent(context);
			}
			if (e.affectsConfiguration('adaptIcons')) {
				// Re-setup watching if config changed
				setupWatching(context);
				currentAccent = getConfiguredAccent();
				syncIcons(context);
			} else if (e.affectsConfiguration('workbench.iconTheme')) {
				// The user may just have picked Adapt Icons
				syncIcons(context);
			}
		}),
	);

	// Bring the icons in line with the current accent
	updateStatusBar(context);
	syncIcons(context);

	console.log('Adapt Icons: Activated successfully');
}

/**
 * Deactivate the extension
 */
export function deactivate() {
	stopWatching();
	if (statusBarItem) {
		statusBarItem.dispose();
		statusBarItem = null;
	}
}

/**
 * Whether icons in the exact accent (the companion extension) are enabled
 */
function isExactAccentEnabled(): boolean {
	return vscode.workspace.getConfiguration('adaptIcons').get<boolean>('exactAccent', true);
}

/**
 * Get the configured accent color (custom or system)
 */
function getConfiguredAccent(): string {
	const config = vscode.workspace.getConfiguration('adaptIcons');
	const customAccent = config.get<string>('accentColor');

	if (customAccent && isValidHex(customAccent)) {
		return normalizeHex(customAccent);
	}

	return normalizeHex(getSystemAccent());
}

/**
 * The active icon theme id
 */
function getIconTheme(): string | undefined {
	return vscode.workspace.getConfiguration('workbench').get<string>('iconTheme') ?? undefined;
}

/**
 * Switch the icon theme, at the level (workspace or user) where it is set
 */
async function setIconTheme(themeId: string): Promise<void> {
	const config = vscode.workspace.getConfiguration('workbench');
	const target = config.inspect<string>('iconTheme')?.workspaceValue !== undefined
		? vscode.ConfigurationTarget.Workspace
		: vscode.ConfigurationTarget.Global;
	await config.update('iconTheme', themeId, target);
}

function isAdaptIconTheme(themeId: string | undefined): boolean {
	return themeId === STATIC_THEME_ID || themeId === COMPANION_THEME_ID;
}

/**
 * Switch to the static theme and uninstall the companion
 */
async function disableExactAccent(context: vscode.ExtensionContext): Promise<void> {
	if (getIconTheme() === COMPANION_THEME_ID) {
		await setIconTheme(STATIC_THEME_ID);
	}
	try {
		await uninstallCompanion(context);
	} catch (error) {
		console.error('Adapt Icons: Failed to uninstall the companion', error);
	}
	updateStatusBar(context);
}

/**
 * Bring the icons in line with the configured accent.
 *
 * - Default accent: the static "Adapt Icons" theme is already exact.
 * - Any other accent: make sure the companion is installed for it, and
 *   switch from the static theme to the companion's theme.
 *
 * Automatic syncs only act when an Adapt Icons theme is selected, so users of
 * other icon themes never get an extension installed behind their back.
 *
 * @param manual user-triggered: show progress and results, retry after failures
 * @param force reinstall even when the companion is already up to date
 */
async function syncIcons(
	context: vscode.ExtensionContext,
	manual = false,
	force = false,
): Promise<void> {
	if (isSyncing) {
		syncQueued = true;
		return;
	}
	isSyncing = true;

	try {
		const accent = getConfiguredAccent();
		const iconTheme = getIconTheme();
		const usingAdapt = isAdaptIconTheme(iconTheme);

		if (!isExactAccentEnabled() || (!usingAdapt && !manual)) {
			return;
		}

		if (accent === normalizeHex(DEFAULT_ACCENT) && !force) {
			// The static theme is generated from the default accent
			if (iconTheme === COMPANION_THEME_ID) {
				await setIconTheme(STATIC_THEME_ID);
			}
			if (manual) {
				await selectAdaptTheme(STATIC_THEME_ID, accent);
			}
			return;
		}

		const installed = getInstalledCompanion(context);
		if (installed?.accent === accent && !force) {
			if (iconTheme !== COMPANION_THEME_ID) {
				await setIconTheme(COMPANION_THEME_ID);
			}
			if (manual) {
				vscode.window.showInformationMessage(`Adapt Icons: Icons already use ${accent}.`);
			}
			return;
		}

		if (!manual && failedAccent === accent) {
			return;
		}

		updateStatusBar(context);
		const result = await vscode.window.withProgress(
			{
				location: manual ? vscode.ProgressLocation.Notification : vscode.ProgressLocation.Window,
				title: `Adapt Icons: Generating icons for ${accent}...`,
				cancellable: false,
			},
			async () => {
				try {
					return await installCompanion(context, accent);
				} catch (error) {
					return error instanceof Error ? error : new Error(String(error));
				}
			},
		);

		if (result instanceof Error) {
			failedAccent = accent;
			lastError = result.message;
			console.error('Adapt Icons: Installing the companion failed', result);
			// Never leave the user on a theme that is not installed
			if (getIconTheme() === COMPANION_THEME_ID && !getInstalledCompanion(context)) {
				await setIconTheme(STATIC_THEME_ID);
			}
			vscode.window
				.showWarningMessage(
					`Adapt Icons: Could not install ${COMPANION_LABEL} for ${accent} (${result.message}). ` +
					'The static Adapt Icons theme, in the default accent, is used instead.',
					'Retry',
					'Use Static Theme',
				)
				.then((choice) => {
					if (choice === 'Retry') {
						syncIcons(context, true);
					} else if (choice === 'Use Static Theme') {
						vscode.workspace
							.getConfiguration('adaptIcons')
							.update('exactAccent', false, vscode.ConfigurationTarget.Global);
					}
				});
			return;
		}

		failedAccent = null;
		lastError = null;

		if (result === 'needsReload') {
			vscode.window
				.showInformationMessage(
					`Adapt Icons: Icons for ${accent} are installed. Reload the window to use them.`,
					'Reload Window',
				)
				.then((selection) => {
					if (selection === 'Reload Window') {
						vscode.commands.executeCommand('workbench.action.reloadWindow');
					}
				});
			return;
		}

		if (!installed && !manual) {
			// First time: explain where the new extension came from
			await selectAdaptTheme(COMPANION_THEME_ID, accent, false);
			vscode.window.showInformationMessage(
				`Adapt Icons: Installed ${COMPANION_LABEL}, a generated companion extension with icons in your accent ` +
				`(${accent}), and switched to it. It is updated automatically when your accent changes.`,
			);
		} else {
			await selectAdaptTheme(COMPANION_THEME_ID, accent, manual);
		}
	} finally {
		isSyncing = false;
		updateStatusBar(context);
		if (syncQueued) {
			syncQueued = false;
			syncIcons(context);
		}
	}
}

/**
 * Select an Adapt theme after generating icons, and tell the user
 */
async function selectAdaptTheme(themeId: string, accent: string, notify = true): Promise<void> {
	if (getIconTheme() !== themeId) {
		await setIconTheme(themeId);
	}
	if (notify) {
		const label = themeId === COMPANION_THEME_ID ? COMPANION_LABEL : 'Adapt Icons';
		vscode.window.showInformationMessage(`Adapt Icons: Using ${label} with ${accent}.`);
	}
}

/**
 * Set up file watching and polling for accent changes
 */
function setupWatching(context: vscode.ExtensionContext) {
	stopWatching();

	const config = vscode.workspace.getConfiguration('adaptIcons');
	const customAccent = config.get<string>('accentColor');

	// Only set up watchers if using system accent (not custom)
	if (customAccent && isValidHex(customAccent)) {
		console.log('Adapt Icons: Using custom accent, skipping system watchers');
		return;
	}

	// Try to start native accent watcher first (most responsive)
	nativeWatcherActive = startAccentWatcher((newAccent: string) => {
		console.log(`Adapt Icons: Native watcher detected accent change to ${newAccent}`);
		if (normalizeHex(newAccent) !== currentAccent) {
			currentAccent = normalizeHex(newAccent);
			refreshIconsAuto(context);
		}
	});

	if (nativeWatcherActive) {
		console.log('Adapt Icons: Native accent watcher started successfully');
	}

	// Set up file watchers for config files as a fallback
	const watchPaths = getWatchPaths();
	for (const watchPath of watchPaths) {
		try {
			const watcher = fs.watch(watchPath, { persistent: false }, () => {
				// Debounce by waiting a short time before refreshing
				setTimeout(() => {
					const newAccent = getConfiguredAccent();
					if (newAccent !== currentAccent) {
						currentAccent = newAccent;
						refreshIconsAuto(context);
					}
				}, 500);
			});
			fileWatchers.push(watcher);
		} catch (err) {
			// File might not exist or not be watchable, that's ok
			console.log(`Adapt Icons: Could not watch ${watchPath}`);
		}
	}

	// Also poll periodically as a final fallback
	// Use a longer interval if native watcher is active
	const pollInterval = nativeWatcherActive ? 10000 : 5000;
	watchInterval = setInterval(() => {
		const config = vscode.workspace.getConfiguration('adaptIcons');
		const customAccent = config.get<string>('accentColor');

		// Only poll if using system accent (not custom)
		if (!customAccent || !isValidHex(customAccent)) {
			clearAccentCache(); // Clear cache to get fresh value
			const newAccent = getConfiguredAccent();
			if (newAccent !== currentAccent) {
				currentAccent = newAccent;
				refreshIconsAuto(context);
			}
		}
	}, pollInterval);
}

/**
 * Stop all watching
 */
function stopWatching() {
	if (watchInterval) {
		clearInterval(watchInterval);
		watchInterval = null;
	}

	// Cancel any pending auto-refresh debounce
	if (autoRefreshDebounceTimer) {
		clearTimeout(autoRefreshDebounceTimer);
		autoRefreshDebounceTimer = null;
	}

	for (const watcher of fileWatchers) {
		try {
			watcher.close();
		} catch {
			// Ignore errors closing watchers
		}
	}
	fileWatchers = [];

	// Stop native accent watchers
	if (nativeWatcherActive) {
		stopAccentWatcher();
		nativeWatcherActive = false;
	}
}

/**
 * Automatically sync icons when the accent changes (no user prompt).
 * Debounced to coalesce rapid-fire triggers from multiple watchers.
 */
function refreshIconsAuto(context: vscode.ExtensionContext) {
	if (autoRefreshDebounceTimer) {
		clearTimeout(autoRefreshDebounceTimer);
	}

	autoRefreshDebounceTimer = setTimeout(() => {
		autoRefreshDebounceTimer = null;
		syncIcons(context);
	}, AUTO_REFRESH_DEBOUNCE_MS);
}

/**
 * Refresh the icons (manual user-triggered refresh)
 */
async function refreshIcons(context: vscode.ExtensionContext) {
	if (isSyncing) {
		vscode.window.showInformationMessage(
			'Adapt Icons: Icon generation already in progress, please wait...',
		);
		return;
	}

	// Cancel any pending auto-refresh debounce
	if (autoRefreshDebounceTimer) {
		clearTimeout(autoRefreshDebounceTimer);
		autoRefreshDebounceTimer = null;
	}

	if (!isExactAccentEnabled()) {
		const choice = await vscode.window.showInformationMessage(
			`Adapt Icons: Icons in your exact accent are turned off ("adaptIcons.exactAccent"). Turn them on?`,
			'Turn On',
		);
		if (choice === 'Turn On') {
			// The configuration listener syncs the icons
			await vscode.workspace
				.getConfiguration('adaptIcons')
				.update('exactAccent', true, vscode.ConfigurationTarget.Global);
		}
		return;
	}

	// Clear accent cache to ensure we get the latest system accent
	clearAccentCache();
	currentAccent = getConfiguredAccent();

	const installed = getInstalledCompanion(context);
	let force = false;
	if (installed?.accent === currentAccent && getIconTheme() === COMPANION_THEME_ID) {
		const choice = await vscode.window.showInformationMessage(
			`Adapt Icons: Already using ${currentAccent}. Regenerate anyway?`,
			'Regenerate',
			'Cancel',
		);
		if (choice !== 'Regenerate') {
			return;
		}
		force = true;
	}

	failedAccent = null;
	await syncIcons(context, true, force);
}

/**
 * Update the status bar item
 */
function updateStatusBar(context: vscode.ExtensionContext) {
	if (!statusBarItem) return;

	const configuredAccent = getConfiguredAccent();
	const iconTheme = getIconTheme();
	const installed = getInstalledCompanion(context);

	const upToDate =
		!isExactAccentEnabled() ||
		!isAdaptIconTheme(iconTheme) ||
		(iconTheme === STATIC_THEME_ID && configuredAccent === normalizeHex(DEFAULT_ACCENT)) ||
		(iconTheme === COMPANION_THEME_ID && installed?.accent === configuredAccent);

	if (isSyncing) {
		statusBarItem.text = `$(sync~spin) ${configuredAccent}`;
		statusBarItem.tooltip = 'Adapt Icons: Generating icons...';
		statusBarItem.backgroundColor = undefined;
	} else if (upToDate) {
		statusBarItem.text = `$(symbol-color) ${configuredAccent}`;
		statusBarItem.tooltip = 'Adapt Icons: Click to refresh icons';
		statusBarItem.backgroundColor = undefined;
	} else {
		statusBarItem.text = `$(warning) ${configuredAccent}`;
		statusBarItem.tooltip = lastError
			? `Adapt Icons: Could not install icons for ${configuredAccent} (${lastError}). Click to retry.`
			: `Adapt Icons: Click to update icons to ${configuredAccent}`;
		statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
	}

	statusBarItem.show();
}

/**
 * Show debug information
 */
function showDebugInfo(context: vscode.ExtensionContext) {
	const configuredAccent = getConfiguredAccent();
	const installed = getInstalledCompanion(context);
	const currentTheme = getIconTheme();
	const config = vscode.workspace.getConfiguration('adaptIcons');

	const debugInfo = [
		'=== Adapt Icons Debug Info ===',
		'',
		`Editor: ${vscode.env.appName}`,
		`Extension Path: ${context.extensionPath}`,
		`Current Icon Theme: ${currentTheme}`,
		`Using Adapt Icons: ${isAdaptIconTheme(currentTheme) ? 'Yes' : 'No'}`,
		'',
		`Configured Accent: ${configuredAccent}`,
		`Custom Accent Setting: ${config.get<string>('accentColor') || '(empty - using system)'}`,
		`System Accent: ${getSystemAccent()}`,
		`Exact Accent Icons: ${isExactAccentEnabled() ? 'On' : 'Off'}`,
		'',
		`${COMPANION_LABEL} (${getCompanionId(context)}): ${installed ? `version ${installed.version}, accent ${installed.accent}` : 'not installed'}`,
		`Last Error: ${lastError || '(none)'}`,
		'',
		`The static "Adapt Icons" theme uses the default accent ${DEFAULT_ACCENT}.`,
		`For any other accent, Adapt Icons generates "${COMPANION_LABEL}" and switches to it.`,
		'To update icons, run "Adapt Icons: Refresh from System Accent" or click the accent in the status bar.',
	];

	const outputChannel = vscode.window.createOutputChannel('Adapt Icons');
	outputChannel.clear();
	for (const line of debugInfo) {
		outputChannel.appendLine(line);
	}
	outputChannel.show();
}
