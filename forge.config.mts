import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerZIP } from '@electron-forge/maker-zip';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

const electronCacheRoot = process.env['electron_config_cache'];
const runFile = promisify(execFile);
const CODESIGN = '/usr/bin/codesign';
const AD_HOC_IDENTITY = '-';

/** Who packaged apps are signed by: a keychain identity, or ad hoc. */
interface SigningIdentity {
  /** A certificate's name or SHA-1 fingerprint, or `-` for ad hoc. */
  identity: string;
  /** The keychain that holds the identity, when it isn't on the default search list alone. */
  keychain: string | undefined;
}

/**
 * Reads the signing identity from `MBOARD_SIGNING_IDENTITY` and `MBOARD_SIGNING_KEYCHAIN`. Releases set them
 * to the release certificate, so every version keeps one designated requirement and macOS remembers the
 * permissions given to mboard across updates (ADR 0017). Without them, the build is signed ad hoc.
 */
function signingIdentityFromEnvironment(): SigningIdentity {
  const identity = process.env['MBOARD_SIGNING_IDENTITY']?.trim();
  const keychain = process.env['MBOARD_SIGNING_KEYCHAIN']?.trim();
  return { identity: identity || AD_HOC_IDENTITY, keychain: keychain || undefined };
}

function codesignArguments({ identity, keychain }: SigningIdentity, bundle: string): string[] {
  const keychainArguments = keychain ? ['--keychain', keychain] : [];
  return ['--force', '--deep', '--timestamp=none', '--sign', identity, ...keychainArguments, bundle];
}

async function appBundlesIn(outputPath: string): Promise<string[]> {
  const entries = await readdir(outputPath);
  return entries.filter((entry) => entry.endsWith('.app')).map((entry) => path.join(outputPath, entry));
}

/**
 * Re-signs each packaged app, after packaging has finished changing its files, and checks that the whole
 * bundle then verifies. Packaging edits `Info.plist` after Electron's own ad-hoc signature was made, so
 * without this the top-level signature never verifies and a quarantined download reads as damaged
 * (ADR 0004).
 *
 * @throws Error when no app bundle is found or `codesign` fails, which stops the build.
 */
async function signPackagedApps(outputPaths: readonly string[], signer: SigningIdentity): Promise<void> {
  const bundles = (await Promise.all(outputPaths.map(appBundlesIn))).flat();
  if (bundles.length === 0) throw new Error(`No .app bundle to sign in ${outputPaths.join(', ')}.`);
  for (const bundle of bundles) {
    await runFile(CODESIGN, codesignArguments(signer, bundle));
    await runFile(CODESIGN, ['--verify', '--deep', '--strict', bundle]);
  }
}

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    icon: 'assets/brand/app-icon',
    ...(electronCacheRoot ? { download: { cacheRoot: electronCacheRoot } } : {}),
  },
  rebuildConfig: {},
  hooks: {
    postPackage: async (_forgeConfig, { platform, outputPaths }) => {
      if (platform === 'darwin') await signPackagedApps(outputPaths, signingIdentityFromEnvironment());
    },
  },
  makers: [new MakerZIP({}, ['darwin'])],
  plugins: [
    new VitePlugin({
      build: [
        {
          entry: { main: 'src/main/index.ts' },
          config: 'vite.main.config.mts',
          target: 'main',
        },
        {
          entry: { preload: 'src/preload/index.ts' },
          config: 'vite.preload.config.mts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.mts',
        },
      ],
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: false,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
