import { vol } from 'memfs';
import path from 'path';

import { ExpoModuleConfig } from '../../ExpoModuleConfig';
import { resolveModuleAsync } from '../harmony/harmony';

afterEach(() => {
  vol.reset();
});

it('resolves an Expo Harmony module from expo-module.config.json metadata', async () => {
  const packageRoot = '/app/node_modules/expo-image';
  vol.fromJSON({ 'harmony/oh-package.json5': '{}' }, packageRoot);
  const result = await resolveModuleAsync('expo-image', {
    name: 'expo-image',
    path: packageRoot,
    version: '1.0.0',
    config: new ExpoModuleConfig({
      platforms: ['harmony'],
      harmony: {
        modules: ['ExpoImage'],
        arktsPackageClass: 'ExpoImageHarmonyPackage',
        ohPackageName: '@expo/expo-image-harmony',
        harName: 'expo_image_harmony.har',
        requiredSysCaps: ['SystemCapability.Multimedia.Image.Core'],
      },
    }),
  });

  expect(result).toEqual({
    packageName: 'expo-image',
    packageRoot,
    sourceDir: path.join(packageRoot, 'harmony'),
    modules: ['ExpoImage'],
    arktsPackageClass: 'ExpoImageHarmonyPackage',
    ohPackageName: '@expo/expo-image-harmony',
    harName: 'expo_image_harmony.har',
    hvigorModuleName: 'expo_image_harmony',
    requiredSysCaps: ['SystemCapability.Multimedia.Image.Core'],
    views: [],
  });
});

it('does not resolve a Harmony descriptor without native sources', async () => {
  expect(
    await resolveModuleAsync('expo-empty', {
      name: 'expo-empty',
      path: '/app/node_modules/expo-empty',
      version: '1.0.0',
      config: new ExpoModuleConfig({
        platforms: ['harmony'],
        harmony: {
          ohPackageName: '@expo/expo-empty-harmony',
          harName: 'expo_empty_harmony.har',
        },
      }),
    })
  ).toBeNull();
});
