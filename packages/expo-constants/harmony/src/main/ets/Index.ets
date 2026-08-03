import type { RNPackageContext } from '@rnoh/react-native-openharmony';
import { RNOHPackage } from '@rnoh/react-native-openharmony';
import type { AppContext, ExpoValue } from '@expo/expo-modules-core';
import {
  Module,
  ModuleDefinition,
  expoRoute3ModuleRegistry,
} from '@expo/expo-modules-core';

interface PlatformInfo { apiLevel: number }
interface PlatformMap { harmony: PlatformInfo }
interface ExpoConstants {
  executionEnvironment: string;
  expoVersion: string;
  platform: PlatformMap;
}

class ExponentConstantsModule extends Module {
  static readonly NAME = 'ExponentConstants';
  private readonly moduleDefinition: ModuleDefinition;

  constructor(appContext: AppContext) {
    super(appContext);
    this.moduleDefinition = new ModuleDefinition(ExponentConstantsModule.NAME)
      .function('getConstants', (_args: ExpoValue[]): ExpoValue => this.getConstants());
  }

  override definition(): ModuleDefinition {
    return this.moduleDefinition;
  }

  private getConstants(): ExpoConstants {
    return {
      executionEnvironment: 'bare',
      expoVersion: '54.0.27',
      platform: { harmony: { apiLevel: 22 } },
    };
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
