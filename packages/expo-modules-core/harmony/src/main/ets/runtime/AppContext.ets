import { ModuleRegistry } from './ModuleRegistry';
import type { ExpoValue } from './ModuleDefinition';
import common from '@ohos.app.ability.common';
import type {
  EtsUITurboModuleContext,
} from '@rnoh/react-native-openharmony/src/main/ets/RNOH/EtsRNOHContext';
import type { WorkerTaskRunnable } from '@rnoh/react-native-openharmony/src/main/ets/RNOH/WorkerTaskRunner';
import { ModuleInvocationScheduler } from './ModuleDefinition';

type ExpoPromiseReject = (reason: Error) => void;
export const EXPO_APP_FOREGROUND_EVENT = 'expo.modules.app.foreground';
export const EXPO_APP_BACKGROUND_EVENT = 'expo.modules.app.background';

/** Per-RN-Runtime owner for modules and their lifecycle state. */
export class AppContext extends ModuleInvocationScheduler {
  readonly moduleRegistry: ModuleRegistry = new ModuleRegistry();
  readonly uiAbilityContext: common.UIAbilityContext;
  readonly launchUri: string | null;
  private readonly rnohUIContext: EtsUITurboModuleContext;
  private destroyed: boolean = false;
  private nextAsyncOperationId: number = 1;
  private readonly pendingAsyncRejectors: Map<number, ExpoPromiseReject> = new Map();
  private appInForeground: boolean = false;
  private readonly foregroundCallback = (): void => this.setAppInForeground(true);
  private readonly backgroundCallback = (): void => this.setAppInForeground(false);

  constructor(rnohUIContext: EtsUITurboModuleContext) {
    super();
    this.rnohUIContext = rnohUIContext;
    this.uiAbilityContext = rnohUIContext.uiAbilityContext;
    this.launchUri = rnohUIContext.launchUri ?? null;
    this.uiAbilityContext.eventHub.on(EXPO_APP_FOREGROUND_EVENT, this.foregroundCallback);
    this.uiAbilityContext.eventHub.on(EXPO_APP_BACKGROUND_EVENT, this.backgroundCallback);
  }

  notifyInitialAppForeground(): void {
    this.setAppInForeground(true);
  }

  private setAppInForeground(isForeground: boolean): void {
    if (this.destroyed || this.appInForeground === isForeground) return;
    this.appInForeground = isForeground;
    if (isForeground) {
      this.moduleRegistry.appForeground();
    } else {
      this.moduleRegistry.appBackground();
    }
  }

  assertActive(): void {
    if (this.destroyed) {
      throw new Error('Expo Harmony runtime has been destroyed');
    }
  }

  isActive(): boolean {
    return !this.destroyed;
  }

  runOnWorkerThread(
    task: WorkerTaskRunnable<string, string>,
    params: string,
  ): Promise<string> {
    this.assertActive();
    return this.rnohUIContext.runOnWorkerThread(task, params);
  }

  trackAsync(operation: Promise<ExpoValue>): Promise<ExpoValue> {
    this.assertActive();
    const operationId = this.nextAsyncOperationId++;
    return new Promise<ExpoValue>((resolve, reject: ExpoPromiseReject) => {
      this.pendingAsyncRejectors.set(operationId, reject);
      operation.then((value: ExpoValue) => {
        if (this.destroyed || !this.pendingAsyncRejectors.delete(operationId)) return;
        resolve(value);
      }).catch((error: Error) => {
        if (this.destroyed || !this.pendingAsyncRejectors.delete(operationId)) return;
        reject(error);
      });
    });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.uiAbilityContext.eventHub.off(EXPO_APP_FOREGROUND_EVENT, this.foregroundCallback);
    this.uiAbilityContext.eventHub.off(EXPO_APP_BACKGROUND_EVENT, this.backgroundCallback);
    const error = new Error('Expo Harmony runtime has been destroyed');
    this.pendingAsyncRejectors.forEach((reject: ExpoPromiseReject) => reject(error));
    this.pendingAsyncRejectors.clear();
    this.moduleRegistry.destroy();
  }
}
