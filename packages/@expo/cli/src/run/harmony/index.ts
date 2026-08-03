#!/usr/bin/env node
import type arg from 'arg';
import chalk from 'chalk';
import path from 'path';

import type { Command } from '../../index';
import * as Log from '../../log';
import { assertWithOptionsArgs } from '../../utils/args';
import { logCmdError } from '../../utils/errors';

export const expoRunHarmony: Command = async (argv) => {
  const rawArgsMap: arg.Spec = {
    '--help': Boolean,
    '--no-install': Boolean,
    '--skip-bundle': Boolean,
    '--hdc': String,
    '--dev-eco-home': String,
    '-h': '--help',
  };
  const args = assertWithOptionsArgs(rawArgsMap, { argv, permissive: true });

  if (args['--help']) {
    Log.exit(
      chalk`
  {bold Description}
    Generate, build, install, and launch the HarmonyOS app

  {bold Usage}
    $ npx expo run:harmony <dir>

  {bold Options}
    --no-install             Build without installing the HAP
    --skip-bundle            Reuse the existing Harmony JS bundle
    --hdc <path>             Path to the HDC executable
    --dev-eco-home <path>    DevEco Studio Contents directory
    -h, --help               Output usage information
`,
      0
    );
  }

  const { resolveStringOrBooleanArgsAsync } = await import('../../utils/resolveArgs.js');
  const parsed = await resolveStringOrBooleanArgsAsync(argv ?? [], rawArgsMap, {}).catch(
    logCmdError
  );
  const { runHarmonyAsync } = await import('./runHarmonyAsync.js');
  return runHarmonyAsync(path.resolve(parsed.projectRoot), {
    install: !args['--no-install'],
    skipBundle: !!args['--skip-bundle'],
    hdc: args['--hdc'],
    devEcoHome: args['--dev-eco-home'],
  }).catch(logCmdError);
};
