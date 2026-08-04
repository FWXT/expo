import type { RNPackageContext } from '@rnoh/react-native-openharmony';
import { RNOHPackage } from '@rnoh/react-native-openharmony';
import type { AppContext, ExpoValue } from '@expo/expo-modules-core';
import {
  Module,
  ModuleDefinition,
  expoRoute3ModuleRegistry,
} from '@expo/expo-modules-core';

const EXPO_LINKING_URL_EVENT = 'expo.linking.url';

class ExpoLinkingModule extends Module {
  static readonly NAME = 'ExpoLinking';
  private readonly moduleDefinition: ModuleDefinition;
  private currentURL: string | null = null;
  private readonly urlCallback = (url: string): void => {
    this.currentURL = url.length > 0 ? url : null;
    if (this.currentURL !== null) this.emit('onURLReceived', { url: this.currentURL });
  };

  constructor(appContext: AppContext) {
    super(appContext);
    this.currentURL = appContext.launchUri;
    this.moduleDefinition = new ModuleDefinition(ExpoLinkingModule.NAME)
      .event('onURLReceived')
      .function('getLinkingURL', (_args: ExpoValue[]): ExpoValue => this.getLinkingURL())
      .function('clearInitialURL', (_args: ExpoValue[]): ExpoValue => this.clearInitialURL());
  }

  override definition(): ModuleDefinition {
    return this.moduleDefinition;
  }

  private getLinkingURL(): string | null {
    return this.currentURL;
  }

  private clearInitialURL(): null { this.currentURL = null; return null; }

  override onStartObserving(eventName: string): void {
    if (eventName === 'onURLReceived') {
      this.appContext.uiAbilityContext.eventHub.on(EXPO_LINKING_URL_EVENT, this.urlCallback);
    }
  }

  override onStopObserving(eventName: string): void {
    if (eventName === 'onURLReceived') {
      this.appContext.uiAbilityContext.eventHub.off(EXPO_LINKING_URL_EVENT, this.urlCallback);
    }
  }

  override onDestroy(): void {
    this.appContext.uiAbilityContext.eventHub.off(EXPO_LINKING_URL_EVENT, this.urlCallback);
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
