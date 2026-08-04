import JsonFile from '@expo/json-file';
import fs from 'fs';
import path from 'path';

import type { ExportedConfig } from '../Plugin.types';
import type { HarmonyJson } from '../harmony';
import type { ForwardedBaseModOptions } from './createBaseMod';
import { provider, withGeneratedBaseMods } from './createBaseMod';

type HarmonyModName = 'moduleJson' | 'buildProfile' | 'ohPackage';

function jsonProvider(relativePath: string) {
  const originalFiles = new Map<string, { source: string; value: HarmonyJson }>();
  return provider<HarmonyJson>({
    getFilePath(config) {
      return path.join(config.modRequest.platformProjectRoot, relativePath);
    },
    async read(filePath) {
      if (!fs.existsSync(filePath)) {
        return {};
      }
      const source = await fs.promises.readFile(filePath, 'utf8');
      const value = JsonFile.parseJsonString<HarmonyJson>(source, { json5: true });
      originalFiles.set(filePath, { source, value: structuredClone(value) });
      return value;
    },
    async write(filePath, config) {
      await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
      const original = originalFiles.get(filePath);
      if (original && JSON.stringify(original.value) === JSON.stringify(config.modResults)) {
        // Do not normalize valid JSON5 when a mod only inspected the file.
        await fs.promises.writeFile(filePath, original.source);
        return;
      }
      await JsonFile.writeAsync(filePath, config.modResults, {
        ensureDir: true,
        json5: true,
      });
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
