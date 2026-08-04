import type { ExpoConfig } from '@expo/config-types';
import { vol } from 'memfs';

import { evalModsAsync } from '../mod-compiler';
import { withDangerousMod } from '../withDangerousMod';
import { withFinalizedMod } from '../withFinalizedMod';
import { withHarmonyBaseMods } from '../withHarmonyBaseMods';

jest.mock('fs', () => require('memfs').fs);
jest.mock('node:fs', () => require('memfs').fs);

describe('Harmony base mods', () => {
  afterEach(() => vol.reset());

  it('provides dangerous and finalized mods and honors custom project roots', async () => {
    vol.fromJSON({
      '/native/oh/build-profile.json5': '{}',
      '/native/oh/main/src/main/module.json5': '{}',
      '/native/oh/main/oh-package.json5': '{}',
    });
    const order: string[] = [];
    let config: ExpoConfig = { name: 'test', slug: 'test' };
    config = withDangerousMod(config, [
      'harmony',
      (config) => {
        order.push('dangerous');
        return config;
      },
    ]);
    config = withFinalizedMod(config, [
      'harmony',
      (config) => {
        order.push('finalized');
        return config;
      },
    ]);
    config = withHarmonyBaseMods(config, {
      harmonyProjectRoot: '/native/oh',
      entryModuleRoot: '/native/oh/main',
    });

    await evalModsAsync(config, { projectRoot: '/', platforms: ['harmony'] });
    expect(order).toEqual(['dangerous', 'finalized']);
  });
});
