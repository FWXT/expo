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

function repositoryRoot(): string {
  const configuredRoot = process.env.EXPO_HARMONY_REPOSITORY_ROOT;
  if (configuredRoot) {
    const resolved = path.resolve(configuredRoot);
    if (fs.existsSync(path.join(resolved, 'tools/harmony/expo-harmony.mjs'))) {
      return resolved;
    }
    throw new CommandError(
      'HARMONY_RUNNER_MISSING',
      `EXPO_HARMONY_REPOSITORY_ROOT does not contain tools/harmony/expo-harmony.mjs: ${resolved}`
    );
  }

  // The source and compiled CLI have different directory depths. Walk upward
  // from the module location instead of relying on a fragile relative path.
  let candidate = path.resolve(__dirname);
  while (true) {
    if (fs.existsSync(path.join(candidate, 'tools/harmony/expo-harmony.mjs'))) {
      return candidate;
    }
    const parent = path.dirname(candidate);
    if (parent === candidate) break;
    candidate = parent;
  }
  throw new CommandError(
    'HARMONY_RUNNER_MISSING',
    'Unable to locate the Expo repository Harmony runner. Set EXPO_HARMONY_REPOSITORY_ROOT.'
  );
}

export async function runHarmonyAsync(
  projectRoot: string,
  options: RunHarmonyOptions
): Promise<void> {
  const runner = path.join(repositoryRoot(), 'tools/harmony/expo-harmony.mjs');
  if (!fs.existsSync(runner)) {
    throw new CommandError('HARMONY_RUNNER_MISSING', `Harmony runner was not found: ${runner}`);
  }

  const args = [runner, options.install ? 'run' : 'build', '--app-root', projectRoot];
  if (options.skipBundle) args.push('--skip-bundle');
  const environment = {
    ...process.env,
    ...(options.hdc ? { HDC: options.hdc } : {}),
    ...(options.devEcoHome ? { DEVECO_STUDIO_HOME: options.devEcoHome } : {}),
    EXPO_HARMONY_REPOSITORY_ROOT: repositoryRoot(),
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
