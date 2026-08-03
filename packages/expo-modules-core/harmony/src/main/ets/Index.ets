import type {
  ComponentBuilderContext,
  UITurboModuleContext,
  RNPackage,
  RNPackageContext,
} from '@rnoh/react-native-openharmony';
import { EtsUITurboModule, RNOHPackage, UITurboModule } from '@rnoh/react-native-openharmony';
import { HarmonyTestModule } from './runtime/HarmonyTestModule';
import { Module } from './runtime/Module';
import { CodedException } from './runtime/CodedException';
import { ExpoValue } from './runtime/ModuleDefinition';
import { ModuleDefinition } from './runtime/ModuleDefinition';
import { AppContext } from './runtime/AppContext';
import { buildExpoModuleView } from './runtime/ExpoModuleView';
import { expoRoute3ViewRegistry } from './runtime/ViewRegistry';

export class ExpoModuleDescriptor {
  name: string;
  version: string;

  constructor(name: string, version: string) {
    this.name = name;
    this.version = version;
  }
}

export interface ExpoModulesCoreConstants {
  platform: string;
  runtime: string;
  modules: ExpoModuleDescriptor[];
}

export interface ExpoRuntimeModuleDescriptor {
  name: string;
  functions: ExpoRuntimeFunctionDescriptor[];
  events: string[];
  constants: ESObject;
  views: ExpoRuntimeViewDescriptor[];
}

export interface ExpoRuntimeViewDescriptor {
  name: string;
  props: string[];
  events: string[];
}

interface ExpoDirectEventConfig { registrationName: string; }
interface ExpoPhasedRegistrationNames { bubbled: string; captured: string; }
interface ExpoBubblingEventConfig { phasedRegistrationNames: ExpoPhasedRegistrationNames; }
interface ExpoNativeViewConfig {
  validAttributes: ESObject;
  directEventTypes: ESObject;
  bubblingEventTypes: ESObject;
}

export interface ExpoRuntimeFunctionDescriptor {
  name: string;
  functionId: number;
  isAsync: boolean;
  threadPolicy: string;
}

export interface ExpoAsyncFunctionResult {
  success: boolean;
  value: ExpoValue;
  code: string;
  message: string;
}

export class ExpoModulesHarmonyRegistry {
  private readonly modules: ExpoModuleDescriptor[] = [];

  register(module: ExpoModuleDescriptor): void {
    if (!this.modules.some((registered) => registered.name === module.name)) {
      this.modules.push(module);
    }
  }

  getModules(): ExpoModuleDescriptor[] {
    return [...this.modules];
  }
}

export const expoModulesHarmonyRegistry = new ExpoModulesHarmonyRegistry();

export type ExpoModuleFactory = (appContext: AppContext) => Module;

export class ExpoRoute3ModuleRegistry {
  private readonly factories: Map<string, ExpoModuleFactory> = new Map();

  register(moduleName: string, factory: ExpoModuleFactory): void {
    this.factories.set(moduleName, factory);
  }

  createModules(appContext: AppContext): Module[] {
    const modules: Module[] = [];
    this.factories.forEach((factory: ExpoModuleFactory) => modules.push(factory(appContext)));
    return modules;
  }
}

export const expoRoute3ModuleRegistry = new ExpoRoute3ModuleRegistry();

/** Descriptor-driven compatibility object consumed by Expo SDK's deprecated JS proxy. */
class ExpoLegacyNativeModulesProxyModule extends Module {
  private readonly moduleDefinition = new ModuleDefinition('NativeModulesProxy')
    .constant('modulesConstants', {})
    .constant('exportedMethods', {});

  override definition(): ModuleDefinition { return this.moduleDefinition; }
}

class ExpoModulesCoreTurboModule extends EtsUITurboModule {
  public static readonly NAME = 'ExpoModulesCore';
  private readonly registry: ExpoModulesHarmonyRegistry;
  private readonly appContext: AppContext;

  constructor(ctx: UITurboModuleContext, registry: ExpoModulesHarmonyRegistry) {
    super(ctx);
    this.registry = registry;
    this.appContext = new AppContext(this.ctx);
    this.appContext.moduleRegistry.register(new HarmonyTestModule(this.appContext));
    this.appContext.moduleRegistry.register(new ExpoLegacyNativeModulesProxyModule(this.appContext));
    expoRoute3ModuleRegistry.createModules(this.appContext)
      .forEach((module: Module) => this.appContext.moduleRegistry.register(module));
    this.appContext.notifyInitialAppForeground();
    this.appContext.moduleRegistry.getModuleNames().forEach((moduleName: string) => {
      this.appContext.moduleRegistry.getHolder(moduleName).getDefinition().getViews()
        .forEach((view) => expoRoute3ViewRegistry.activate(view));
    });
  }

  installModules(): boolean {
    // M1 uses the RNOH runtime installer path, so the global has already been
    // installed before JS evaluates. This remains the compatible Core-only
    // fallback entry point expected by expo-modules-core.
    return true;
  }

  invokeSync(moduleName: string, functionId: number, args: ExpoValue[]): ExpoValue {
    return this.getModule(moduleName).invokeSync(functionId, args);
  }

  async invokeAsync(
    moduleName: string,
    functionId: number,
    args: ExpoValue[],
  ): Promise<ExpoAsyncFunctionResult> {
    try {
      const value: ExpoValue = await this.appContext.trackAsync(
        this.getModule(moduleName).invokeAsync(functionId, args),
      );
      return { success: true, value, code: '', message: '' };
    } catch (error) {
      if (error instanceof CodedException) {
        return { success: false, value: undefined, code: error.code, message: error.message };
      }
      const message = error instanceof Error ? error.message : String(error);
      return { success: false, value: undefined, code: 'ERR_EXPO_UNEXPECTED', message };
    }
  }

  addModuleListener(
    moduleName: string,
    eventName: string,
    subscriptionId: number,
    listener: (value: ExpoValue) => void,
  ): void {
    const appContext = this.appContext;
    this.getModule(moduleName).addListener(eventName, subscriptionId, (value: ExpoValue) => {
      if (appContext.isActive()) listener(value);
    });
  }

  removeModuleListener(moduleName: string, eventName: string, subscriptionId: number): void {
    this.getModule(moduleName).removeListener(eventName, subscriptionId);
  }

  getRuntimeModuleNames(): string[] {
    return this.appContext.moduleRegistry.getModuleNames();
  }

  getModuleDescriptor(moduleName: string): ExpoRuntimeModuleDescriptor {
    const definition = this.appContext.moduleRegistry.getHolder(moduleName).getDefinition();
    const functions: ExpoRuntimeFunctionDescriptor[] = [];
    definition.getFunctionNames().forEach((name: string) => {
      const functionDefinition = definition.getFunction(name);
      functions.push({
        name: functionDefinition.name,
        functionId: functionDefinition.functionId,
        isAsync: functionDefinition.isAsync,
        threadPolicy: functionDefinition.threadPolicy,
      });
    });
    return {
      name: definition.moduleName,
      functions,
      events: definition.getEventNames(),
      constants: definition.getConstants(),
      views: definition.getViews().map((view): ExpoRuntimeViewDescriptor => {
        return {
          name: view.name,
          props: view.getProps().map((prop): string => prop.name),
          events: view.getEvents().map((event): string => event.name),
        };
      }),
    };
  }

  getViewConfig(moduleName: string, viewName: string | undefined): ESObject | undefined {
    const definition = this.appContext.moduleRegistry.getHolder(moduleName).getDefinition();
    const view = definition.getView(viewName ?? 'default');
    const validAttributes: ESObject = {};
    view.getProps().forEach((prop) => { validAttributes[prop.name] = prop.type === 'object' ? 'Object' : true; });
    const directEventTypes: ESObject = {};
    const bubblingEventTypes: ESObject = {};
    view.getEvents().forEach((event) => {
      const nativeName = event.name.startsWith('on') ? event.name.substring(2) : event.name;
      const topName = `top${nativeName}`;
      if (event.type === 'direct') {
        const eventConfig: ExpoDirectEventConfig = { registrationName: event.name };
        directEventTypes[topName] = eventConfig;
      } else {
        const phasedRegistrationNames: ExpoPhasedRegistrationNames = {
          bubbled: event.name,
          captured: `${event.name}Capture`,
        };
        const eventConfig: ExpoBubblingEventConfig = { phasedRegistrationNames };
        bubblingEventTypes[topName] = eventConfig;
      }
    });
    const config: ExpoNativeViewConfig = { validAttributes, directEventTypes, bubblingEventTypes };
    return config;
  }

  private getModule(moduleName: string): Module {
    this.appContext.assertActive();
    return this.appContext.moduleRegistry.getModule(moduleName);
  }

  getModuleNames(): string[] {
    return this.registry.getModules().map((module) => module.name);
  }

  getConstants(): ExpoModulesCoreConstants {
    return {
      platform: 'harmony',
      runtime: 'expo-modules-core-harmony',
      modules: this.registry.getModules(),
    };
  }

  override __onDestroy__(): void {
    this.appContext.destroy();
  }
}

/** Expo SDK 54 still reads this legacy metadata object before requiring a view. */
class ExpoViewMetadataTurboModule extends EtsUITurboModule {
  public static readonly NAME = 'NativeUnimoduleProxy';

  getConstants(): ESObject {
    const viewManagersMetadata: ESObject = {};
    const modulesConstants: ESObject = {};
    const exportedMethods: ESObject = {};
    expoRoute3ViewRegistry.getRegistrations().forEach((registration) => {
      viewManagersMetadata[registration.moduleName] = true;
    });
    return { viewManagersMetadata, modulesConstants, exportedMethods };
  }

  callMethod(_moduleName: string, _methodName: string, _args: ExpoValue[]): Promise<ExpoValue> {
    return Promise.reject(new CodedException(
      'ERR_EXPO_LEGACY_PROXY_UNAVAILABLE',
      'Route 3 modules must be called through globalThis.expo.modules',
    ));
  }
}

export class ExpoModulesHarmonyPackage extends RNOHPackage {
  private readonly registry = expoModulesHarmonyRegistry;

  constructor(ctx: RNPackageContext, modules: ExpoModuleDescriptor[] = []) {
    super(ctx);
    modules.forEach((module) => this.registry.register(module));
  }

  override getUITurboModuleFactoryByNameMap(): Map<
    string,
    (ctx: UITurboModuleContext) => UITurboModule | null
  > {
    return new Map<string, (ctx: UITurboModuleContext) => UITurboModule | null>()
      .set(ExpoModulesCoreTurboModule.NAME, (ctx) => new ExpoModulesCoreTurboModule(ctx, this.registry))
      .set(ExpoViewMetadataTurboModule.NAME, (ctx) => new ExpoViewMetadataTurboModule(ctx));
  }

  override createWrappedCustomRNComponentBuilderByComponentNameMap(): Map<
    string,
    WrappedBuilder<[ComponentBuilderContext]>
  > {
    const builders = new Map<string, WrappedBuilder<[ComponentBuilderContext]>>();
    expoRoute3ViewRegistry.getRegistrations().forEach((registration) => {
      builders.set(registration.componentName, wrapBuilder(buildExpoModuleView));
    });
    return builders;
  }

  override getDebugName(): string {
    return 'expo-modules-core-harmony';
  }
}

export default ExpoModulesHarmonyPackage;

export function createExpoModulesHarmonyPackage(
  ctx: RNPackageContext,
  modules: ExpoModuleDescriptor[] = [],
): RNPackage {
  return new ExpoModulesHarmonyPackage(ctx, modules);
}

export {
  AppContext,
  EXPO_APP_BACKGROUND_EVENT,
  EXPO_APP_FOREGROUND_EVENT,
} from './runtime/AppContext';
export { CodedException } from './runtime/CodedException';
export { Module } from './runtime/Module';
export {
  ExpoValue,
  ExpoWorkerFunction,
  ModuleArgument,
  ModuleArgumentType,
  ModuleInvocationScheduler,
  ModuleThreadPolicy,
  ModuleDefinition,
  ModuleFunctionDefinition,
  ModuleViewDefinition,
  ModuleViewEventDefinition,
  ModuleViewEventType,
  ModuleViewLifecycleAction,
  ModuleViewPropDefinition,
  ModuleViewPropType,
} from './runtime/ModuleDefinition';
export { ModuleHolder } from './runtime/ModuleHolder';
export { ModuleRegistry } from './runtime/ModuleRegistry';
export {
  ExpoRoute3ViewRegistration,
  ExpoRoute3ViewRegistry,
  expoRoute3ViewRegistry,
  registerExpoRoute3View,
} from './runtime/ViewRegistry';
