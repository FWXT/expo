import JsonFile from '@expo/json-file';
import fs from 'fs';
import path from 'path';

import type { ExportedConfig } from '../Plugin.types';
import type { HarmonyJson } from '../harmony';
import type { ForwardedBaseModOptions } from './createBaseMod';
import { provider, withGeneratedBaseMods } from './createBaseMod';

type HarmonyModName = keyof Required<NonNullable<ExportedConfig['mods']>>['harmony'];

export type HarmonyBaseModOptions = ForwardedBaseModOptions & {
  harmonyProjectRoot?: string;
  entryModuleRoot?: string;
};

const noopProvider = provider<unknown>({
  getFilePath() {
    return '';
  },
  async read() {
    return {};
  },
  async write() {},
});

function jsonProvider(relativePath: string, projectRoot?: string) {
  const originalFiles = new Map<string, { source: string; value: HarmonyJson }>();
  return provider<HarmonyJson>({
    getFilePath(config) {
      return path.join(projectRoot ?? config.modRequest.platformProjectRoot, relativePath);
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

export function getHarmonyModFileProviders(props: HarmonyBaseModOptions = {}) {
  const harmonyProjectRoot = props.harmonyProjectRoot;
  const entryModuleRoot =
    props.entryModuleRoot ??
    (harmonyProjectRoot ? path.join(harmonyProjectRoot, 'entry') : undefined);
  return {
    dangerous: noopProvider,
    finalized: noopProvider,
    moduleJson: jsonProvider('src/main/module.json5', entryModuleRoot),
    buildProfile: jsonProvider('build-profile.json5', harmonyProjectRoot),
    ohPackage: jsonProvider('oh-package.json5', entryModuleRoot),
  };
}

export function withHarmonyBaseMods(
  config: ExportedConfig,
  props: HarmonyBaseModOptions = {}
): ExportedConfig {
  const {
    harmonyProjectRoot: _harmonyProjectRoot,
    entryModuleRoot: _entryModuleRoot,
    ...baseProps
  } = props;
  return withGeneratedBaseMods<HarmonyModName>(config, {
    platform: 'harmony',
    providers: getHarmonyModFileProviders(props),
    ...baseProps,
  });
}
