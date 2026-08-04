import type { RNPackageContext } from '@rnoh/react-native-openharmony';
import { RNOHPackage } from '@rnoh/react-native-openharmony';
import type { AppContext } from '@expo/expo-modules-core';
import {
  Module,
  ModuleDefinition,
  expoRoute3ModuleRegistry,
} from '@expo/expo-modules-core';
import util from '@ohos.util';

function readRawString(appContext: AppContext, path: string): string | null {
  try {
    const bytes = appContext.uiAbilityContext.resourceManager.getRawFileContentSync(path);
    return util.TextDecoder.create('utf-8').decodeWithStream(bytes, { stream: false });
  } catch (_error) {
    return null;
  }
}

function readEmbeddedAppConfig(appContext: AppContext): object | null {
  try {
    const source = readRawString(appContext, 'app.config');
    if (source === null) return null;
    const value: ESObject = JSON.parse(source);
    return typeof value === 'object' && value !== null ? value as object : null;
  } catch (_error) {
    return null;
  }
}

class ExponentConstantsModule extends Module {
  static readonly NAME = 'ExponentConstants';
  private readonly moduleDefinition: ModuleDefinition;

  constructor(appContext: AppContext) {
    super(appContext);
    const appConfig = readEmbeddedAppConfig(appContext);
    const linkingUri = readRawString(appContext, 'expo-linking-uri') ?? '';
    const launchUri = appContext.launchUri ?? linkingUri;
    this.moduleDefinition = new ModuleDefinition(ExponentConstantsModule.NAME)
      .constant('appOwnership', null)
      .constant('debugMode', false)
      .constant('executionEnvironment', 'bare')
      .constant('expoRuntimeVersion', null)
      .constant('expoVersion', null)
      .constant('isHeadless', false)
      .constant('manifest', appConfig)
      .constant('manifest2', null)
      .constant('experienceUrl', launchUri)
      .constant('intentUri', appContext.launchUri)
      .constant('linkingUri', linkingUri)
      .constant('sessionId', `${Date.now()}-${Math.random()}`)
      .constant('statusBarHeight', 0)
      .constant('systemFonts', ['HarmonyOS Sans'])
      .constant('platform', { harmony: { apiLevel: 22 } });
  }

  override definition(): ModuleDefinition {
    return this.moduleDefinition;
  }

}

export class ExpoConstantsHarmonyPackage extends RNOHPackage {
  constructor(ctx: RNPackageContext) {
    super(ctx);
    expoRoute3ModuleRegistry.register(
      ExponentConstantsModule.NAME,
      (appContext: AppContext): Module => new ExponentConstantsModule(appContext),
    );
  }

  override getDebugName(): string { return 'expo-constants-harmony'; }
}

export default ExpoConstantsHarmonyPackage;
