#!/usr/bin/env node
/**
 * Build the static icon set shipped in the extension: icons/ and
 * themes/adapt-icons.json, generated from icons-src/ with the default accent.
 *
 * The extension never writes these at runtime (Cursor and Grok Build block
 * extensions whose files change). Icons in another accent are delivered by
 * the generated "Adapt Icons (Accent)" companion extension instead.
 *
 * Usage: node scripts/build-icons.js   (run by `npm run compile`)
 */

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const { DEFAULT_ACCENT } = require(path.join(root, 'out', 'accentDetector.js'));
const { renderIconSet, generateIconThemeJson, serializeIconTheme } = require(path.join(root, 'out', 'iconThemeGenerator.js'));

const srcDir = path.join(root, 'icons-src');
const iconsDir = path.join(root, 'icons');
const themePath = path.join(root, 'themes', 'adapt-icons.json');

const icons = renderIconSet(srcDir, DEFAULT_ACCENT.toLowerCase());
if (icons.size === 0) {
	console.error(`No source icons found in ${srcDir}`);
	process.exit(1);
}

fs.rmSync(iconsDir, { recursive: true, force: true });
for (const [relativePath, svg] of icons) {
	const target = path.join(root, ...relativePath.split('/'));
	fs.mkdirSync(path.dirname(target), { recursive: true });
	fs.writeFileSync(target, svg, 'utf-8');
}

fs.mkdirSync(path.dirname(themePath), { recursive: true });
fs.writeFileSync(themePath, serializeIconTheme(generateIconThemeJson(srcDir)), 'utf-8');

console.log(`Built ${icons.size} icons and themes/adapt-icons.json with ${DEFAULT_ACCENT}`);
