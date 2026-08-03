import fs from 'fs';
import path from 'path';

import type { ExportedConfig } from '../Plugin.types';
import type { HarmonyJson } from '../harmony';
import type { ForwardedBaseModOptions } from './createBaseMod';
import { provider, withGeneratedBaseMods } from './createBaseMod';

type HarmonyModName = 'moduleJson' | 'buildProfile' | 'ohPackage';

function jsonProvider(relativePath: string) {
  return provider<HarmonyJson>({
    getFilePath(config) {
      return path.join(config.modRequest.platformProjectRoot, relativePath);
    },
    async read(filePath) {
      if (!fs.existsSync(filePath)) {
        return {};
      }
      return JSON.parse(await fs.promises.readFile(filePath, 'utf8'));
    },
    async write(filePath, config) {
      await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
      await fs.promises.writeFile(filePath, `${JSON.stringify(config.modResults, null, 2)}\n`);
    },
    isIntrospective: true,
  });
}

export function getHarmonyModFileProviders() {
  return {
    moduleJson: jsonProvider('entry/src/main/module.json5'),
    buildProfile: jsonProvider('build-profile.json5'),
    ohPackage: jsonProvider('entry/oh-package.json5'),
  };
}

export function withHarmonyBaseMods(
  config: ExportedConfig,
  props: ForwardedBaseModOptions = {}
): ExportedConfig {
  return withGeneratedBaseMods<HarmonyModName>(config, {
    platform: 'harmony',
    providers: getHarmonyModFileProviders(),
    ...props,
  });
}
