import type { RNPackageContext } from '@rnoh/react-native-openharmony';
import { RNOHPackage } from '@rnoh/react-native-openharmony';
import type { AppContext } from '@expo/expo-modules-core';
import {
  Module,
  ModuleDefinition,
  expoRoute3ModuleRegistry,
} from '@expo/expo-modules-core';

class ExponentConstantsModule extends Module {
  static readonly NAME = 'ExponentConstants';
  private readonly moduleDefinition: ModuleDefinition;

  constructor(appContext: AppContext) {
    super(appContext);
    this.moduleDefinition = new ModuleDefinition(ExponentConstantsModule.NAME)
      .constant('appOwnership', null)
      .constant('debugMode', false)
      .constant('executionEnvironment', 'bare')
      .constant('expoRuntimeVersion', null)
      .constant('expoVersion', null)
      .constant('isHeadless', false)
      .constant('manifest', null)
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
