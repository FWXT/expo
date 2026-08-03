import fs from 'fs';
import path from 'path';

import type { AutolinkingOptions } from '../../commands/autolinkingOptions';
import type { ExtraDependencies, ModuleDescriptorHarmony, PackageRevision } from '../../types';

export function getConfiguration(_options: AutolinkingOptions): undefined {
  return undefined;
}

export async function resolveModuleAsync(
  packageName: string,
  revision: PackageRevision
): Promise<ModuleDescriptorHarmony | null> {
  const config = revision.config?.harmonyConfig();
  if (!config) {
    return null;
  }

  const sourceDir = path.join(revision.path, config.path ?? 'harmony');
  if (!fs.existsSync(path.join(sourceDir, 'oh-package.json5'))) {
    return null;
  }

  return {
    packageName,
    packageRoot: revision.path,
    sourceDir,
    modules: config.modules ?? [],
    ...(config.arktsPackageClass ? { arktsPackageClass: config.arktsPackageClass } : {}),
    ...(config.cppPackageClass ? { cppPackageClass: config.cppPackageClass } : {}),
    ...(config.cppPackageHeader ? { cppPackageHeader: config.cppPackageHeader } : {}),
    ohPackageName: config.ohPackageName,
    harName: config.harName,
    hvigorModuleName: config.hvigorModuleName ?? config.harName.replace(/\.har$/, ''),
    ...(config.cmakeLibraryTargetName
      ? { cmakeLibraryTargetName: config.cmakeLibraryTargetName }
      : {}),
    requiredSysCaps: config.requiredSysCaps ?? [],
    views: config.views ?? [],
    ...(config.core ? { core: true } : {}),
    ...(revision.config?.coreFeatures().length
      ? { coreFeatures: revision.config.coreFeatures() }
      : {}),
  };
}

export async function resolveExtraBuildDependenciesAsync(
  _projectNativeRoot: string
): Promise<ExtraDependencies | null> {
  return null;
}
