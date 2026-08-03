import type { RNPackageContext } from '@rnoh/react-native-openharmony';
import { RNOHPackage } from '@rnoh/react-native-openharmony';
import type { AppContext, ExpoValue } from '@expo/expo-modules-core';
import {
  Module,
  ModuleDefinition,
  expoRoute3ModuleRegistry,
} from '@expo/expo-modules-core';
import vibrator from '@ohos.vibrator';
import type { BusinessError } from '@ohos.base';

class ExpoHapticsModule extends Module {
  static readonly NAME = 'ExpoHaptics';
  private readonly moduleDefinition: ModuleDefinition;

  constructor(appContext: AppContext) {
    super(appContext);
    this.moduleDefinition = new ModuleDefinition(ExpoHapticsModule.NAME)
      .asyncFunction('impactAsync', async (args: ExpoValue[]): Promise<ExpoValue> => {
        await this.impactAsync(args[0] as string | undefined);
        return undefined;
      })
      .asyncFunction('notificationAsync', async (args: ExpoValue[]): Promise<ExpoValue> => {
        await this.notificationAsync(args[0] as string | undefined);
        return undefined;
      })
      .asyncFunction('selectionAsync', async (_args: ExpoValue[]): Promise<ExpoValue> => {
        await this.selectionAsync();
        return undefined;
      })
      .asyncFunction('performHapticsAsync', async (args: ExpoValue[]): Promise<ExpoValue> => {
        await this.performHapticsAsync(args[0] as string | undefined);
        return undefined;
      });
  }

  override definition(): ModuleDefinition {
    return this.moduleDefinition;
  }

  private async vibrate(effect: string): Promise<void> {
    try {
      if (!await vibrator.isSupportEffect(effect)) return;
      await vibrator.startVibration({ type: 'preset', effectId: effect }, { usage: 'touch' });
    } catch (error) {
      const businessError = error as BusinessError;
      // API 22 emulators and devices without a vibrator report this capability
      // error. Expo Haptics is best-effort, so unsupported hardware is a no-op.
      if (businessError.code === 14600101) return;
      throw new Error(businessError.message);
    }
  }
  async impactAsync(style?: string): Promise<void> { await this.vibrate(style === 'Heavy' ? vibrator.HapticFeedback.EFFECT_HARD : vibrator.HapticFeedback.EFFECT_SOFT); }
  async notificationAsync(kind?: string): Promise<void> { await this.vibrate(kind === 'Error' ? vibrator.HapticFeedback.EFFECT_NOTICE_FAILURE : vibrator.HapticFeedback.EFFECT_NOTICE_SUCCESS); }
  async selectionAsync(): Promise<void> { await this.vibrate(vibrator.EffectId.EFFECT_CLOCK_TIMER); }
  async performHapticsAsync(type?: string): Promise<void> { await this.impactAsync(type); }
}
export class ExpoHapticsHarmonyPackage extends RNOHPackage {
  constructor(ctx: RNPackageContext) {
    super(ctx);
    expoRoute3ModuleRegistry.register(
      ExpoHapticsModule.NAME,
      (appContext: AppContext): Module => new ExpoHapticsModule(appContext),
    );
  }
  override getDebugName(): string { return 'expo-haptics-harmony'; }
}
export default ExpoHapticsHarmonyPackage;
