import type { AppContext } from './AppContext';
import { ExpoValue, ModuleDefinition } from './ModuleDefinition';

/** Base class for Harmony Expo modules. Feature modules do not inherit RNOH TurboModule. */
export abstract class Module {
  readonly appContext: AppContext;
  private cachedDefinition: ModuleDefinition | undefined;
  private readonly listeners: Map<string, Map<number, (value: ExpoValue) => void>> = new Map();

  constructor(appContext: AppContext) {
    this.appContext = appContext;
  }

  abstract definition(): ModuleDefinition;

  getModuleDefinition(): ModuleDefinition {
    if (this.cachedDefinition === undefined) {
      this.cachedDefinition = this.definition();
    }
    return this.cachedDefinition;
  }

  invokeSync(functionId: number, args: ExpoValue[]): ExpoValue {
    this.appContext.assertActive();
    return this.getModuleDefinition().getFunctionById(functionId).invokeSync(args);
  }

  invokeAsync(functionId: number, args: ExpoValue[]): Promise<ExpoValue> {
    this.appContext.assertActive();
    return this.getModuleDefinition().getFunctionById(functionId).invokeAsync(args, this.appContext);
  }

  addListener(eventName: string, subscriptionId: number, listener: (value: ExpoValue) => void): void {
    const definition = this.getModuleDefinition();
    if (!definition.hasEvent(eventName)) {
      throw new Error(`Unknown ${definition.moduleName} event: ${eventName}`);
    }
    let eventListeners = this.listeners.get(eventName);
    if (eventListeners === undefined) {
      eventListeners = new Map<number, (value: ExpoValue) => void>();
      this.listeners.set(eventName, eventListeners);
    }
    if (eventListeners.has(subscriptionId)) {
      throw new Error(`Duplicate ${definition.moduleName} subscription: ${subscriptionId}`);
    }
    const shouldStartObserving = eventListeners.size === 0;
    eventListeners.set(subscriptionId, listener);
    if (shouldStartObserving) {
      definition.invokeOnStartObserving(eventName);
      this.onStartObserving(eventName);
    }
  }

  removeListener(eventName: string, subscriptionId: number): void {
    const eventListeners = this.listeners.get(eventName);
    if (eventListeners === undefined || !eventListeners.delete(subscriptionId)) return;
    if (eventListeners.size === 0) {
      this.listeners.delete(eventName);
      this.onStopObserving(eventName);
      this.getModuleDefinition().invokeOnStopObserving(eventName);
    }
  }

  emit(eventName: string, value: ExpoValue): void {
    this.appContext.assertActive();
    const eventListeners = this.listeners.get(eventName);
    if (eventListeners === undefined) return;
    eventListeners.forEach((listener: (value: ExpoValue) => void) => listener(value));
  }

  removeAllListeners(): void {
    const eventNames: string[] = [];
    this.listeners.forEach((_listeners, eventName: string) => eventNames.push(eventName));
    eventNames.forEach((eventName: string) => {
      this.listeners.delete(eventName);
      this.onStopObserving(eventName);
      this.getModuleDefinition().invokeOnStopObserving(eventName);
    });
  }

  onCreate(): void {}

  onDestroy(): void {}

  onStartObserving(_eventName: string): void {}

  onStopObserving(_eventName: string): void {}

  onAppForeground(): void {}

  onAppBackground(): void {}
}
