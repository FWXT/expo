#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import JSON5 from 'json5';

const RNOH_PACKAGE = '@react-native-oh/react-native-harmony';

function readJson(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  return filePath.endsWith('.json5') ? JSON5.parse(source) : JSON.parse(source);
}

function optionValue(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a path`);
  return value;
}

// Normalize aliases such as macOS `/tmp` -> `/private/tmp` before generating
// relative paths consumed by Hvigor, which resolves them from the real path.
const appRoot = fs.realpathSync(path.resolve(optionValue('--app-root') ?? process.cwd()));
const appPackage = readJson(path.join(appRoot, 'package.json'));
const hostConfig = appPackage.harmony?.expoModulesAutolinking ?? {};
const harmonyProjectRoot = path.resolve(
  appRoot,
  optionValue('--harmony-project-root') ?? hostConfig.harmonyProjectRoot ?? 'harmony'
);
const entryModuleRoot = path.resolve(
  harmonyProjectRoot,
  optionValue('--entry-module-root') ?? hostConfig.entryModuleRoot ?? 'entry'
);
const resolveFromApp = createRequire(path.join(appRoot, 'package.json')).resolve;
const dependencyNames = Object.keys(appPackage.dependencies ?? {});
const expoModulesJsonPath = optionValue('--expo-modules-json');
const shouldSyncHars = process.argv.includes('--sync-hars');
const shouldBuild = process.argv.includes('--build');
const shouldSyncProject = process.argv.includes('--sync-project') || shouldBuild;
const shouldValidateDevice = process.argv.includes('--validate-device');
const shouldValidateSdk = process.argv.includes('--validate-sdk');

function writeStable(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (!fs.existsSync(filePath) || fs.readFileSync(filePath, 'utf8') !== content) {
    fs.writeFileSync(filePath, content);
    return true;
  }
  return false;
}

function listFiles(root, fileName) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(root, entry.name);
    if (entry.isDirectory()) return listFiles(entryPath, fileName);
    return entry.name === fileName ? [entryPath] : [];
  });
}

function ensureHostIntegration() {
  const etsRoot = path.join(entryModuleRoot, 'src/main/ets');
  const cppRoot = path.join(entryModuleRoot, 'src/main/cpp');
  const packageProviderPath = path.join(etsRoot, 'PackageProvider.ets');
  const arkTSAlreadyIntegrated = listFiles(etsRoot, 'RNOHPackagesFactory.ets').some((filePath) =>
    fs.readFileSync(filePath, 'utf8').includes('createExpoModulesPackages(ctx)')
  );

  if (!arkTSAlreadyIntegrated) {
    if (!fs.existsSync(packageProviderPath)) {
      writeStable(
        packageProviderPath,
        `/* Generated Route 3 host wrapper. */
import type { RNPackage, RNPackageContext } from '@rnoh/react-native-openharmony';
import { createExpoModulesPackages } from './ExpoModulesPackagesFactory';

export function getRNOHPackages(ctx: RNPackageContext): RNPackage[] {
  return createExpoModulesPackages(ctx);
}
`
      );
    } else {
      let content = fs.readFileSync(packageProviderPath, 'utf8');
      if (!content.includes('createExpoModulesPackages')) {
        const importLine =
          "import { createExpoModulesPackages } from './ExpoModulesPackagesFactory';\n";
        content = importLine + content;
        if (/return\s*\[/.test(content)) {
          content = content.replace(
            /return\s*\[/,
            'return [\n    ...createExpoModulesPackages(ctx),'
          );
        } else if (/return\s+createRNOHPackages\(ctx\);/.test(content)) {
          content = content.replace(
            /return\s+createRNOHPackages\(ctx\);/,
            'return [...createExpoModulesPackages(ctx), ...createRNOHPackages(ctx)];'
          );
        } else {
          throw new Error(
            `Cannot safely integrate Expo modules into ArkTS provider: ${packageProviderPath}`
          );
        }
        writeStable(packageProviderPath, content);
      }
    }
  }

  const cppProviderPath = path.join(cppRoot, 'PackageProvider.cpp');
  if (!fs.existsSync(cppProviderPath)) {
    writeStable(
      cppProviderPath,
      `/* Generated Route 3 host wrapper. */
#include "RNOH/PackageProvider.h"
#include "ExpoModulesPackagesProvider.h"

using namespace rnoh;

std::vector<std::shared_ptr<Package>> PackageProvider::getPackages(Package::Context ctx) {
  std::vector<std::shared_ptr<Package>> packages;
  appendExpoModulesPackages(packages, ctx);
  return packages;
}
`
    );
  } else {
    let content = fs.readFileSync(cppProviderPath, 'utf8');
    if (!content.includes('ExpoModulesPackagesProvider.h')) {
      content = content.replace(
        /(#include\s+["<]RNOH\/PackageProvider\.h[">]\s*\n)/,
        '$1#include "ExpoModulesPackagesProvider.h"\n'
      );
    }
    if (!content.includes('appendExpoModulesPackages(packages, ctx)')) {
      const declaration = /std::vector<std::shared_ptr<Package>>\s+packages\s*;/;
      if (declaration.test(content)) {
        content = content.replace(
          declaration,
          (match) => `${match}\n  appendExpoModulesPackages(packages, ctx);`
        );
      } else {
        // The official RNOH template initializes `auto packages` from its
        // generated factory. Keep that host shape valid while inserting the
        // Route 3 registry immediately after the factory call.
        const factoryInitialization = /(auto\s+packages\s*=\s*createRNOHPackages\(ctx\)\s*;)/;
        if (!factoryInitialization.test(content)) {
          throw new Error(
            `Cannot safely integrate Expo modules into C++ provider: ${cppProviderPath}`
          );
        }
        content = content.replace(
          factoryInitialization,
          (match) => `${match}\n  appendExpoModulesPackages(packages, ctx);`
        );
      }
    }
    writeStable(cppProviderPath, content);
  }

  const workerPath = path.resolve(etsRoot, hostConfig.workerPath ?? 'workers/RNOHWorker.ets');
  if (!fs.existsSync(workerPath)) {
    writeStable(
      workerPath,
      `import { setupRNOHWorker } from '@rnoh/react-native-openharmony/src/main/ets/setupRNOHWorker';
import { getRNOHPackages } from '../PackageProvider';

setupRNOHWorker({
  createWorkerRNInstanceConfig: (_rnInstanceName) => ({ thirdPartyPackagesFactory: getRNOHPackages }),
});
`
    );
  }

  const abilityPath = path.resolve(
    etsRoot,
    hostConfig.entryAbilityPath ?? 'entryability/EntryAbility.ets'
  );
  if (fs.existsSync(abilityPath)) {
    let content = fs.readFileSync(abilityPath, 'utf8');
    if (!content.includes('getRNOHWorkerScriptUrl')) {
      const classOpening = /export\s+default\s+class\s+\w+\s+extends\s+RNAbility\s*\{/;
      if (!classOpening.test(content)) {
        throw new Error(`Cannot safely configure RNOH worker in EntryAbility: ${abilityPath}`);
      }
      content = content.replace(
        classOpening,
        (match) =>
          `${match}\n  protected override getRNOHWorkerScriptUrl(): string {\n    return '${path.basename(entryModuleRoot)}/ets/workers/RNOHWorker.ets';\n  }\n`
      );
      writeStable(abilityPath, content);
    }
    content = fs.readFileSync(abilityPath, 'utf8');
    if (!content.includes('EXPO_APP_FOREGROUND_EVENT')) {
      content = `import { EXPO_APP_BACKGROUND_EVENT, EXPO_APP_FOREGROUND_EVENT } from '@expo/expo-modules-core';\n${content}`;
    }
    if (!content.includes('this.context.eventHub.emit(EXPO_APP_FOREGROUND_EVENT)')) {
      const classEnd = content.lastIndexOf('\n}');
      if (classEnd === -1) {
        throw new Error(`Cannot safely configure Expo lifecycle in EntryAbility: ${abilityPath}`);
      }
      const lifecycleMethods = `

  override onForeground(): void {
    super.onForeground();
    this.context.eventHub.emit(EXPO_APP_FOREGROUND_EVENT);
  }

  override onBackground(): void {
    super.onBackground();
    this.context.eventHub.emit(EXPO_APP_BACKGROUND_EVENT);
  }
`;
      content = `${content.slice(0, classEnd)}${lifecycleMethods}${content.slice(classEnd)}`;
    }
    writeStable(abilityPath, content);
  }
}

function run(command, args, cwd = harmonyProjectRoot) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status ?? 'unknown'}): ${command} ${args.join(' ')}`);
  }
}

function syncBuiltHars() {
  const entryOhModules = path.join(entryModuleRoot, 'oh_modules');
  for (const { dependencyName, config, harPath } of modules) {
    if (!fs.existsSync(harPath))
      throw new Error(`${dependencyName}: HAR has not been built: ${harPath}`);
    const extractRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'expo-harmony-har-'));
    const result = spawnSync('tar', ['-xzf', harPath, '-C', extractRoot], { stdio: 'pipe' });
    if (result.status !== 0) {
      throw new Error(`${dependencyName}: failed to extract HAR: ${result.stderr.toString()}`);
    }
    const targetDirectory = path.join(entryOhModules, ...config.ohPackageName.split('/'));
    fs.rmSync(targetDirectory, { recursive: true, force: true });
    fs.mkdirSync(targetDirectory, { recursive: true });
    fs.cpSync(path.join(extractRoot, 'package'), targetDirectory, { recursive: true, force: true });
    fs.rmSync(extractRoot, { recursive: true, force: true });
  }
  console.log(`Synchronized ${modules.length} Expo Harmony HAR package(s) into entry/oh_modules`);
}

function extractHarPackage(harPath, targetDirectory) {
  if (!fs.existsSync(harPath)) throw new Error(`HAR was not found: ${harPath}`);
  const extractRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'expo-harmony-module-dependency-'));
  const result = spawnSync('tar', ['-xzf', harPath, '-C', extractRoot], { stdio: 'pipe' });
  if (result.status !== 0) {
    throw new Error(`Failed to extract ${harPath}: ${result.stderr.toString()}`);
  }
  fs.rmSync(targetDirectory, { recursive: true, force: true });
  fs.mkdirSync(targetDirectory, { recursive: true });
  fs.cpSync(path.join(extractRoot, 'package'), targetDirectory, { recursive: true, force: true });
  fs.rmSync(extractRoot, { recursive: true, force: true });
}

function syncRnohHar() {
  const rnohPackageRoot = path.dirname(resolveFromApp(`${RNOH_PACKAGE}/package.json`));
  const rnohHar = path.join(rnohPackageRoot, 'react_native_openharmony.har');
  if (!fs.existsSync(rnohHar))
    throw new Error(`${RNOH_PACKAGE}: RNOH HAR was not found: ${rnohHar}`);
  const extractRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'expo-harmony-rnoh-'));
  const result = spawnSync('tar', ['-xzf', rnohHar, '-C', extractRoot], { stdio: 'pipe' });
  if (result.status !== 0) {
    throw new Error(`${RNOH_PACKAGE}: failed to extract HAR: ${result.stderr.toString()}`);
  }
  const targetDirectory = path.join(
    harmonyProjectRoot,
    'oh_modules/@rnoh/react-native-openharmony'
  );
  fs.mkdirSync(targetDirectory, { recursive: true });
  // Preserve app-specific files produced by RNOH codegen while supplying the
  // complete bootstrap runtime and native C++ sources from the installed HAR.
  fs.cpSync(path.join(extractRoot, 'package'), targetDirectory, { recursive: true, force: true });
  patchRnohGlobalBinderBootstrap(targetDirectory);
  fs.rmSync(extractRoot, { recursive: true, force: true });
  console.log(`Synchronized ${RNOH_PACKAGE} bootstrap HAR into the Harmony host`);
}

function patchRnohGlobalBinderBootstrap(rnohRoot) {
  const sourcePath = path.join(rnohRoot, 'src/main/cpp/RNOH/RNInstanceInternal.cpp');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const bufferedBootstrap = `  m_reactInstance->getBufferedRuntimeExecutor()(\n      [binders = m_globalJSIBinders,`;
  const unbufferedBootstrap = `  m_reactInstance->getUnbufferedRuntimeExecutor()(\n      [binders = m_globalJSIBinders,`;

  if (source.includes(unbufferedBootstrap)) return;
  if (!source.includes(bufferedBootstrap)) {
    throw new Error(
      `${RNOH_PACKAGE}: unsupported GlobalJSIBinder bootstrap implementation in ${sourcePath}`
    );
  }

  // RNOH's buffered executor deliberately flushes after the main JS bundle.
  // A GlobalJSIBinder defines globals required while that bundle evaluates,
  // so install it through the runtime executor before runJSBundle is queued.
  fs.writeFileSync(sourcePath, source.replace(bufferedBootstrap, unbufferedBootstrap));
  console.log(`Patched ${RNOH_PACKAGE} GlobalJSIBinder bootstrap to run before the JS bundle`);
}

function patchOrdinaryRNOHPackage(rnohPackage, targetDirectory) {
  if (rnohPackage.patches?.includes('screens-initial-descriptor-children')) {
    const stackPath = path.join(targetDirectory, 'src/main/ets/components/RNSScreenStack.ets');
    const screenPath = path.join(targetDirectory, 'src/main/ets/components/RNSScreen.ets');
    const packagePath = path.join(targetDirectory, 'src/main/ets/RNOHScreensPackage.ets');
    if (!fs.existsSync(stackPath) || !fs.existsSync(screenPath) || !fs.existsSync(packagePath)) {
      throw new Error(
        `${rnohPackage.dependencyName}: react-native-screens ArkTS sources were not found`
      );
    }

    let stack = fs.readFileSync(stackPath, 'utf8');
    const initialDescriptorAssignment =
      '    this.descriptor = this.ctx.descriptorRegistry.getDescriptor<RNSScreenStackDescriptor>(this.tag)';
    const initialDescriptorSync = `${initialDescriptorAssignment}
    // ArkUI may wire @Watch after this initial assignment. Populate Navigation
    // immediately so the first Expo Router screen is not an empty destination.
    if (this.descriptor && this.descriptor.childrenTags) {
      this.onDescriptorChange()
    }`;
    if (!stack.includes(initialDescriptorSync)) {
      if (!stack.includes(initialDescriptorAssignment)) {
        throw new Error(
          `${rnohPackage.dependencyName}: unsupported RNSScreenStack descriptor initialization`
        );
      }
      stack = stack.replace(initialDescriptorAssignment, initialDescriptorSync);
    }
    const unconditionalInitialPush =
      '    this.stackController.pushPathByName(this.stack[0].toString(), null)';
    const guardedInitialPush = `    if (this.stack.length > 0 && this.stackController.getAllPathName().length === 0) {
      this.stackController.pushPathByName(this.stack[0].toString(), null)
    }`;
    if (!stack.includes(guardedInitialPush)) {
      if (!stack.includes(unconditionalInitialPush)) {
        throw new Error(
          `${rnohPackage.dependencyName}: unsupported RNSScreenStack initial navigation push`
        );
      }
      stack = stack.replace(unconditionalInitialPush, guardedInitialPush);
    }
    fs.writeFileSync(stackPath, stack);

    let screen = fs.readFileSync(screenPath, 'utf8');
    const contentSlot = '            ContentSlot(this.ctx.getContentForTag(this.tag))';
    const descriptorChildren = `            // RNSScreen is created by RNSScreenStack, so render Fabric children
            // already present in its descriptor instead of waiting for ContentSlot insertions.
            ForEach(this.descriptor.childrenTags, (childTag: number) => {
              this.ctx.wrappedRNComponentBuilder.builder(this.ctx, childTag)
            }, (childTag: number) => childTag.toString())`;
    if (!screen.includes(descriptorChildren)) {
      if (!screen.includes(contentSlot)) {
        throw new Error(
          `${rnohPackage.dependencyName}: unsupported RNSScreen child rendering implementation`
        );
      }
      screen = screen.replace(contentSlot, descriptorChildren);
    }
    fs.writeFileSync(screenPath, screen);

    let packageSource = fs.readFileSync(packagePath, 'utf8');
    const contentWrapperComponent =
      /  \} else if \(ctx\.componentName == RNSScreenContentWrapper\.NAME\) \{\r?\n    RNSScreenContentWrapper\(\{\r?\n      ctx: ctx\.rnComponentContext,\r?\n      tag: ctx\.tag,\r?\n    \}\)/;
    const projectedContentWrappers = `  } else if (ctx.componentName == 'RNSScreenContentWrapper' || ctx.componentName == 'RNSScreenFooter') {
    // These Fabric-only wrappers own NodeContent with the actual React subtree.
    Stack() {
      ContentSlot(ctx.rnComponentContext.getContentForTag(ctx.tag))
    }`;
    if (!packageSource.includes("ctx.componentName == 'RNSScreenContentWrapper'")) {
      if (!contentWrapperComponent.test(packageSource)) {
        throw new Error(
          `${rnohPackage.dependencyName}: unsupported screens wrapper component builder`
        );
      }
      packageSource = packageSource.replace(contentWrapperComponent, projectedContentWrappers);
    }
    const searchBarRegistration =
      /      \.set\(RNSSearchBar\.NAME, wrapBuilder\(componentBuilder\)\)/;
    const wrapperRegistrations = `      .set(RNSSearchBar.NAME, wrapBuilder(componentBuilder))
      .set('RNSScreenContentWrapper', wrapBuilder(componentBuilder))
      .set('RNSScreenFooter', wrapBuilder(componentBuilder))`;
    if (!packageSource.includes(".set('RNSScreenContentWrapper', wrapBuilder(componentBuilder))")) {
      if (!searchBarRegistration.test(packageSource)) {
        throw new Error(
          `${rnohPackage.dependencyName}: unsupported screens component registration map`
        );
      }
      packageSource = packageSource.replace(searchBarRegistration, wrapperRegistrations);
    }
    fs.writeFileSync(packagePath, packageSource);
  }
  if (rnohPackage.patches?.includes('safe-area-butter-map')) {
    const propsPath = path.join(
      targetDirectory,
      'src/main/cpp/generated/react/renderer/components/react_native_safe_area_context/Props.h'
    );
    if (fs.existsSync(propsPath)) {
      const content = fs.readFileSync(propsPath, 'utf8');
      if (content.includes('butter::map<std::string, RawValue>')) {
        fs.writeFileSync(
          propsPath,
          content.replaceAll(
            'butter::map<std::string, RawValue>',
            'std::unordered_map<std::string, RawValue>'
          )
        );
      }
    }
  }
  if (rnohPackage.patches?.includes('generated-butter-map')) {
    for (const filePath of listFiles(
      path.join(targetDirectory, 'src/main/cpp/generated'),
      'Props.h'
    )) {
      const content = fs.readFileSync(filePath, 'utf8');
      if (content.includes('butter::map<std::string, RawValue>')) {
        fs.writeFileSync(
          filePath,
          content.replaceAll(
            'butter::map<std::string, RawValue>',
            'std::unordered_map<std::string, RawValue>'
          )
        );
      }
    }
  }
  if (rnohPackage.patches?.includes('svg-cache-scale-float')) {
    const pathComponentHeader = path.join(
      targetDirectory,
      'src/main/cpp/componentInstances/RNSVGPathComponentInstance.h'
    );
    if (fs.existsSync(pathComponentHeader)) {
      const content = fs.readFileSync(pathComponentHeader, 'utf8');
      fs.writeFileSync(
        pathComponentHeader,
        content.replace('    Float m_cacheScale;', '    float m_cacheScale;')
      );
    }
  }
  if (rnohPackage.patches?.includes('svg-image-rn82-api')) {
    const descriptorHeader = path.join(
      targetDirectory,
      'src/main/cpp/svgImage/RNSVGImageComponentDescriptor.h'
    );
    if (fs.existsSync(descriptorHeader)) {
      let content = fs.readFileSync(descriptorHeader, 'utf8');
      content = content.replace(
        /    void adopt\(ShadowNode::Unshared const &shadowNode\) const override \{\r?\n        ConcreteComponentDescriptor::adopt\(shadowNode\);\r?\n\r?\n        auto imageShadowNode = std::static_pointer_cast<RNSVGImageShadowNode>\(shadowNode\);/,
        `    void adopt(ShadowNode &shadowNode) const override {
        ConcreteComponentDescriptor::adopt(shadowNode);

        auto *imageShadowNode = static_cast<RNSVGImageShadowNode *>(&shadowNode);`
      );
      fs.writeFileSync(descriptorHeader, content);
    }
    const shadowNodeHeader = path.join(
      targetDirectory,
      'src/main/cpp/svgImage/RNSVGImageShadowNode.h'
    );
    if (fs.existsSync(shadowNodeHeader)) {
      let content = fs.readFileSync(shadowNodeHeader, 'utf8');
      content = content.replace(
        /    static RNSVGImageState initialStateData\(ShadowNodeFragment const &fragment,\r?\n                                            ShadowNodeFamilyFragment const &familyFragment,\r?\n                                            ComponentDescriptor const &componentDescriptor\) \{\r?\n        auto imageSource = ImageSource\{ImageSource::Type::Invalid\};\r?\n        return \{imageSource, \{imageSource, nullptr, \{\}\}\};\r?\n    \}/,
        `    static RNSVGImageState initialStateData(const Props::Shared &props,
                                            const ShadowNodeFamily::Shared &family,
                                            const ComponentDescriptor &componentDescriptor) {
        auto imageSource = ImageSource{ImageSource::Type::Invalid};
        return {imageSource, {imageSource, nullptr}};
    }`
      );
      fs.writeFileSync(shadowNodeHeader, content);
    }
  }
  if (rnohPackage.patches?.includes('svg-foreign-object-native-node-api')) {
    for (const fileName of [
      'RNSVGForeignObjectComponentInstance.cpp',
      'RNSVGSvgViewComponentInstance.cpp',
    ]) {
      const sourcePath = path.join(targetDirectory, 'src/main/cpp/componentInstances', fileName);
      if (fs.existsSync(sourcePath)) {
        let content = fs.readFileSync(sourcePath, 'utf8');
        if (!content.includes('RNOH/arkui/NativeNodeApi.h')) {
          const firstLocalInclude = content.match(/#include "[^"]+"/);
          if (firstLocalInclude) {
            content = content.replace(
              firstLocalInclude[0],
              `${firstLocalInclude[0]}\n#include "RNOH/arkui/NativeNodeApi.h"`
            );
          }
        }
        fs.writeFileSync(sourcePath, content);
      }
    }
  }
  if (rnohPackage.patches?.includes('gesture-handler-systrace-header')) {
    const packageSource = path.join(
      targetDirectory,
      'src/main/cpp/RnohReactNativeHarmonyGestureHandlerPackage.cpp'
    );
    if (fs.existsSync(packageSource)) {
      const content = fs.readFileSync(packageSource, 'utf8');
      fs.writeFileSync(
        packageSource,
        content.replace(
          '#include <react/renderer/debug/SystraceSection.h>',
          '#include <cxxreact/SystraceSection.h>'
        )
      );
    }
  }
  if (rnohPackage.patches?.includes('view-shot-module-name')) {
    for (const filePath of [
      path.join(targetDirectory, 'src/main/cpp/ViewShotPackage.h'),
      path.join(targetDirectory, 'src/main/ets/ViewShotPackage.ts'),
    ]) {
      if (!fs.existsSync(filePath)) continue;
      const content = fs.readFileSync(filePath, 'utf8');
      fs.writeFileSync(
        filePath,
        content
          .replaceAll('"ViewShotTurboModule"', '"RNViewShot"')
          .replaceAll("'ViewShotTurboModule'", "'RNViewShot'")
      );
    }

    const turboModulePath = path.join(targetDirectory, 'src/main/ets/ViewShotTurboModule.ts');
    if (!fs.existsSync(turboModulePath)) {
      throw new Error(`${rnohPackage.dependencyName}: ViewShotTurboModule.ts was not found`);
    }
    let turboModuleSource = fs.readFileSync(turboModulePath, 'utf8');
    const directFabricTagSnapshot =
      "      componentSnapshot.get(tag + '').then((pixmap: image.PixelMap) => {";
    const nativeNodeSnapshot = `      const nativeNodeId = this.ctx.rnInstance.getNativeNodeIdByTag(tag);
      if (!nativeNodeId) {
        reject(\`componentSnapshot failed: no native ArkUI node for React tag \${tag}\`);
        return;
      }
      componentSnapshot.get(nativeNodeId).then((pixmap: image.PixelMap) => {`;
    if (!turboModuleSource.includes(nativeNodeSnapshot)) {
      if (!turboModuleSource.includes(directFabricTagSnapshot)) {
        throw new Error(`${rnohPackage.dependencyName}: unsupported captureRef implementation`);
      }
      turboModuleSource = turboModuleSource.replace(directFabricTagSnapshot, nativeNodeSnapshot);
      fs.writeFileSync(turboModulePath, turboModuleSource);
    }
  }
}

function syncOrdinaryRNOHHars() {
  const roots = [
    path.join(harmonyProjectRoot, 'oh_modules'),
    path.join(entryModuleRoot, 'oh_modules'),
  ];
  for (const rnohPackage of ordinaryRNOHPackages) {
    const extractRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'expo-harmony-rnoh-library-'));
    const result = spawnSync('tar', ['-xzf', rnohPackage.harPath, '-C', extractRoot], {
      stdio: 'pipe',
    });
    if (result.status !== 0) {
      throw new Error(
        `${rnohPackage.dependencyName}: failed to extract HAR: ${result.stderr.toString()}`
      );
    }
    for (const root of roots) {
      const targetDirectory = path.join(root, ...rnohPackage.ohPackageName.split('/'));
      fs.rmSync(targetDirectory, { recursive: true, force: true });
      fs.mkdirSync(targetDirectory, { recursive: true });
      fs.cpSync(path.join(extractRoot, 'package'), targetDirectory, {
        recursive: true,
        force: true,
      });
      patchOrdinaryRNOHPackage(rnohPackage, targetDirectory);
    }
    fs.rmSync(extractRoot, { recursive: true, force: true });
  }
  if (ordinaryRNOHPackages.length > 0) {
    console.log(
      `Synchronized ${ordinaryRNOHPackages.length} ordinary RNOH HAR package(s) discovered from app dependencies`
    );
  }
}

function writeOrdinaryRNOHIntegration() {
  const etsOutput = path.join(entryModuleRoot, 'src/main/ets/OrdinaryRNOHPackagesFactory.ets');
  const etsImports = ordinaryRNOHPackages.map(({ etsImport }) => etsImport).join('\n');
  const etsConstructors = ordinaryRNOHPackages
    .map(({ etsClassName }) => `    new ${etsClassName}(ctx),`)
    .join('\n');
  writeStable(
    etsOutput,
    `/* Generated from the app's ordinary React Native dependencies. */
import type { RNPackage, RNPackageContext } from '@rnoh/react-native-openharmony';
${etsImports}

export function createOrdinaryRNOHPackages(ctx: RNPackageContext): RNPackage[] {
  return [
${etsConstructors}
  ];
}
`
  );

  const cppOutput = path.join(entryModuleRoot, 'src/main/cpp/OrdinaryRNOHPackagesProvider.h');
  const cppIncludes = ordinaryRNOHPackages
    .map(({ cppHeaderName }) => `#include "${cppHeaderName}"`)
    .join('\n');
  const cppConstructors = ordinaryRNOHPackages
    .map(
      ({ cppClassName, cppQualifiedClassName }) =>
        `  packages.push_back(std::make_shared<${cppQualifiedClassName ?? `rnoh::${cppClassName}`}>(ctx));`
    )
    .join('\n');
  writeStable(
    cppOutput,
    `/* Generated from the app's ordinary React Native dependencies. */
#pragma once
#include <memory>
#include <vector>
#include "RNOH/Package.h"
${cppIncludes}

inline void appendOrdinaryRNOHPackages(
    std::vector<rnoh::Package::Shared>& packages,
    const rnoh::Package::Context& ctx) {
${cppConstructors}
}
`
  );

  const cmakeOutput = path.join(entryModuleRoot, 'src/main/cpp/autolinking.cmake');
  const cmakeLibraries = ordinaryRNOHPackages
    .map(
      ({
        ohPackageName,
        cmakeLibraryTargetName,
      }) => `    add_subdirectory("\${OH_MODULES_DIR}/${ohPackageName}/src/main/cpp" ./rnoh_autolink/${cmakeLibraryTargetName})
    target_link_libraries(\${target} PUBLIC ${cmakeLibraryTargetName})`
    )
    .join('\n');
  writeStable(
    cmakeOutput,
    `# Generated from the app's ordinary React Native dependencies.
cmake_minimum_required(VERSION 3.5)

function(autolink_libraries target)
${cmakeLibraries}
endfunction()
`
  );

  const packageProviderPath = path.join(entryModuleRoot, 'src/main/ets/PackageProvider.ets');
  let etsProvider = fs.readFileSync(packageProviderPath, 'utf8');
  if (!etsProvider.includes('createOrdinaryRNOHPackages')) {
    etsProvider = `import { createOrdinaryRNOHPackages } from './OrdinaryRNOHPackagesFactory';\n${etsProvider}`;
    if (/return\s+createExpoModulesPackages\(ctx\);/.test(etsProvider)) {
      etsProvider = etsProvider.replace(
        /return\s+createExpoModulesPackages\(ctx\);/,
        'return [...createExpoModulesPackages(ctx), ...createOrdinaryRNOHPackages(ctx)];'
      );
    } else if (/return\s*\[/.test(etsProvider)) {
      etsProvider = etsProvider.replace(
        /return\s*\[/,
        'return [\n    ...createOrdinaryRNOHPackages(ctx),'
      );
    } else {
      throw new Error(`Cannot safely integrate ordinary RNOH packages into ${packageProviderPath}`);
    }
    writeStable(packageProviderPath, etsProvider);
  }

  const cppProviderPath = path.join(entryModuleRoot, 'src/main/cpp/PackageProvider.cpp');
  let cppProvider = fs.readFileSync(cppProviderPath, 'utf8');
  if (!cppProvider.includes('OrdinaryRNOHPackagesProvider.h')) {
    cppProvider = cppProvider.replace(
      /(#include\s+["<]RNOH\/PackageProvider\.h[">]\s*\n)/,
      '$1#include "OrdinaryRNOHPackagesProvider.h"\n'
    );
  }
  if (!cppProvider.includes('appendOrdinaryRNOHPackages(packages, ctx)')) {
    const expoAppend = 'appendExpoModulesPackages(packages, ctx);';
    if (!cppProvider.includes(expoAppend)) {
      throw new Error(`Cannot safely integrate ordinary RNOH C++ packages into ${cppProviderPath}`);
    }
    cppProvider = cppProvider.replace(
      expoAppend,
      `${expoAppend}\n  appendOrdinaryRNOHPackages(packages, ctx);`
    );
  }
  writeStable(cppProviderPath, cppProvider);
}

if (!expoModulesJsonPath || !fs.existsSync(expoModulesJsonPath)) {
  throw new Error(
    'Harmony Expo module descriptors are required. Run through expo prebuild/run:harmony.'
  );
}
const officialResolution = readJson(expoModulesJsonPath);
const modules = (officialResolution.modules ?? []).map((descriptor) => {
  for (const key of ['packageName', 'sourceDir', 'ohPackageName', 'harName', 'hvigorModuleName']) {
    if (!descriptor[key]) throw new Error(`Harmony descriptor is missing ${key}`);
  }
  if (!descriptor.arktsPackageClass) {
    throw new Error(`${descriptor.packageName}: harmony.arktsPackageClass is required`);
  }
  if (descriptor.core && (!descriptor.cppPackageClass || !descriptor.cppPackageHeader)) {
    throw new Error(
      `${descriptor.packageName}: core Harmony modules require cppPackageClass and cppPackageHeader`
    );
  }
  const config = {
    mainHarPath: 'build/default/outputs/default',
    harFileName: descriptor.harName,
    hvigorModuleName: descriptor.hvigorModuleName,
    ohPackageName: descriptor.ohPackageName,
    etsPackageClassName: descriptor.arktsPackageClass,
    cppPackageClassName: descriptor.cppPackageClass,
    cppPackageHeaderPath: descriptor.cppPackageHeader,
    expoModulesCore: descriptor.core === true,
    route3Module: descriptor.core !== true,
    requiredSysCaps: descriptor.requiredSysCaps ?? [],
    cmakeLibraryTargetName: descriptor.cmakeLibraryTargetName,
    views: descriptor.views ?? [],
  };
  const packageRoot = descriptor.sourceDir;
  return {
    dependencyName: descriptor.packageName,
    packageRoot,
    config,
    harPath: path.join(packageRoot, config.mainHarPath, config.harFileName),
    moduleNames: descriptor.modules ?? [],
  };
});

// Ordinary React Native libraries stay on the standard RNOH package path. They
// are deliberately kept separate from Expo Route 3 feature modules: Expo
// modules use ModuleDefinition + the Expo JSI registry, while these packages
// may use RNOH TurboModules/Fabric as their upstream Harmony ports require.
//
// Several published @react-native-oh-tpl packages predate complete RNOH
// autolinking metadata, so keep the missing class/header information here until
// those packages publish it themselves. Discovery is still driven by the
// target application's direct dependencies and each port's `harmony.alias`.
const ordinaryRNOHDefaults = {
  '@react-native-oh-tpl/react-native-safe-area-context': {
    alias: 'react-native-safe-area-context',
    ohPackageName: '@react-native-oh-tpl/react-native-safe-area-context',
    harFileName: 'safe_area.har',
    etsImport:
      "import { SafeAreaViewPackage } from '@react-native-oh-tpl/react-native-safe-area-context';",
    etsClassName: 'SafeAreaViewPackage',
    cppClassName: 'SafeAreaViewPackage',
    cppHeaderName: 'SafeAreaViewPackage.h',
    cmakeLibraryTargetName: 'rnoh_safe_area',
    patches: ['safe-area-butter-map'],
  },
  '@react-native-oh-tpl/react-native-screens': {
    alias: 'react-native-screens',
    ohPackageName: '@react-native-oh-tpl/react-native-screens',
    harFileName: 'screens.har',
    etsImport: "import RNOHScreensPackage from '@react-native-oh-tpl/react-native-screens';",
    etsClassName: 'RNOHScreensPackage',
    cppClassName: 'ScreensPackage',
    cppQualifiedClassName: 'ScreensPackage',
    cppHeaderName: 'ScreensPackage.h',
    cmakeLibraryTargetName: 'rnoh_screens',
    patches: ['screens-initial-descriptor-children'],
  },
  '@react-native-oh-tpl/async-storage': {
    alias: '@react-native-async-storage/async-storage',
    ohPackageName: '@react-native-oh-tpl/async-storage',
    harFileName: 'async_storage.har',
    etsImport: "import { AsyncStoragePackage } from '@react-native-oh-tpl/async-storage';",
    etsClassName: 'AsyncStoragePackage',
    cppClassName: 'AsyncStoragePackage',
    cppHeaderName: 'AsyncStoragePackage.h',
    cmakeLibraryTargetName: 'rnoh_async_storage',
  },
  '@react-native-oh-tpl/react-native-gesture-handler': {
    alias: 'react-native-gesture-handler',
    ohPackageName: '@react-native-oh-tpl/react-native-gesture-handler',
    harFileName: 'gesture_handler.har',
    etsImport:
      "import RNOHGestureHandlerPackage from '@react-native-oh-tpl/react-native-gesture-handler';",
    etsClassName: 'RNOHGestureHandlerPackage',
    cppClassName: 'GestureHandlerPackage',
    cppHeaderName: 'GestureHandlerPackage.h',
    cmakeLibraryTargetName: 'rnoh_gesture_handler',
    patches: ['gesture-handler-systrace-header'],
    requiredJavaScriptDependencies: [{ request: 'lodash/isEqual', install: 'lodash@4.17.21' }],
  },
  '@react-native-oh-tpl/react-native-svg': {
    alias: 'react-native-svg',
    ohPackageName: '@react-native-oh-tpl/react-native-svg',
    harFileName: 'svg.har',
    etsImport: "import { SvgPackage } from '@react-native-oh-tpl/react-native-svg';",
    etsClassName: 'SvgPackage',
    cppClassName: 'SVGPackage',
    cppHeaderName: 'SVGPackage.h',
    cmakeLibraryTargetName: 'rnoh_svg',
    patches: [
      'generated-butter-map',
      'svg-cache-scale-float',
      'svg-image-rn82-api',
      'svg-foreign-object-native-node-api',
    ],
  },
  '@react-native-oh-tpl/react-native-view-shot': {
    alias: 'react-native-view-shot',
    ohPackageName: '@react-native-oh-tpl/react-native-view-shot',
    harFileName: 'view_shot.har',
    etsImport: "import { ViewShotPackage } from '@react-native-oh-tpl/react-native-view-shot';",
    etsClassName: 'ViewShotPackage',
    cppClassName: 'ViewShotPackage',
    cppHeaderName: 'ViewShotPackage.h',
    cmakeLibraryTargetName: 'rnoh_view_shot',
    patches: ['view-shot-module-name'],
  },
};

const appDependencySet = new Set(dependencyNames);
let reactNativeVersion = '';
try {
  reactNativeVersion =
    readJson(resolveFromApp('react-native/package.json')).version ?? '';
} catch (_error) {
  throw new Error('react-native is not installed; Route 3 requires React Native 0.82.x');
}
if (!/^0\.82\./.test(reactNativeVersion)) {
  throw new Error(
    `Unsupported react-native ${reactNativeVersion || 'unknown'}; Route 3 requires React Native 0.82.x`
  );
}

const missingOrdinaryRNOHPorts = Object.entries(ordinaryRNOHDefaults)
  .filter(
    ([portName, defaults]) =>
      appDependencySet.has(defaults.alias) && !appDependencySet.has(portName)
  )
  .map(([portName, defaults]) => `${defaults.alias} -> ${portName}`);
if (missingOrdinaryRNOHPorts.length > 0) {
  throw new Error(
    `Missing Harmony ports for installed React Native libraries:\n- ${missingOrdinaryRNOHPorts.join('\n- ')}\n` +
      'Install the listed @react-native-oh-tpl packages as direct dependencies before running expo-harmony.'
  );
}

const missingOrdinaryRNOHJavaScriptDependencies = Object.entries(ordinaryRNOHDefaults)
  .filter(([portName]) => appDependencySet.has(portName))
  .flatMap(([portName, defaults]) =>
    (defaults.requiredJavaScriptDependencies ?? []).flatMap((dependency) => {
      try {
        resolveFromApp(dependency.request);
        return [];
      } catch (_error) {
        return [`${portName} requires ${dependency.request}; install ${dependency.install}`];
      }
    })
  );
if (missingOrdinaryRNOHJavaScriptDependencies.length > 0) {
  throw new Error(
    `Missing JavaScript dependencies required by Harmony ports:\n- ${missingOrdinaryRNOHJavaScriptDependencies.join('\n- ')}\n` +
      'Install the listed dependencies before running expo-harmony.'
  );
}

const ordinaryRNOHPackages = dependencyNames.flatMap((dependencyName) => {
  const defaults = ordinaryRNOHDefaults[dependencyName];
  if (!defaults) return [];
  let packageJsonPath;
  try {
    packageJsonPath = resolveFromApp(`${dependencyName}/package.json`);
  } catch (_error) {
    return [];
  }
  const packageRoot = path.dirname(packageJsonPath);
  const packageJson = readJson(packageJsonPath);
  const alias = packageJson.harmony?.alias;
  if (alias !== defaults.alias) {
    throw new Error(
      `${dependencyName}: expected harmony.alias ${defaults.alias}, received ${alias ?? 'none'}`
    );
  }
  const harPath = path.join(packageRoot, 'harmony', defaults.harFileName);
  if (!fs.existsSync(harPath)) {
    throw new Error(`${dependencyName}: Harmony HAR was not found: ${harPath}`);
  }
  return [{ dependencyName, alias, packageRoot, harPath, ...defaults }];
});

modules.sort((left, right) => {
  if (left.config.expoModulesCore) return -1;
  if (right.config.expoModulesCore) return 1;
  return left.dependencyName.localeCompare(right.dependencyName);
});

if (!modules.some((module) => module.config.expoModulesCore)) {
  throw new Error('Expo Modules Core Harmony package is not installed');
}

const packageNames = new Set();
const hvigorModuleNames = new Set();
const moduleOwners = new Map();
const viewOwners = new Map();
const views = [];
for (const module of modules) {
  if (packageNames.has(module.config.ohPackageName)) {
    throw new Error(`Duplicate Harmony OHPM package: ${module.config.ohPackageName}`);
  }
  packageNames.add(module.config.ohPackageName);
  if (hvigorModuleNames.has(module.config.hvigorModuleName)) {
    throw new Error(`Duplicate Harmony Hvigor module: ${module.config.hvigorModuleName}`);
  }
  hvigorModuleNames.add(module.config.hvigorModuleName);
  for (const moduleName of module.moduleNames) {
    if (moduleOwners.has(moduleName)) {
      throw new Error(
        `Duplicate Expo Harmony module ${moduleName}: ${moduleOwners.get(moduleName)} and ${module.dependencyName}`
      );
    }
    moduleOwners.set(moduleName, module.dependencyName);
  }
  for (const view of module.config.views ?? []) {
    if (!view.moduleName || !view.viewName) {
      throw new Error(
        `${module.dependencyName}: every harmony.views entry requires moduleName and viewName`
      );
    }
    if (!module.config.expoModulesCore && !module.moduleNames.includes(view.moduleName)) {
      throw new Error(
        `${module.dependencyName}: view module ${view.moduleName} is not listed in moduleNames`
      );
    }
    // Expo's requireNativeViewManager(moduleName) omits the view suffix for the
    // default view. Named views keep the _<viewName> suffix.
    const componentName =
      view.viewName === 'default'
        ? `ViewManagerAdapter_${view.moduleName}`
        : `ViewManagerAdapter_${view.moduleName}_${view.viewName}`;
    if (viewOwners.has(componentName)) {
      throw new Error(
        `Duplicate Expo Harmony view ${componentName}: ${viewOwners.get(componentName)} and ${module.dependencyName}`
      );
    }
    viewOwners.set(componentName, module.dependencyName);
    views.push({ ...view, componentName, dependencyName: module.dependencyName });
  }
}

function validateDeviceSysCaps() {
  const hdc =
    process.env.HDC ??
    '/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc';
  if (!fs.existsSync(hdc)) throw new Error(`HDC was not found: ${hdc}`);
  const hdcArgs = process.env.HDC_TARGET
    ? ['-t', process.env.HDC_TARGET, 'shell', 'param get']
    : ['shell', 'param get'];
  const result = spawnSync(hdc, hdcArgs, { encoding: 'utf8' });
  if (result.status !== 0)
    throw new Error(`Unable to read device capabilities with HDC: ${result.stderr}`);
  const deviceApi = result.stdout.match(/const\.ohos\.apiversion\s*=\s*(\d+)/)?.[1];
  if (deviceApi !== '22')
    throw new Error(
      `Route 3 requires an API 22 device; connected device reports API ${deviceApi ?? 'unknown'}`
    );
  const supported = new Set(
    result.stdout.split('\n').flatMap((line) => {
      const match = line.match(/const\.(SystemCapability(?:\.[A-Za-z0-9]+)+)\s*=\s*true/);
      return match ? [match[1]] : [];
    })
  );
  const missing = modules.flatMap(({ dependencyName, config }) =>
    (config.requiredSysCaps ?? [])
      .filter((syscap) => !supported.has(syscap))
      .map((syscap) => `${dependencyName}: ${syscap}`)
  );
  if (missing.length > 0) {
    throw new Error(
      `Connected device is missing Route 3 system capabilities:\n${missing.join('\n')}`
    );
  }
  console.log(
    `Validated API 22 device system capabilities for ${modules.length} Expo Harmony package(s)`
  );
}

function validateSdkSysCaps() {
  const devEcoRoot = process.env.DEVECO_STUDIO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
  const candidates = [
    process.env.HARMONY_SYSCAP_FILE,
    path.join(devEcoRoot, 'sdk/default/openharmony/ets/api/device-define/default.json'),
    path.join(devEcoRoot, 'sdk/default/openharmony/js/api/device-define/default.json'),
  ].filter(Boolean);
  const syscapFile = candidates.find((candidate) => fs.existsSync(candidate));
  if (!syscapFile)
    throw new Error(`Harmony API 22 syscap definition was not found under ${devEcoRoot}`);
  const sdkSysCaps = new Set(readJson(syscapFile).SysCaps ?? []);
  const missing = modules.flatMap(({ dependencyName, config }) =>
    (config.requiredSysCaps ?? [])
      .filter((syscap) => !sdkSysCaps.has(syscap))
      .map((syscap) => `${dependencyName}: ${syscap}`)
  );
  if (missing.length > 0) {
    throw new Error(
      `Harmony API 22 SDK is missing Route 3 system capabilities:\n${missing.join('\n')}`
    );
  }
  console.log(`Validated API 22 SDK system capabilities from ${syscapFile}`);
}

if (shouldValidateDevice) validateDeviceSysCaps();
if (shouldValidateSdk) validateSdkSysCaps();

if (shouldSyncProject) {
  const statePath = path.join(harmonyProjectRoot, '.expo-route3-autolinking.json');
  const previousState = fs.existsSync(statePath)
    ? readJson(statePath)
    : { ohPackageNames: [], hvigorModuleNames: [], ordinaryOhPackageNames: [] };
  const ohPackagePath = path.join(entryModuleRoot, 'oh-package.json5');
  const ohPackage = readJson(ohPackagePath);
  ohPackage.dependencies ??= {};
  for (const packageName of previousState.ohPackageNames) {
    delete ohPackage.dependencies[packageName];
  }
  for (const packageName of previousState.ordinaryOhPackageNames ?? []) {
    delete ohPackage.dependencies[packageName];
  }
  for (const { packageRoot, config } of modules) {
    const dependencyPath = [
      path.relative(entryModuleRoot, packageRoot).split(path.sep).join('/'),
      config.mainHarPath,
      config.harFileName,
    ].join('/');
    const currentValue = ohPackage.dependencies[config.ohPackageName];
    const generatedValue = `file:${dependencyPath}`;
    if (currentValue !== undefined && currentValue !== generatedValue) {
      throw new Error(
        `Cannot replace user-managed OHPM dependency ${config.ohPackageName}: ${currentValue}`
      );
    }
    ohPackage.dependencies[config.ohPackageName] = generatedValue;
  }
  for (const rnohPackage of ordinaryRNOHPackages) {
    const dependencyPath = path
      .relative(entryModuleRoot, rnohPackage.harPath)
      .split(path.sep)
      .join('/');
    const generatedValue = `file:${dependencyPath}`;
    const currentValue = ohPackage.dependencies[rnohPackage.ohPackageName];
    if (currentValue !== undefined && currentValue !== generatedValue) {
      throw new Error(
        `Cannot replace user-managed ordinary RNOH dependency ${rnohPackage.ohPackageName}: ${currentValue}`
      );
    }
    ohPackage.dependencies[rnohPackage.ohPackageName] = generatedValue;
  }

  const rootOhPackagePath = path.join(harmonyProjectRoot, 'oh-package.json5');
  const rootOhPackage = readJson(rootOhPackagePath);
  rootOhPackage.dependencies ??= {};
  for (const packageName of previousState.ordinaryOhPackageNames ?? []) {
    delete rootOhPackage.dependencies[packageName];
  }
  for (const rnohPackage of ordinaryRNOHPackages) {
    const dependencyPath = path
      .relative(harmonyProjectRoot, rnohPackage.harPath)
      .split(path.sep)
      .join('/');
    const generatedValue = `file:${dependencyPath}`;
    const currentValue = rootOhPackage.dependencies[rnohPackage.ohPackageName];
    if (currentValue !== undefined && currentValue !== generatedValue) {
      throw new Error(
        `Cannot replace user-managed root RNOH dependency ${rnohPackage.ohPackageName}: ${currentValue}`
      );
    }
    rootOhPackage.dependencies[rnohPackage.ohPackageName] = generatedValue;
  }

  const buildProfilePath = path.join(harmonyProjectRoot, 'build-profile.json5');
  const buildProfile = readJson(buildProfilePath);
  const previousModuleNames = new Set(previousState.hvigorModuleNames);
  buildProfile.modules = buildProfile.modules.filter(({ name }) => !previousModuleNames.has(name));
  for (const { packageRoot, config } of modules) {
    const generatedModule = {
      name: config.hvigorModuleName,
      srcPath: path
        .relative(path.dirname(buildProfilePath), packageRoot)
        .split(path.sep)
        .join('/'),
      targets: [{ name: 'default', applyToProducts: ['default'] }],
    };
    const existingModule = buildProfile.modules.find(
      ({ name }) => name === config.hvigorModuleName
    );
    if (existingModule !== undefined) {
      if (JSON.stringify(existingModule) !== JSON.stringify(generatedModule)) {
        throw new Error(`Cannot replace user-managed Hvigor module ${config.hvigorModuleName}`);
      }
      continue;
    }
    buildProfile.modules.push(generatedModule);
  }

  const nextState = {
    ohPackageNames: modules.map(({ config }) => config.ohPackageName),
    hvigorModuleNames: modules.map(({ config }) => config.hvigorModuleName),
    ordinaryOhPackageNames: ordinaryRNOHPackages.map(({ ohPackageName }) => ohPackageName),
  };
  for (const [filePath, value] of [
    [ohPackagePath, ohPackage],
    [rootOhPackagePath, rootOhPackage],
    [buildProfilePath, buildProfile],
    [statePath, nextState],
  ]) {
    const content = `${JSON.stringify(value, null, 2)}\n`;
    if (!fs.existsSync(filePath) || fs.readFileSync(filePath, 'utf8') !== content) {
      fs.writeFileSync(filePath, content);
    }
  }
  console.log(
    `Synchronized ${modules.length} Expo Harmony project dependency and Hvigor module entries`
  );
  ensureHostIntegration();
  writeOrdinaryRNOHIntegration();
}

if (shouldSyncHars) {
  syncBuiltHars();
}

const etsOutput = path.join(entryModuleRoot, 'src/main/ets/ExpoModulesPackagesFactory.ets');
const cppOutput = path.join(entryModuleRoot, 'src/main/cpp/ExpoModulesPackagesProvider.h');
const etsImports = modules
  .map(({ config }) => `import ${config.etsPackageClassName} from '${config.ohPackageName}';`)
  .join('\n');
const etsViewRegistrations = views
  .map(
    ({ componentName, moduleName, viewName }) =>
      `  registerExpoRoute3View(${JSON.stringify(componentName)}, ${JSON.stringify(moduleName)}, ${JSON.stringify(viewName)});`
  )
  .join('\n');
const etsConstructors = modules
  .map(({ config }) => `    new ${config.etsPackageClassName}(ctx),`)
  .join('\n');
const etsContent = `/*
 * Generated by Expo autolinking for HarmonyOS.
 * Expo Harmony modules are discovered from expo-module.config.json descriptors.
 */
import type { RNPackageContext, RNOHPackage } from '@rnoh/react-native-openharmony';
import { registerExpoRoute3View } from '@expo/expo-modules-core';
${etsImports}

export function createExpoModulesPackages(ctx: RNPackageContext): RNOHPackage[] {
${etsViewRegistrations}
  return [
${etsConstructors}
  ];
}
`;

const cppModules = modules.filter(({ config }) => !config.route3Module);
const cppIdentifier = (value) => value.replace(/[^A-Za-z0-9_]/g, '_');
const viewCppDefinitions = views
  .map((view) => {
    const className = `ExpoRoute3_${cppIdentifier(view.moduleName)}_${cppIdentifier(view.viewName)}`;
    const propBindings = (view.props ?? [])
      .map(
        (prop) =>
          `    object.setProperty(rt, ${JSON.stringify(prop.name)}, ${prop.type === 'object' || prop.type === 'array' ? '"Object"' : 'true'});`
      )
      .join('\n');
    const directEvents = (view.events ?? [])
      .filter((event) => (event.type ?? 'direct') === 'direct')
      .map((event) => {
        const nativeName = event.name.startsWith('on') ? event.name.slice(2) : event.name;
        return `    events.setProperty(rt, ${JSON.stringify(`top${nativeName}`)}, createDirectEvent(rt, ${JSON.stringify(event.name)}));`;
      })
      .join('\n');
    const bubblingEvents = (view.events ?? [])
      .filter((event) => event.type === 'bubble')
      .map((event) => {
        const nativeName = event.name.startsWith('on') ? event.name.slice(2) : event.name;
        return `    events.setProperty(rt, ${JSON.stringify(`top${nativeName}`)}, createBubblingCapturedEvent(rt, ${JSON.stringify(event.name)}));`;
      })
      .join('\n');
    return `constexpr char ${className}ComponentName[] = ${JSON.stringify(view.componentName)};
using ${className}ShadowNode = facebook::react::ConcreteViewShadowNode<
    ${className}ComponentName, facebook::react::ViewProps, facebook::react::ViewEventEmitter>;
class ${className}ComponentDescriptor final
    : public facebook::react::ConcreteComponentDescriptor<${className}ShadowNode> {
 public:
  using ConcreteComponentDescriptor::ConcreteComponentDescriptor;
};
class ${className}JSIBinder final : public ViewComponentJSIBinder {
 protected:
  facebook::jsi::Object createNativeProps(facebook::jsi::Runtime& rt) override {
    auto object = ViewComponentJSIBinder::createNativeProps(rt);
${propBindings}
    return object;
  }
  facebook::jsi::Object createDirectEventTypes(facebook::jsi::Runtime& rt) override {
    facebook::jsi::Object events(rt);
${directEvents}
    return events;
  }
  facebook::jsi::Object createBubblingEventTypes(facebook::jsi::Runtime& rt) override {
    facebook::jsi::Object events(rt);
${bubblingEvents}
    return events;
  }
};`;
  })
  .join('\n\n');
const viewDescriptorProviders = views
  .map((view) => {
    const className = `ExpoRoute3_${cppIdentifier(view.moduleName)}_${cppIdentifier(view.viewName)}`;
    return `      facebook::react::concreteComponentDescriptorProvider<${className}ComponentDescriptor>(),`;
  })
  .join('\n');
const viewBinders = views
  .map((view) => {
    const className = `ExpoRoute3_${cppIdentifier(view.moduleName)}_${cppIdentifier(view.viewName)}`;
    return `      {${JSON.stringify(view.componentName)}, std::make_shared<${className}JSIBinder>()},`;
  })
  .join('\n');
const viewComponentNames = views
  .map((view) => `      ${JSON.stringify(view.componentName)},`)
  .join('\n');
const viewEventNames = [
  ...new Set(
    views.flatMap((view) =>
      (view.events ?? []).map((event) => {
        return event.name.startsWith('on')
          ? `${event.name[2].toLowerCase()}${event.name.slice(3)}`
          : event.name;
      })
    )
  ),
]
  .map((name) => `      ${JSON.stringify(name)},`)
  .join('\n');
const cppViewPackagePath = path.join(path.dirname(cppOutput), 'ExpoModulesViewPackage.h');
const cppViewContent = `/* Generated by Expo Route 3 autolinking. */
#pragma once
#include <algorithm>
#include <memory>
#include <string>
#include <vector>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>
#include <react/renderer/core/ConcreteComponentDescriptor.h>
#include "RNOH/ArkJS.h"
#include "RNOH/Package.h"
#include "RNOHCorePackage/ComponentBinders/ViewComponentJSIBinder.h"

namespace rnoh {
${viewCppDefinitions}

class ExpoRoute3ViewEventHandler final : public EventEmitRequestHandler {
 public:
  void handleEvent(Context const& ctx) override {
    auto emitter = ctx.shadowViewRegistry->getEventEmitter<facebook::react::EventEmitter>(ctx.tag);
    if (emitter == nullptr) return;
    const auto componentName = ctx.shadowViewRegistry->getComponentName(ctx.tag);
    const std::vector<std::string> components = {
${viewComponentNames}
    };
    const std::vector<std::string> events = {
${viewEventNames}
    };
    if (std::find(components.begin(), components.end(), componentName) != components.end() &&
        std::find(events.begin(), events.end(), ctx.eventName) != events.end()) {
      emitter->dispatchEvent(ctx.eventName, ArkJS(ctx.env).getDynamic(ctx.payload));
    }
  }
};

class ExpoModulesViewPackage final : public Package {
 public:
  explicit ExpoModulesViewPackage(Context ctx) : Package(ctx) {}
  std::vector<facebook::react::ComponentDescriptorProvider> createComponentDescriptorProviders() override {
    return {
${viewDescriptorProviders}
    };
  }
  ComponentJSIBinderByString createComponentJSIBinderByName() override {
    return {
${viewBinders}
    };
  }
  EventEmitRequestHandlers createEventEmitRequestHandlers() override {
    return {std::make_shared<ExpoRoute3ViewEventHandler>()};
  }
};
} // namespace rnoh
`;
const cppIncludes = cppModules
  .map(({ packageRoot, config }) => {
    const headerPath = path.join(fs.realpathSync(packageRoot), config.cppPackageHeaderPath);
    if (!fs.existsSync(headerPath)) throw new Error(`Missing C++ package header: ${headerPath}`);
    return `#include "${path.relative(path.dirname(cppOutput), headerPath).split(path.sep).join('/')}"`;
  })
  .join('\n');
const cppConstructors = cppModules
  .map(
    ({ config }) =>
      `  packages.push_back(std::make_shared<rnoh::${config.cppPackageClassName}>(ctx));`
  )
  .join('\n');
const cppContent = `/*
 * Generated by Expo autolinking for HarmonyOS.
 * Expo Harmony modules are discovered from expo-module.config.json descriptors.
 */
#pragma once

#include <memory>
#include <vector>
#include "RNOH/Package.h"
#include "ExpoModulesViewPackage.h"
${cppIncludes}

inline void appendExpoModulesPackages(
    std::vector<rnoh::Package::Shared>& packages,
    const rnoh::Package::Context& ctx) {
${cppConstructors}
  packages.push_back(std::make_shared<rnoh::ExpoModulesViewPackage>(ctx));
}
`;

let changedOutputs = 0;
for (const [outputPath, content] of [
  [etsOutput, etsContent],
  [cppOutput, cppContent],
  [cppViewPackagePath, cppViewContent],
]) {
  if (writeStable(outputPath, content)) changedOutputs += 1;
}

console.log(
  `${changedOutputs === 0 ? 'Verified stable' : `Updated ${changedOutputs} generated file(s) for`} Expo Harmony package registration for ${modules.length} packages: ${modules.map((module) => module.dependencyName).join(', ')}`
);

if (shouldBuild) {
  const devEcoRoot = process.env.DEVECO_STUDIO_HOME ?? '/Applications/DevEco-Studio.app/Contents';
  const nodeBinary = path.join(devEcoRoot, 'tools/node/bin/node');
  const hvigorBinary = path.join(devEcoRoot, 'tools/hvigor/bin/hvigorw.js');
  if (!fs.existsSync(nodeBinary) || !fs.existsSync(hvigorBinary)) {
    throw new Error(`DevEco Studio build tools not found under ${devEcoRoot}`);
  }
  const rnohPackageRoot = path.dirname(resolveFromApp(`${RNOH_PACKAGE}/package.json`));
  const rnohHar = path.join(rnohPackageRoot, 'react_native_openharmony.har');
  const coreModule = modules.find(({ config }) => config.expoModulesCore);
  if (!coreModule) throw new Error('Expo Modules Core Harmony package is not installed');
  for (const module of modules) {
    const { config, packageRoot } = module;
    extractHarPackage(
      rnohHar,
      path.join(packageRoot, 'oh_modules/@rnoh/react-native-openharmony')
    );
    if (!config.expoModulesCore) {
      extractHarPackage(
        coreModule.harPath,
        path.join(packageRoot, 'oh_modules/@expo/expo-modules-core')
      );
    }
    run(nodeBinary, [
      hvigorBinary,
      '--no-daemon',
      '--mode',
      'module',
      '-p',
      `module=${config.hvigorModuleName}@default`,
      'assembleHar',
    ]);
  }
  syncBuiltHars();
  syncRnohHar();
  syncOrdinaryRNOHHars();
  const entryModuleName = hostConfig.entryModuleName ?? path.basename(entryModuleRoot);
  run(nodeBinary, [
    hvigorBinary,
    '--no-daemon',
    '--mode',
    'module',
    '-p',
    `module=${entryModuleName}@default`,
    'assembleHap',
  ]);
  console.log(path.join(entryModuleRoot, 'build/default/outputs/default'));
}
