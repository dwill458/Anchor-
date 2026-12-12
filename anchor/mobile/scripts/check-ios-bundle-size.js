#!/usr/bin/env node
/**
 * Guards the App Store cellular download limit (200 MB).
 *
 * Exports the iOS JS bundle + embedded assets and fails if they exceed the
 * budget. Calibration (v2.0.1): an export of ~199 MB became a 208.7 MB App Store
 * download, so native code adds ~10 MB. A 180 MB export budget keeps the
 * processed download near 190 MB.
 *
 * Usage: npm run check:ios-size   (override with IOS_EXPORT_BUDGET_MB=...)
 */
const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BUDGET_MB = Number(process.env.IOS_EXPORT_BUDGET_MB || 180);
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anchor-ios-export-'));

function dirSize(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => {
    const p = path.join(dir, entry.name);
    return sum + (entry.isDirectory() ? dirSize(p) : fs.statSync(p).size);
  }, 0);
}

try {
  execSync(`npx expo export --platform ios --output-dir "${outDir}"`, {
    cwd: path.join(__dirname, '..'),
    stdio: 'ignore',
  });
  const mb = dirSize(outDir) / 1e6;
  console.log(`iOS export: ${mb.toFixed(1)} MB (budget ${BUDGET_MB} MB)`);
  if (mb > BUDGET_MB) {
    console.error(
      'Over budget: the App Store build will likely exceed the 200 MB cellular limit.\n' +
        'Check large new assets (audio should be <=128 kbps; prefer JPG/WebP over PNG for photos).',
    );
    process.exitCode = 1;
  }
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
