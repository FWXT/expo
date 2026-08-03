import type { RNPackageContext } from '@rnoh/react-native-openharmony';
import { RNOHPackage } from '@rnoh/react-native-openharmony';
import type { AppContext, ExpoValue } from '@expo/expo-modules-core';
import {
  Module,
  ModuleDefinition,
  expoRoute3ModuleRegistry,
} from '@expo/expo-modules-core';

class ExpoLinkingModule extends Module {
  static readonly NAME = 'ExpoLinking';
  private readonly moduleDefinition: ModuleDefinition;

  constructor(appContext: AppContext) {
    super(appContext);
    this.moduleDefinition = new ModuleDefinition(ExpoLinkingModule.NAME)
      .function('getLinkingURL', (_args: ExpoValue[]): ExpoValue => this.getLinkingURL());
  }

  override definition(): ModuleDefinition {
    return this.moduleDefinition;
  }

  private getLinkingURL(): string | null {
    // The Harmony entry has no incoming deep-link intent at startup.
    return null;
  }
}

export class ExpoLinkingHarmonyPackage extends RNOHPackage {
  constructor(ctx: RNPackageContext) {
    super(ctx);
    expoRoute3ModuleRegistry.register(
      ExpoLinkingModule.NAME,
      (appContext: AppContext): Module => new ExpoLinkingModule(appContext),
    );
  }

  override getDebugName(): string { return 'expo-linking-harmony'; }
}

export default ExpoLinkingHarmonyPackage;
