import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

import { CommandError } from '../../utils/errors';

export interface RunHarmonyOptions {
  install: boolean;
  skipBundle: boolean;
  hdc?: string;
  devEcoHome?: string;
}

function runnerPath(): string {
  // Source and compiled modules have different depths. Locate the package-owned
  // runtime so the exact same path works in the Expo monorepo and in npm packs.
  let candidate = path.resolve(__dirname);
  while (true) {
    const runner = path.join(candidate, 'harmony/expo-harmony.mjs');
    if (fs.existsSync(runner)) {
      return runner;
    }
    const parent = path.dirname(candidate);
    if (parent === candidate) break;
    candidate = parent;
  }
  throw new CommandError(
    'HARMONY_RUNNER_MISSING',
    'The installed @expo/cli package does not contain its Harmony runtime.'
  );
}

async function spawnHarmonyAsync(
  command: 'prebuild' | 'build' | 'run',
  projectRoot: string,
  options: Partial<RunHarmonyOptions> = {}
): Promise<void> {
  const runner = runnerPath();
  const args = [runner, command, '--app-root', projectRoot];
  if (options.skipBundle) args.push('--skip-bundle');
  const environment = {
    ...process.env,
    ...(options.hdc ? { HDC: options.hdc } : {}),
    ...(options.devEcoHome ? { DEVECO_STUDIO_HOME: options.devEcoHome } : {}),
  };

  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: projectRoot,
      env: environment,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else
        reject(new CommandError('HARMONY_BUILD_FAILED', `Harmony runner exited with code ${code}`));
    });
  });
}

export async function prebuildHarmonyAsync(projectRoot: string): Promise<void> {
  await spawnHarmonyAsync('prebuild', projectRoot);
}

export async function runHarmonyAsync(
  projectRoot: string,
  options: RunHarmonyOptions
): Promise<void> {
  await spawnHarmonyAsync(options.install ? 'run' : 'build', projectRoot, options);
}
