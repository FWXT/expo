#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import JSON5 from 'json5';

const API_22 = '6.0.2(22)';
const RNOH_PACKAGE = '@react-native-oh/react-native-harmony';
const RNOH_CLI_PACKAGE = '@react-native-oh/react-native-harmony-cli';

function optionValue(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

function readJson(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  return filePath.endsWith('.json5') ? JSON5.parse(source) : JSON.parse(source);
}

function writeStable(filePath, value) {
  const content = `${JSON.stringify(value, null, 2)}\n`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (!fs.existsSync(filePath) || fs.readFileSync(filePath, 'utf8') !== content) {
    fs.writeFileSync(filePath, content);
    return true;
  }
  return false;
}

function writeTextStable(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (!fs.existsSync(filePath) || fs.readFileSync(filePath, 'utf8') !== content) {
    fs.writeFileSync(filePath, content);
    return true;
  }
  return false;
}

function publicExpoConfig(config) {
  const { _internal, hooks, mods, ...publicConfig } = config;
  return publicConfig;
}

function upsertResource(resourceFile, collectionName, name, value) {
  const resource = fs.existsSync(resourceFile) ? readJson(resourceFile) : { [collectionName]: [] };
  resource[collectionName] ??= [];
  const existing = resource[collectionName].find((item) => item.name === name);
  if (existing) existing.value = value;
  else resource[collectionName].push({ name, value });
  writeStable(resourceFile, resource);
}

function pluginOptions(config, pluginName) {
  const entry = (config.plugins ?? []).find(
    (plugin) => plugin === pluginName || (Array.isArray(plugin) && plugin[0] === pluginName)
  );
  return Array.isArray(entry) ? (entry[1] ?? {}) : {};
}

function copyConfiguredAsset(appRoot, source, target, label) {
  if (!source) return false;
  const sourcePath = path.resolve(appRoot, source);
  if (!fs.existsSync(sourcePath)) {
    console.warn(
      `[expo-harmony] ${label} asset does not exist; preserving host resource: ${sourcePath}`
    );
    return false;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (!fs.existsSync(target) || !fs.readFileSync(target).equals(fs.readFileSync(sourcePath))) {
    fs.copyFileSync(sourcePath, target);
  }
  return true;
}

function renameTemplateGitignores(root) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const entryPath = path.join(root, entry.name);
    if (entry.isDirectory()) renameTemplateGitignores(entryPath);
    else if (entry.name === 'gitignore') fs.renameSync(entryPath, path.join(root, '.gitignore'));
  }
}

function route3Index(appName) {
  return `import {
  RNApp,
  RNOHErrorDialog,
  ResourceJSBundleProvider,
  RNOHCoreContext
} from '@rnoh/react-native-openharmony';
import { getRNOHPackages } from '../PackageProvider';

@Entry
@Component
struct Index {
  @StorageLink('RNOHCoreContext') private rnohCoreContext: RNOHCoreContext | undefined = undefined

  build() {
    Column() {
      if (this.rnohCoreContext) {
        if (this.rnohCoreContext.isDebugModeEnabled) {
          RNOHErrorDialog({ ctx: this.rnohCoreContext })
        }
        RNApp({
          rnInstanceConfig: {
            name: ${JSON.stringify(appName)},
            createRNPackages: getRNOHPackages,
            fontResourceByFontFamily: {},
            enableDebugger: this.rnohCoreContext.isDebugModeEnabled,
            // react-native-screens creates NavDestination nodes outside the
            // Fabric host tree, so ArkTS must retain the complete registry.
            disablePartialSyncOfDescriptorRegistryInCAPI: true,
          },
          appKey: 'main',
          // Route 3 run always builds a fresh offline bundle before packaging.
          jsBundleProvider: new ResourceJSBundleProvider(
            this.rnohCoreContext.uiAbilityContext.resourceManager,
            'bundle.harmony.js',
          ),
        })
      }
    }
    .height('100%')
    .width('100%')
  }
}
`;
}

function migrateGeneratedRoute3Index(entryRoot) {
  const indexPath = path.join(entryRoot, 'src/main/ets/pages/Index.ets');
  if (!fs.existsSync(indexPath)) return;
  let content = fs.readFileSync(indexPath, 'utf8');
  // Recover files written by the short-lived text-as-JSON migration bug.
  if (content.startsWith('"')) {
    try {
      const decoded = JSON.parse(content);
      if (typeof decoded === 'string') content = decoded;
    } catch (_error) {}
  }
  // Only migrate the minimal host emitted by this CLI. Preserve customized
  // ArkTS hosts, which may own overlays such as a native camera preview.
  if (
    !content.includes("import { getRNOHPackages } from '../PackageProvider';") ||
    !content.includes("appKey: 'main'")
  )
    return;
  if (!content.includes('disablePartialSyncOfDescriptorRegistryInCAPI')) {
    content = content.replace(
      '            enableDebugger: this.rnohCoreContext.isDebugModeEnabled,',
      `            enableDebugger: this.rnohCoreContext.isDebugModeEnabled,
            // react-native-screens creates NavDestination nodes outside the
            // Fabric host tree, so ArkTS must retain the complete registry.
            disablePartialSyncOfDescriptorRegistryInCAPI: true,`
    );
  }
  content = content
    .replace('  AnyJSBundleProvider,\n', '')
    .replace('  MetroJSBundleProvider,\n', '')
    .replace(
      /          jsBundleProvider: this\.rnohCoreContext\.isDebugModeEnabled \?\n            new AnyJSBundleProvider\(\[\n              new MetroJSBundleProvider\(\),\n              new ResourceJSBundleProvider\(this\.rnohCoreContext\.uiAbilityContext\.resourceManager, 'bundle\.harmony\.js'\),\n            \]\) :\n            new ResourceJSBundleProvider\(this\.rnohCoreContext\.uiAbilityContext\.resourceManager, 'bundle\.harmony\.js'\),/,
      `          // Route 3 run always builds a fresh offline bundle before packaging.
          jsBundleProvider: new ResourceJSBundleProvider(
            this.rnohCoreContext.uiAbilityContext.resourceManager,
            'bundle.harmony.js',
          ),`
    );
  writeTextStable(indexPath, content);
}

function configureEntryAbility(entryRoot) {
  const abilityPath = path.join(entryRoot, 'src/main/ets/entryability/EntryAbility.ets');
  if (!fs.existsSync(abilityPath)) return;
  let content = fs.readFileSync(abilityPath, 'utf8');
  if (!content.includes("import type Want from '@ohos.app.ability.Want';")) {
    content = `import type Want from '@ohos.app.ability.Want';\nimport type AbilityConstant from '@ohos.app.ability.AbilityConstant';\n${content}`;
  }
  if (!content.includes("this.context.eventHub.emit('expo.linking.url'")) {
    const classEnd = content.lastIndexOf('\n}');
    if (classEnd === -1) throw new Error(`Cannot configure deep linking in ${abilityPath}`);
    const method = `

  override onNewWant(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    super.onNewWant(want, launchParam);
    if (want.uri) this.context.eventHub.emit('expo.linking.url', want.uri);
  }
`;
    content = `${content.slice(0, classEnd)}${method}${content.slice(classEnd)}`;
  }
  writeTextStable(abilityPath, content);
}

function harmonyMetroConfig() {
  return `const { getDefaultConfig } = require('expo/metro-config');
const { createHarmonyMetroConfig } = require('@react-native-oh/react-native-harmony/metro.config');
const path = require('path');

// RNOH invokes Metro directly, so restore Expo CLI's module runtime for
// expo-router context modules and other Expo transforms.
let expoMetroRequire;
try {
  expoMetroRequire = require.resolve('@expo/cli/build/metro-require/require');
} catch (_error) {
  // In published Expo apps the CLI is normally private to the expo package.
  expoMetroRequire = require.resolve(path.join(
    path.dirname(require.resolve('expo/package.json')),
    'node_modules/@expo/cli/build/metro-require/require'
  ));
}
require('@expo/metro/metro-config/defaults/defaults').moduleSystem = expoMetroRequire;
require('metro-config/private/defaults/defaults').moduleSystem = expoMetroRequire;
require(path.join(path.dirname(require.resolve('metro-config')), 'defaults/defaults')).moduleSystem = expoMetroRequire;

const expoConfig = getDefaultConfig(__dirname);
const harmonyConfig = createHarmonyMetroConfig({
  reactNativeHarmonyPackageName: '@react-native-oh/react-native-harmony',
});

const config = {
  ...expoConfig,
  transformer: { ...expoConfig.transformer, ...harmonyConfig.transformer, unstable_allowRequireContext: true },
  serializer: { ...expoConfig.serializer, ...harmonyConfig.serializer },
  resolver: { ...expoConfig.resolver, ...harmonyConfig.resolver },
};
config.projectRoot = __dirname;
config.watchFolders = [__dirname];
config.resolver.extraNodeModules = { ...(config.resolver.extraNodeModules || {}), '@': __dirname };
const resolveHarmonyRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith('@/')) {
    return context.resolveRequest(context, path.resolve(__dirname, moduleName.slice(2)), platform);
  }
  return resolveHarmonyRequest(context, moduleName, platform);
};
config.resolver.sourceExts = [...new Set([...config.resolver.sourceExts, 'cjs'])];

module.exports = config;
`;
}

function ensureHarmonyMetroConfig(appRoot) {
  const metroPath = path.join(appRoot, 'metro.harmony.config.js');
  const generated = harmonyMetroConfig();
  if (!fs.existsSync(metroPath)) {
    fs.writeFileSync(metroPath, generated);
    return;
  }
  const source = fs.readFileSync(metroPath, 'utf8');
  const legacyLookup =
    "const expoMetroRequire = require.resolve('@expo/cli/build/metro-require/require');";
  if (
    source.includes(legacyLookup) ||
    source.includes("require.resolve('expo/node_modules/@expo/cli/build/metro-require/require')")
  ) {
    const lookup = generated.match(/let expoMetroRequire;[\s\S]*?\n}\n/)?.[0];
    if (lookup) {
      const migrated = source.includes(legacyLookup)
        ? source.replace(legacyLookup, lookup.trimEnd())
        : source.replace(/let expoMetroRequire;[\s\S]*?\n}\n/, lookup);
      fs.writeFileSync(metroPath, migrated);
    }
  }
}

function generateHarmonyHost({ appRoot, harmonyRoot, entryRoot, config, requireFromApp }) {
  let cliPackagePath;
  let rnohPackagePath;
  try {
    cliPackagePath = requireFromApp.resolve(`${RNOH_CLI_PACKAGE}/package.json`);
    rnohPackagePath = requireFromApp.resolve(`${RNOH_PACKAGE}/package.json`);
  } catch (_error) {
    throw new Error(
      `Generating a Harmony host requires ${RNOH_PACKAGE} and ${RNOH_CLI_PACKAGE} in the app`
    );
  }
  const cliRoot = path.dirname(cliPackagePath);
  const rnohRoot = path.dirname(rnohPackagePath);
  const requireFromCli = createRequire(cliPackagePath);
  const JSON5 = requireFromCli('json5');
  const templateRoot = path.join(cliRoot, 'dist/init/templates/harmony');
  const hvigorPlugin = fs
    .readdirSync(path.join(cliRoot, 'harmony'))
    .find((name) => name.startsWith('rnoh-hvigor-plugin-') && name.endsWith('.tgz'));
  if (
    !fs.existsSync(templateRoot) ||
    !hvigorPlugin ||
    !fs.existsSync(path.join(rnohRoot, 'react_native_openharmony.har'))
  ) {
    throw new Error(
      `Installed ${RNOH_CLI_PACKAGE} or ${RNOH_PACKAGE} does not contain the official RNOH host artifacts`
    );
  }

  fs.cpSync(templateRoot, harmonyRoot, { recursive: true, errorOnExist: true });
  renameTemplateGitignores(harmonyRoot);

  const templateEntryRoot = path.join(harmonyRoot, 'entry');
  if (entryRoot !== templateEntryRoot) {
    if (fs.existsSync(entryRoot))
      throw new Error(`Refusing to overwrite custom entry module root: ${entryRoot}`);
    fs.mkdirSync(path.dirname(entryRoot), { recursive: true });
    fs.renameSync(templateEntryRoot, entryRoot);
  }

  const buildProfilePath = path.join(harmonyRoot, 'build-profile.json5');
  const buildProfile = JSON5.parse(fs.readFileSync(buildProfilePath, 'utf8'));
  const product = buildProfile.app?.products?.[0];
  if (!product) throw new Error('Official RNOH template has no default product');
  product.compatibleSdkVersion = API_22;
  product.targetSdkVersion = API_22;
  const entryModuleName = path.basename(entryRoot);
  const entryModule = buildProfile.modules?.find(({ name }) => name === 'entry');
  if (!entryModule) throw new Error('Official RNOH template has no entry module');
  entryModule.name = entryModuleName;
  entryModule.srcPath = path.relative(harmonyRoot, entryRoot).split(path.sep).join('/');
  if (!entryModule.srcPath.startsWith('.')) entryModule.srcPath = `./${entryModule.srcPath}`;
  writeStable(buildProfilePath, buildProfile);
  writeStable(path.join(harmonyRoot, 'build-profile.template.json5'), buildProfile);

  writeStable(path.join(harmonyRoot, 'oh-package.json5'), {
    name: config.slug,
    description: `${config.name} HarmonyOS host`,
    version: config.version ?? '1.0.0',
    modelVersion: '5.0.0',
    license: 'ISC',
    repository: {},
    dependencies: {
      '@rnoh/react-native-openharmony': `file:${path
        .relative(
          harmonyRoot,
          path.join(appRoot, 'node_modules', RNOH_PACKAGE, 'react_native_openharmony.har')
        )
        .split(path.sep)
        .join('/')}`,
    },
    devDependencies: { '@ohos/hypium': '1.0.6' },
    overrides: {
      '@rnoh/react-native-openharmony': `file:${path
        .relative(
          harmonyRoot,
          path.join(appRoot, 'node_modules', RNOH_PACKAGE, 'react_native_openharmony.har')
        )
        .split(path.sep)
        .join('/')}`,
    },
  });
  writeStable(path.join(harmonyRoot, 'hvigor/hvigor-config.json5'), {
    modelVersion: '5.0.0',
    dependencies: {
      '@rnoh/hvigor-plugin': path
        .relative(
          path.join(harmonyRoot, 'hvigor'),
          path.join(appRoot, 'node_modules', RNOH_CLI_PACKAGE, 'harmony', hvigorPlugin)
        )
        .split(path.sep)
        .join('/'),
    },
  });
  writeStable(path.join(harmonyRoot, 'AppScope/app.json5'), {
    app: {
      bundleName: 'com.expo.placeholder',
      vendor: 'expo',
      versionCode: 1,
      versionName: config.version ?? '1.0.0',
      icon: '$media:app_icon',
      label: '$string:app_name',
    },
  });
  writeStable(path.join(harmonyRoot, 'AppScope/resources/base/element/string.json'), {
    string: [{ name: 'app_name', value: config.name }],
  });
  writeStable(path.join(entryRoot, 'src/main/resources/base/element/string.json'), {
    string: [
      { name: 'module_desc', value: `${config.name} HarmonyOS entry` },
      { name: 'EntryAbility_desc', value: `${config.name} HarmonyOS entry` },
      { name: 'EntryAbility_label', value: config.name },
    ],
  });
  const modulePath = path.join(entryRoot, 'src/main/module.json5');
  const moduleProfile = JSON5.parse(fs.readFileSync(modulePath, 'utf8'));
  moduleProfile.module.name = entryModuleName;
  writeStable(modulePath, moduleProfile);
  const entryOhPackagePath = path.join(entryRoot, 'oh-package.json5');
  const entryOhPackage = JSON5.parse(fs.readFileSync(entryOhPackagePath, 'utf8'));
  entryOhPackage.name = entryModuleName;
  writeStable(entryOhPackagePath, entryOhPackage);
  fs.writeFileSync(
    path.join(entryRoot, 'src/main/ets/PackageProvider.ets'),
    `import type { RNPackage, RNPackageContext } from '@rnoh/react-native-openharmony';
import { createExpoModulesPackages } from './ExpoModulesPackagesFactory';

export function getRNOHPackages(ctx: RNPackageContext): RNPackage[] {
  return createExpoModulesPackages(ctx);
}
`
  );
  fs.writeFileSync(
    path.join(entryRoot, 'src/main/cpp/PackageProvider.cpp'),
    `#include "RNOH/PackageProvider.h"
#include "generated/RNOHGeneratedPackage.h"
#include "ExpoModulesPackagesProvider.h"

using namespace rnoh;

std::vector<std::shared_ptr<Package>> PackageProvider::getPackages(Package::Context ctx) {
  std::vector<std::shared_ptr<Package>> packages;
  appendExpoModulesPackages(packages, ctx);
  packages.push_back(std::make_shared<RNOHGeneratedPackage>(ctx));
  return packages;
}
`
  );
  fs.writeFileSync(
    path.join(entryRoot, 'src/main/cpp/autolinking.cmake'),
    `cmake_minimum_required(VERSION 3.5)
function(autolink_libraries target)
endfunction()
`
  );
  fs.writeFileSync(
    path.join(entryRoot, 'hvigorfile.ts'),
    `import { hapTasks } from '@ohos/hvigor-ohos-plugin';
import { createRNOHModulePlugin } from '@rnoh/hvigor-plugin';

export default {
  system: hapTasks,
  plugins: [
    createRNOHModulePlugin({
      autolinking: null,
      codegen: {
        rnohModulePath: './oh_modules/@rnoh/react-native-openharmony',
      },
    }),
  ],
};
`
  );
  const abilityPath = path.join(entryRoot, 'src/main/ets/entryability/EntryAbility.ets');
  fs.writeFileSync(
    abilityPath,
    fs
      .readFileSync(abilityPath, 'utf8')
      .replace('entry/ets/workers/RNOHWorker.ets', `${entryModuleName}/ets/workers/RNOHWorker.ets`)
  );
  fs.mkdirSync(path.join(entryRoot, 'src/main/ets/pages'), { recursive: true });
  fs.writeFileSync(path.join(entryRoot, 'src/main/ets/pages/Index.ets'), route3Index(config.slug));
  ensureHarmonyMetroConfig(appRoot);
  console.log(`Generated API 22 Harmony host from ${RNOH_CLI_PACKAGE}`);
}

function hasPlugin(config, pluginName) {
  return (config.plugins ?? []).some(
    (plugin) => plugin === pluginName || (Array.isArray(plugin) && plugin[0] === pluginName)
  );
}

function ensurePermission(moduleProfile, permissionName, reason) {
  moduleProfile.module.requestPermissions ??= [];
  let permission = moduleProfile.module.requestPermissions.find(
    (item) => item.name === permissionName
  );
  if (!permission) {
    permission = { name: permissionName };
    moduleProfile.module.requestPermissions.push(permission);
  }
  if (reason) {
    permission.reason = reason;
    permission.usedScene = { abilities: ['EntryAbility'], when: 'inuse' };
  }
}

function runAutolinking(appRoot, descriptorsPath) {
  const script = fileURLToPath(new URL('./expo-modules-harmony-autolinking.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [
    script,
    '--app-root',
    appRoot,
    '--expo-modules-json',
    descriptorsPath,
    '--sync-project',
  ], {
    stdio: 'inherit',
  });
  if (result.status !== 0)
    throw new Error(`Route 3 autolinking failed with exit code ${result.status ?? 'unknown'}`);
}

function stageHarmonyModules(appRoot) {
  let autolinkingPackage;
  try {
    autolinkingPackage = createRequire(import.meta.url).resolve(
      'expo-modules-autolinking/package.json'
    );
  } catch (_error) {
    throw new Error('expo-modules-autolinking is required to resolve Harmony Expo modules');
  }
  const autolinkingBin = path.join(path.dirname(autolinkingPackage), 'bin/expo-modules-autolinking.js');
  const result = spawnSync(
    process.execPath,
    [
      autolinkingBin,
      'resolve',
      '--platform',
      'harmony',
      '--project-root',
      appRoot,
      '--json',
    ],
    { cwd: appRoot, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } }
  );
  if (result.status !== 0) {
    throw new Error(`Expo Harmony module resolution failed: ${result.stderr || result.stdout}`);
  }
  const resolution = JSON.parse(result.stdout.trim());
  if (!resolution.modules?.some((module) => module.core)) {
    throw new Error(
      'Expo Modules Core Harmony descriptor was not resolved from the installed dependency graph. ' +
        'Install a revision of expo-modules-core that contains its harmony/ source and expo-module.config.json metadata.'
    );
  }

  const stageRoot = path.join(appRoot, '.expo/harmony-modules');
  fs.rmSync(stageRoot, { recursive: true, force: true });
  const rnohHar = path.join(
    appRoot,
    'node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har'
  );
  if (!fs.existsSync(rnohHar)) {
    throw new Error(`React Native OpenHarmony HAR was not found: ${rnohHar}`);
  }

  const stagedModules = resolution.modules.map((descriptor) => {
    const packageRoot = descriptor.packageRoot;
    const packageJsonPath = path.join(packageRoot, 'package.json');
    if (!fs.existsSync(packageJsonPath)) {
      throw new Error(`${descriptor.packageName}: resolved package.json was not found at ${packageJsonPath}`);
    }
    const selectedPackage = readJson(packageJsonPath);
    if (selectedPackage.name !== descriptor.packageName) {
      throw new Error(
        `${descriptor.packageName}: resolver selected a package named ${selectedPackage.name ?? 'unknown'}`
      );
    }
    if (descriptor.packageVersion && descriptor.packageVersion !== selectedPackage.version) {
      throw new Error(
        `${descriptor.packageName}: resolver version ${descriptor.packageVersion} does not match installed revision ${selectedPackage.version}`
      );
    }
    if (!fs.existsSync(path.join(descriptor.sourceDir, 'oh-package.json5'))) {
      throw new Error(
        `${descriptor.packageName}: resolved Harmony source is missing oh-package.json5 at ${descriptor.sourceDir}`
      );
    }

    const targetPackageRoot = path.join(stageRoot, ...descriptor.packageName.split('/'));
    const targetRoot = path.join(targetPackageRoot, 'harmony');
    fs.mkdirSync(targetPackageRoot, { recursive: true });
    fs.cpSync(descriptor.sourceDir, targetRoot, { recursive: true, force: true });
    fs.copyFileSync(
      path.join(packageRoot, 'expo-module.config.json'),
      path.join(targetPackageRoot, 'expo-module.config.json')
    );
    writeStable(path.join(targetPackageRoot, 'package.json'), {
      name: descriptor.packageName,
      version: selectedPackage.version,
    });

    const ohPackagePath = path.join(targetRoot, 'oh-package.json5');
    const ohPackage = readJson(ohPackagePath);
    ohPackage.dependencies ??= {};
    ohPackage.overrides ??= {};
    ohPackage.dependencies['@rnoh/react-native-openharmony'] = `file:${path
      .relative(targetRoot, rnohHar)
      .split(path.sep)
      .join('/')}`;
    ohPackage.overrides['@rnoh/react-native-openharmony'] =
      ohPackage.dependencies['@rnoh/react-native-openharmony'];
    if (!descriptor.core) {
      const coreHar = path.join(
        stageRoot,
        'expo-modules-core/harmony/build/default/outputs/default/expo_modules_core_harmony.har'
      );
      ohPackage.dependencies['@expo/expo-modules-core'] = `file:${path
        .relative(targetRoot, coreHar)
        .split(path.sep)
        .join('/')}`;
    }
    writeStable(ohPackagePath, ohPackage);
    return { ...descriptor, packageRoot: targetPackageRoot, sourceDir: targetRoot };
  });

  resolution.modules = stagedModules;
  const descriptorsPath = path.join(appRoot, '.expo/harmony-autolinking.json');
  writeStable(descriptorsPath, resolution);
  console.log(
    `Resolved ${resolution.modules.length} Harmony Expo module(s) through expo-modules-autolinking`
  );
  return descriptorsPath;
}

function runCommand(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status ?? 'unknown'}): ${command} ${args.join(' ')}`);
  }
}

function hdcArgs(args, target = process.env.HDC_TARGET) {
  return target ? ['-t', target, ...args] : args;
}

function resolveHdcTarget(hdc, cwd) {
  if (process.env.HDC_TARGET) return process.env.HDC_TARGET;
  const result = spawnSync(hdc, ['list', 'targets'], { cwd, encoding: 'utf8' });
  const targets = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && line !== '[Empty]' && !/offline/i.test(line));
  if (targets.length !== 1) {
    throw new Error(
      targets.length === 0
        ? 'No online Harmony device was found. Start an API 22 emulator or set HDC_TARGET.'
        : `Multiple Harmony devices are online; set HDC_TARGET to one of: ${targets.join(', ')}`
    );
  }
  return targets[0].split(/\s+/)[0];
}

function runHdcCommand(hdc, args, cwd, target) {
  const resolvedArgs = hdcArgs(args, target);
  const result = spawnSync(hdc, resolvedArgs, { cwd, encoding: 'utf8' });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  if (result.status !== 0 || /(?:^|\s)(?:error:|\[Fail\]|failed to)/im.test(output)) {
    const error = new Error(
      `HDC command failed (${result.status ?? 'unknown'}): ${hdc} ${resolvedArgs.join(' ')}`
    );
    error.output = output;
    throw error;
  }
  return output;
}

function installHap(hdc, hapPath, bundleName, cwd, target) {
  try {
    runHdcCommand(hdc, ['install', '-r', hapPath], cwd, target);
  } catch (error) {
    if (!/install version downgrade/i.test(error.output ?? '')) throw error;
    console.warn(
      `[expo-harmony] Device has a newer ${bundleName}; preserving data and reinstalling the generated HAP`
    );
    runHdcCommand(hdc, ['shell', 'aa', 'force-stop', bundleName], cwd, target);
    runHdcCommand(hdc, ['uninstall', '-k', bundleName], cwd, target);
    runHdcCommand(hdc, ['install', hapPath], cwd, target);
  }
}

function resolveHostRoots(appRoot, appPackage) {
  const hostConfig = appPackage.harmony?.expoModulesAutolinking ?? {};
  const harmonyRoot = path.resolve(
    appRoot,
    optionValue('--harmony-project-root') ?? hostConfig.harmonyProjectRoot ?? 'harmony'
  );
  const entryRoot = path.resolve(
    harmonyRoot,
    optionValue('--entry-module-root') ?? hostConfig.entryModuleRoot ?? 'entry'
  );
  return { harmonyRoot, entryRoot, hostConfig };
}

async function buildApp(appRoot, { install }) {
  await prebuild(appRoot);
  const hdc =
    process.env.HDC ??
    '/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc';
  const hdcTarget = install ? resolveHdcTarget(hdc, appRoot) : undefined;
  if (hdcTarget) process.env.HDC_TARGET = hdcTarget;
  const requireFromApp = createRequire(path.join(appRoot, 'package.json'));
  const appPackage = readJson(path.join(appRoot, 'package.json'));
  const { harmonyRoot, entryRoot, hostConfig } = resolveHostRoots(appRoot, appPackage);
  const rawfileRoot = path.join(entryRoot, 'src/main/resources/rawfile');
  const entryFile = path.resolve(
    appRoot,
    optionValue('--entry-file') ??
      (fs.existsSync(path.join(appRoot, 'index.harmony.js'))
        ? 'index.harmony.js'
        : requireFromApp.resolve(appPackage.main ?? 'expo/AppEntry'))
  );
  const metroConfig = path.resolve(
    appRoot,
    optionValue('--metro-config') ?? 'metro.harmony.config.js'
  );
  if (!fs.existsSync(entryFile))
    throw new Error(`Harmony JS entry file was not found: ${entryFile}`);
  if (!fs.existsSync(metroConfig))
    throw new Error(`Harmony Metro config was not found: ${metroConfig}`);

  if (!process.argv.includes('--skip-bundle')) {
    const reactNativeCli = requireFromApp.resolve('react-native/cli.js');
    runCommand(
      process.execPath,
      [
        reactNativeCli,
        'bundle-harmony',
        '--entry-file',
        entryFile,
        '--config',
        metroConfig,
        '--bundle-output',
        path.join(rawfileRoot, 'bundle.harmony.js'),
        '--assets-dest',
        path.join(rawfileRoot, 'assets'),
        '--js-engine',
        'any',
        '--dev',
        'false',
        '--minify',
        'true',
      ],
      appRoot
    );
  }

  const autolinking = fileURLToPath(
    new URL('./expo-modules-harmony-autolinking.mjs', import.meta.url)
  );
  const descriptorsPath = path.join(appRoot, '.expo/harmony-autolinking.json');
  const autolinkingArgs = [
    autolinking,
    '--app-root',
    appRoot,
    '--expo-modules-json',
    descriptorsPath,
    '--build',
    '--validate-sdk',
  ];
  if (install) autolinkingArgs.push('--validate-device');
  runCommand(process.execPath, autolinkingArgs, appRoot);

  const outputRoot = path.join(entryRoot, 'build/default/outputs/default');
  const entryModuleName = hostConfig.entryModuleName ?? path.basename(entryRoot);
  const expectedHapName = `${entryModuleName}-default-unsigned.hap`;
  const hapName = fs.existsSync(path.join(outputRoot, expectedHapName))
    ? expectedHapName
    : fs.readdirSync(outputRoot).find((name) => name.endsWith('-unsigned.hap'));
  if (!hapName) throw new Error(`Unsigned HAP was not found under ${outputRoot}`);
  const appProfile = readJson(path.join(harmonyRoot, 'AppScope/app.json5'));
  const bundleName = appProfile.app?.bundleName;
  if (!bundleName) throw new Error('Harmony AppScope/app.json5 has no bundleName');
  const hapPath = path.join(outputRoot, hapName);
  if (!install) {
    console.log(`Built ${bundleName} at ${hapPath}`);
    return;
  }
  installHap(hdc, hapPath, bundleName, appRoot, hdcTarget);
  runHdcCommand(hdc, ['shell', 'aa', 'force-stop', bundleName], appRoot, hdcTarget);
  runHdcCommand(
    hdc,
    ['shell', 'aa', 'start', '-a', 'EntryAbility', '-b', bundleName],
    appRoot,
    hdcTarget
  );
  console.log(`Installed and started ${bundleName} from ${hapPath}`);
}

async function prebuild(appRoot) {
  const descriptorsPath = stageHarmonyModules(appRoot);
  const requireFromApp = createRequire(path.join(appRoot, 'package.json'));
  // Resolve Expo's config pipeline from the CLI that owns this runner. Using
  // the app's copy can silently downgrade platform support when a newer CLI is
  // used to prebuild an older SDK project (for example Expo 54 before Harmony
  // was a first-class platform).
  const requireFromCli = createRequire(import.meta.url);
  const { getConfig } = requireFromCli('@expo/config');
  let { exp: config } = getConfig(appRoot, {
    skipSDKVersionRequirement: true,
    isModdedConfig: true,
  });
  const appPackage = readJson(path.join(appRoot, 'package.json'));
  const hostConfig = appPackage.harmony?.expoModulesAutolinking ?? {};
  const harmonyRoot = path.resolve(
    appRoot,
    optionValue('--harmony-project-root') ?? hostConfig.harmonyProjectRoot ?? 'harmony'
  );
  const entryRoot = path.resolve(
    harmonyRoot,
    optionValue('--entry-module-root') ?? hostConfig.entryModuleRoot ?? 'entry'
  );
  const appScopeRoot = path.join(harmonyRoot, 'AppScope');
  ensureHarmonyMetroConfig(appRoot);
  const modulePath = path.join(entryRoot, 'src/main/module.json5');
  const appPath = path.join(appScopeRoot, 'app.json5');
  if (!fs.existsSync(modulePath) || !fs.existsSync(appPath)) {
    if (fs.existsSync(harmonyRoot)) {
      throw new Error(
        'Harmony host is partial; refusing to overwrite it. Restore module.json5 and AppScope/app.json5 or remove harmony/'
      );
    }
    generateHarmonyHost({ appRoot, harmonyRoot, entryRoot, config, requireFromApp });
  }

  const harmonyConfig = config.harmony ?? {};
  const bundleName =
    harmonyConfig.bundleIdentifier ?? config.android?.package ?? config.ios?.bundleIdentifier;
  if (!bundleName)
    throw new Error('Set expo.harmony.bundleIdentifier, android.package, or ios.bundleIdentifier');
  const schemeValue = harmonyConfig.scheme ?? config.scheme;
  const scheme = Array.isArray(schemeValue) ? schemeValue[0] : schemeValue;
  const imagePicker = pluginOptions(config, 'expo-image-picker');
  const mediaLibrary = pluginOptions(config, 'expo-media-library');
  const stringsPath = path.join(entryRoot, 'src/main/resources/base/element/string.json');
  const colorsPath = path.join(entryRoot, 'src/main/resources/base/element/color.json');

  const appProfile = readJson(appPath);
  const buildProfilePath = path.join(harmonyRoot, 'build-profile.json5');
  if (fs.existsSync(buildProfilePath)) {
    const buildProfile = readJson(buildProfilePath);
    const product = buildProfile.app?.products?.[0];
    const sdk = String(product?.compatibleSdkVersion ?? '');
    const target = String(product?.targetSdkVersion ?? '');
    if (!sdk.includes('(22)') || !target.includes('(22)')) {
      throw new Error(
        `Route 3 requires DevEco API 22; found compatible=${sdk || 'missing'}, target=${target || 'missing'}`
      );
    }
  }
  appProfile.app.bundleName = bundleName;
  appProfile.app.versionName = config.version ?? appProfile.app.versionName;
  if (Number.isInteger(harmonyConfig.versionCode))
    appProfile.app.versionCode = harmonyConfig.versionCode;
  upsertResource(
    path.join(appScopeRoot, 'resources/base/element/string.json'),
    'string',
    'app_name',
    config.name
  );
  upsertResource(stringsPath, 'string', 'EntryAbility_label', config.name);
  upsertResource(stringsPath, 'string', 'module_desc', `${config.name} HarmonyOS entry`);
  upsertResource(stringsPath, 'string', 'EntryAbility_desc', `${config.name} HarmonyOS entry`);
  upsertResource(
    stringsPath,
    'string',
    'media_read_permission_reason',
    mediaLibrary.photosPermission ??
      imagePicker.photosPermission ??
      `${config.name} needs photo access.`
  );
  upsertResource(
    stringsPath,
    'string',
    'media_write_permission_reason',
    mediaLibrary.savePhotosPermission ?? `${config.name} needs permission to save photos.`
  );
  upsertResource(
    stringsPath,
    'string',
    'camera_permission_reason',
    imagePicker.cameraPermission ?? `${config.name} needs camera access.`
  );
  upsertResource(
    colorsPath,
    'color',
    'start_window_background',
    config.splash?.backgroundColor ?? '#FFFFFF'
  );

  const moduleProfile = readJson(modulePath);
  if (hasPlugin(config, 'expo-image-picker')) {
    ensurePermission(
      moduleProfile,
      'ohos.permission.READ_IMAGEVIDEO',
      '$string:media_read_permission_reason'
    );
    ensurePermission(moduleProfile, 'ohos.permission.CAMERA', '$string:camera_permission_reason');
  }
  if (hasPlugin(config, 'expo-media-library')) {
    ensurePermission(
      moduleProfile,
      'ohos.permission.READ_IMAGEVIDEO',
      '$string:media_read_permission_reason'
    );
    ensurePermission(
      moduleProfile,
      'ohos.permission.WRITE_IMAGEVIDEO',
      '$string:media_write_permission_reason'
    );
  }
  const ability =
    moduleProfile.module.abilities?.find(
      (item) => item.name === moduleProfile.module.mainElement
    ) ?? moduleProfile.module.abilities?.[0];
  if (!ability) throw new Error('Harmony entry module has no ability');
  const permissions = moduleProfile.module.requestPermissions ?? [];
  const permissionReasons = new Map([
    ['ohos.permission.READ_IMAGEVIDEO', '$string:media_read_permission_reason'],
    ['ohos.permission.WRITE_IMAGEVIDEO', '$string:media_write_permission_reason'],
    ['ohos.permission.CAMERA', '$string:camera_permission_reason'],
  ]);
  for (const permission of permissions) {
    if (permissionReasons.has(permission.name))
      permission.reason = permissionReasons.get(permission.name);
  }
  if (scheme) {
    ability.skills ??= [];
    ability.skills = ability.skills.filter(
      (skill) =>
        skill._expoHarmonyManaged !== true &&
        !(
          skill.actions?.includes('ohos.want.action.viewData') &&
          skill.entities?.includes('entity.system.browsable') &&
          skill.uris?.some((uri) => uri.scheme === scheme)
        )
    );
    ability.skills.push({
      actions: ['ohos.want.action.viewData'],
      entities: ['entity.system.browsable'],
      uris: [{ scheme }],
    });
  }

  const mediaRoot = path.join(appScopeRoot, 'resources/base/media');
  if (
    copyConfiguredAsset(appRoot, config.icon, path.join(mediaRoot, 'expo_app_icon.png'), 'icon')
  ) {
    appProfile.app.icon = '$media:expo_app_icon';
  }
  const entryMediaRoot = path.join(entryRoot, 'src/main/resources/base/media');
  if (
    copyConfiguredAsset(
      appRoot,
      config.splash?.image,
      path.join(entryMediaRoot, 'expo_start_icon.png'),
      'splash'
    )
  ) {
    ability.startWindowIcon = '$media:expo_start_icon';
  }
  writeStable(appPath, appProfile);
  writeStable(modulePath, moduleProfile);
  writeStable(
    path.join(entryRoot, 'src/main/resources/rawfile/app.config'),
    publicExpoConfig(config)
  );
  writeTextStable(
    path.join(entryRoot, 'src/main/resources/rawfile/expo-linking-uri'),
    scheme ? `${scheme}://` : ''
  );
  migrateGeneratedRoute3Index(entryRoot);
  configureEntryAbility(entryRoot);
  if (config.mods?.harmony) {
    let configPluginsPath;
    try {
      configPluginsPath = requireFromCli.resolve('@expo/config-plugins');
    } catch (_error) {
      configPluginsPath = createRequire(
        requireFromCli.resolve('@expo/config/package.json')
      ).resolve('@expo/config-plugins');
    }
    const { BaseMods, evalModsAsync } = requireFromApp(configPluginsPath);
    config = BaseMods.withHarmonyBaseMods(config, {
      harmonyProjectRoot: harmonyRoot,
      entryModuleRoot: entryRoot,
    });
    await evalModsAsync(config, { projectRoot: appRoot, platforms: ['harmony'] });
    console.log('Applied Route 3 Harmony config-plugin mods');
  }
  writeStable(path.join(harmonyRoot, '.expo-route3-prebuild.json'), {
    bundleName,
    name: config.name,
    scheme: scheme ?? null,
    version: config.version ?? null,
  });
  const knownHarmonyPlugins = new Set(['expo-image-picker', 'expo-media-library']);
  for (const plugin of config.plugins ?? []) {
    const name = Array.isArray(plugin) ? plugin[0] : plugin;
    if (typeof name === 'string' && name.startsWith('expo-') && !knownHarmonyPlugins.has(name)) {
      console.warn(
        `[expo-harmony] config plugin ${name} has no Route 3 Harmony implementation; review it before release`
      );
    }
  }
  runAutolinking(appRoot, descriptorsPath);
  console.log(`Prepared Harmony config for ${config.name} (${bundleName})`);
}

const command = process.argv[2];
if (!['prebuild', 'build', 'run'].includes(command)) {
  throw new Error('Usage: expo-harmony <prebuild|build|run> [--app-root path]');
}
// Normalize aliases such as macOS `/tmp` -> `/private/tmp` before generating
// relative paths consumed by Hvigor, which resolves them from the real path.
const appRoot = fs.realpathSync(path.resolve(optionValue('--app-root') ?? process.cwd()));
if (command === 'prebuild') await prebuild(appRoot);
else await buildApp(appRoot, { install: command === 'run' });
