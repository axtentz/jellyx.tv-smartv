import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_INITIAL_JS_GZIP_BYTES,
  formatKb,
  measureInitialJsBudget,
  sha256File,
} from './package-utils.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const WEBOS_DIR = join(ROOT, 'apps', 'webos');
const DIST_DIR = join(WEBOS_DIR, 'dist');
const RELEASE_DIR = join(WEBOS_DIR, 'release');
const STAGE_DIR = join(RELEASE_DIR, 'stage');
const INFO_PATH = join(RELEASE_DIR, 'package-info.json');

function assertWebOsDistValid() {
  if (!existsSync(DIST_DIR)) {
    throw new Error(`Missing build directory: ${DIST_DIR}. Run "npm run build" first.`);
  }

  const distAppInfo = join(DIST_DIR, 'appinfo.json');
  const rootAppInfo = join(WEBOS_DIR, 'appinfo.json');
  if (!existsSync(distAppInfo)) {
    if (!existsSync(rootAppInfo)) {
      throw new Error(`Missing webOS appinfo.json at ${rootAppInfo}`);
    }
    copyFileSync(rootAppInfo, distAppInfo);
  }

  const parsed = JSON.parse(readFileSync(distAppInfo, 'utf8'));
  if (!parsed.id || !parsed.version || !parsed.main) {
    throw new Error(`Invalid webOS appinfo.json at ${distAppInfo}`);
  }
  return parsed;
}

function hasAresPackage() {
  try {
    execFileSync('which', ['ares-package'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function main() {
  const appInfo = assertWebOsDistValid();

  const budget = measureInitialJsBudget(DIST_DIR);
  console.log('[package-webos] Initial JS chunks:');
  for (const chunk of budget.chunks) {
    console.log(
      `  - ${chunk.file}: ${formatKb(chunk.rawBytes)} raw | ${formatKb(chunk.gzipBytes)} gzip (${chunk.gzipBytes} B)`,
    );
  }
  console.log(
    `[package-webos] Total initial JS gzip: ${formatKb(budget.totalGzipBytes)} (${budget.totalGzipBytes} B) / limit ${formatKb(MAX_INITIAL_JS_GZIP_BYTES)}`,
  );

  if (!budget.withinBudget) {
    throw new Error(
      `Initial JS gzip budget exceeded: ${budget.totalGzipBytes} B > ${MAX_INITIAL_JS_GZIP_BYTES} B`,
    );
  }

  mkdirSync(RELEASE_DIR, { recursive: true });
  rmSync(STAGE_DIR, { recursive: true, force: true });
  cpSync(DIST_DIR, STAGE_DIR, { recursive: true });

  const infoPayload = {
    appId: appInfo.id,
    version: appInfo.version,
    title: appInfo.title ?? 'Jellyx.tv',
    initialJsGzipBytes: budget.totalGzipBytes,
    initialJsRawBytes: budget.totalRawBytes,
    totalDistBytes: budget.totalDistBytes,
    fileCount: budget.fileCount,
    chunks: budget.chunks,
    stageDir: STAGE_DIR,
    aresPackageInstalled: hasAresPackage(),
    generatedAt: new Date().toISOString(),
    instructions: [
      'npm install -g @webos-tools/cli',
      `ares-package "${STAGE_DIR}" -o "${RELEASE_DIR}"`,
    ],
  };

  if (infoPayload.aresPackageInstalled) {
    execFileSync('ares-package', ['-o', RELEASE_DIR, STAGE_DIR], {
      stdio: 'inherit',
    });
    const ipks = readdirSync(RELEASE_DIR).filter((f) => f.endsWith('.ipk'));
    for (const ipk of ipks) {
      const ipkPath = join(RELEASE_DIR, ipk);
      const sha = sha256File(ipkPath);
      writeFileSync(`${ipkPath}.sha256`, `${sha}  ${ipk}\n`, 'utf8');
      console.log(
        `[package-webos] IPK created: ${ipkPath} (${formatKb(statSync(ipkPath).size)}) SHA-256: ${sha}`,
      );
    }
  } else {
    console.log(`[package-webos] ares-package not found in PATH.`);
    console.log(`[package-webos] Staged clean bundle at: ${STAGE_DIR}`);
    console.log('[package-webos] To build the .ipk on a machine with LG webOS CLI:');
    console.log('  npm install -g @webos-tools/cli');
    console.log(`  ares-package "${STAGE_DIR}" -o "${RELEASE_DIR}"`);
  }

  writeFileSync(INFO_PATH, `${JSON.stringify(infoPayload, null, 2)}\n`, 'utf8');
  console.log(`[package-webos] Metadata written: ${INFO_PATH}`);
}

main();
