import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_INITIAL_JS_GZIP_BYTES,
  buildZipBuffer,
  formatKb,
  measureInitialJsBudget,
  sha256File,
} from './package-utils.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const TIZEN_DIR = join(ROOT, 'apps', 'tizen');
const TIZEN_PKG = JSON.parse(readFileSync(join(TIZEN_DIR, 'package.json'), 'utf8'));
const VERSION = TIZEN_PKG.version;
if (!VERSION) {
  throw new Error(`Missing version in ${join(TIZEN_DIR, 'package.json')}`);
}
const DIST_DIR = join(TIZEN_DIR, 'dist');
const RELEASE_DIR = join(TIZEN_DIR, 'release');
const WGT_NAME = `jellyx-tizen-v${VERSION}.wgt`;
const WGT_PATH = join(RELEASE_DIR, WGT_NAME);
const SHA_PATH = `${WGT_PATH}.sha256`;

function assertTizenDistValid() {
  if (!existsSync(DIST_DIR)) {
    throw new Error(`Missing build directory: ${DIST_DIR}. Run "npm run build" first.`);
  }

  const distConfigPath = join(DIST_DIR, 'config.xml');
  const rootConfigPath = join(TIZEN_DIR, 'config.xml');
  if (!existsSync(distConfigPath)) {
    if (!existsSync(rootConfigPath)) {
      throw new Error(`Missing Tizen config.xml at ${rootConfigPath}`);
    }
    copyFileSync(rootConfigPath, distConfigPath);
  }

  const xml = readFileSync(distConfigPath, 'utf8');
  if (!xml.includes('<widget') || !xml.includes('<tizen:application')) {
    throw new Error(`Invalid Tizen config.xml at ${distConfigPath}`);
  }
}

function main() {
  assertTizenDistValid();

  const budget = measureInitialJsBudget(DIST_DIR);
  console.log('[package-tizen] Initial JS chunks:');
  for (const chunk of budget.chunks) {
    console.log(
      `  - ${chunk.file}: ${formatKb(chunk.rawBytes)} raw | ${formatKb(chunk.gzipBytes)} gzip (${chunk.gzipBytes} B)`,
    );
  }
  console.log(
    `[package-tizen] Total initial JS gzip: ${formatKb(budget.totalGzipBytes)} (${budget.totalGzipBytes} B) / limit ${formatKb(MAX_INITIAL_JS_GZIP_BYTES)}`,
  );

  if (!budget.withinBudget) {
    throw new Error(
      `Initial JS gzip budget exceeded: ${budget.totalGzipBytes} B > ${MAX_INITIAL_JS_GZIP_BYTES} B`,
    );
  }

  mkdirSync(RELEASE_DIR, { recursive: true });
  rmSync(WGT_PATH, { force: true });
  rmSync(SHA_PATH, { force: true });

  const zipBuffer = buildZipBuffer(DIST_DIR);
  writeFileSync(WGT_PATH, zipBuffer);

  const wgtBytes = statSync(WGT_PATH).size;
  const sha256 = sha256File(WGT_PATH);
  writeFileSync(SHA_PATH, `${sha256}  ${WGT_NAME}\n`, 'utf8');

  console.log(`[package-tizen] Total dist files: ${budget.fileCount} (${formatKb(budget.totalDistBytes)})`);
  console.log(`[package-tizen] Package created: ${WGT_PATH} (${formatKb(wgtBytes)}, ${wgtBytes} B)`);
  console.log(`[package-tizen] SHA-256: ${sha256}`);
  console.log(`[package-tizen] Checksum file: ${SHA_PATH}`);
}

main();
