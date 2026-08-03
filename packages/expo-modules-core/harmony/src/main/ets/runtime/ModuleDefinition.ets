/**
 * Small, typed ModuleDefinition model used by the Harmony Expo Modules Core
 * runtime. ArkTS definitions are the single source of truth; the C++ JSI
 * layer consumes the resulting function IDs instead of declaring feature
 * TurboModule metadata.
 */
import type { WorkerTaskRunnable } from '@rnoh/react-native-openharmony/src/main/ets/RNOH/WorkerTaskRunner';
import json from '@ohos.util.json';

export type ExpoValue = ESObject;
export type SyncModuleFunction = (args: ExpoValue[]) => ExpoValue;
export type AsyncModuleFunction = (args: ExpoValue[]) => Promise<ExpoValue>;
export type ModuleLifecycleAction = () => void;
export type ModuleAppLifecycleAction = () => void;
export type ModuleObservingAction = (eventName: string) => void;
export type ModuleArgumentType = 'any' | 'boolean' | 'number' | 'string' | 'array' | 'object';
export type ModuleThreadPolicy = 'ui' | 'worker';
export type ExpoWorkerFunction = WorkerTaskRunnable<string, string>;
export type ModuleViewPropType = 'boolean' | 'number' | 'string' | 'array' | 'object' | 'color';
export type ModuleViewEventType = 'direct' | 'bubble';
export type ModuleViewLifecycleAction = (viewTag: number) => void;

export class ModuleViewPropDefinition {
  readonly name: string;
  readonly type: ModuleViewPropType;

  constructor(name: string, type: ModuleViewPropType = 'object') {
    this.name = name;
    this.type = type;
  }
}

export class ModuleViewEventDefinition {
  readonly name: string;
  readonly type: ModuleViewEventType;

  constructor(name: string, type: ModuleViewEventType = 'direct') {
    this.name = name;
    this.type = type;
  }
}

/** Declarative Expo view contract. RNOH registration is generated from package metadata. */
export class ModuleViewDefinition {
  readonly moduleName: string;
  readonly name: string;
  private readonly props: Map<string, ModuleViewPropDefinition> = new Map();
  private readonly events: Map<string, ModuleViewEventDefinition> = new Map();
  private appearAction: ModuleViewLifecycleAction | undefined;
  private disappearAction: ModuleViewLifecycleAction | undefined;

  constructor(moduleName: string, name: string = 'default') {
    this.moduleName = moduleName;
    this.name = name;
  }

  prop(name: string, type: ModuleViewPropType = 'object'): ModuleViewDefinition {
    if (this.props.has(name)) throw new Error(`Duplicate Expo view prop: ${this.moduleName}.${this.name}.${name}`);
    this.props.set(name, new ModuleViewPropDefinition(name, type));
    return this;
  }

  event(name: string, type: ModuleViewEventType = 'direct'): ModuleViewDefinition {
    if (this.events.has(name)) throw new Error(`Duplicate Expo view event: ${this.moduleName}.${this.name}.${name}`);
    this.events.set(name, new ModuleViewEventDefinition(name, type));
    return this;
  }

  onAppear(action: ModuleViewLifecycleAction): ModuleViewDefinition {
    this.appearAction = action;
    return this;
  }

  onDisappear(action: ModuleViewLifecycleAction): ModuleViewDefinition {
    this.disappearAction = action;
    return this;
  }

  getProps(): ModuleViewPropDefinition[] { return Array.from(this.props.values()); }
  getEvents(): ModuleViewEventDefinition[] { return Array.from(this.events.values()); }
  invokeOnAppear(viewTag: number): void { this.appearAction?.(viewTag); }
  invokeOnDisappear(viewTag: number): void { this.disappearAction?.(viewTag); }
}

export abstract class ModuleInvocationScheduler {
  abstract runOnWorkerThread(task: ExpoWorkerFunction, params: string): Promise<string>;
}

export class ModuleArgument {
  readonly name: string;
  readonly type: ModuleArgumentType;
  readonly optional: boolean;
  readonly nullable: boolean;
  readonly defaultValue: ExpoValue;
  readonly allowedValues: ExpoValue[];

  constructor(
    name: string,
    type: ModuleArgumentType = 'any',
    optional: boolean = false,
    nullable: boolean = false,
    defaultValue: ExpoValue = undefined,
    allowedValues: ExpoValue[] = [],
  ) {
    this.name = name;
    this.type = type;
    this.optional = optional;
    this.nullable = nullable;
    this.defaultValue = defaultValue;
    this.allowedValues = allowedValues;
  }
}

export class ModuleFunctionDefinition {
  readonly functionId: number;
  readonly name: string;
  readonly isAsync: boolean;
  readonly threadPolicy: ModuleThreadPolicy;
  readonly moduleName: string;
  readonly minimumArgumentCount: number;
  readonly maximumArgumentCount: number;
  private readonly syncFunction: SyncModuleFunction | undefined;
  private readonly asyncFunction: AsyncModuleFunction | undefined;
  private readonly argumentsSchema: ModuleArgument[];
  private readonly workerFunction: ExpoWorkerFunction | undefined;

  constructor(
    functionId: number,
    moduleName: string,
    name: string,
    isAsync: boolean,
    minimumArgumentCount: number,
    maximumArgumentCount: number,
    syncFunction: SyncModuleFunction | undefined,
    asyncFunction: AsyncModuleFunction | undefined,
    argumentsSchema: ModuleArgument[],
    threadPolicy: ModuleThreadPolicy = 'ui',
    workerFunction: ExpoWorkerFunction | undefined = undefined,
  ) {
    this.functionId = functionId;
    this.moduleName = moduleName;
    this.name = name;
    this.isAsync = isAsync;
    this.minimumArgumentCount = minimumArgumentCount;
    this.maximumArgumentCount = maximumArgumentCount;
    this.syncFunction = syncFunction;
    this.asyncFunction = asyncFunction;
    this.argumentsSchema = argumentsSchema;
    this.threadPolicy = threadPolicy;
    this.workerFunction = workerFunction;
  }

  invokeSync(args: ExpoValue[]): ExpoValue {
    this.validateArgumentCount(args.length);
    if (this.syncFunction === undefined || this.isAsync || this.threadPolicy !== 'ui') {
      throw new Error(`Function ${this.name} is asynchronous`);
    }
    return this.syncFunction(this.validateArguments(args));
  }

  invokeAsync(args: ExpoValue[], scheduler: ModuleInvocationScheduler | undefined = undefined): Promise<ExpoValue> {
    this.validateArgumentCount(args.length);
    if (!this.isAsync) {
      throw new Error(`Function ${this.name} is synchronous`);
    }
    const values: ExpoValue[] = this.validateArguments(args);
    if (this.threadPolicy === 'worker') {
      if (this.workerFunction === undefined || scheduler === undefined) {
        throw new Error(`${this.moduleName}.${this.name} has no worker scheduler`);
      }
      return scheduler.runOnWorkerThread(this.workerFunction, JSON.stringify(values))
        .then((encodedResult: string): ExpoValue => json.parse(encodedResult) as ExpoValue);
    }
    if (this.asyncFunction === undefined) {
      throw new Error(`Function ${this.name} is asynchronous but has no implementation`);
    }
    return this.asyncFunction(values);
  }

  private validateArgumentCount(actualCount: number): void {
    const tooFew = actualCount < this.minimumArgumentCount;
    const tooMany = this.maximumArgumentCount >= 0 && actualCount > this.maximumArgumentCount;
    if (tooFew || tooMany) {
      const expected = this.maximumArgumentCount < 0
        ? `at least ${this.minimumArgumentCount}`
        : this.minimumArgumentCount === this.maximumArgumentCount
          ? `${this.minimumArgumentCount}`
          : `${this.minimumArgumentCount}..${this.maximumArgumentCount}`;
      throw new Error(
        `${this.moduleName}.${this.name} expected ${expected} argument(s), received ${actualCount}`,
      );
    }
  }

  private validateArguments(args: ExpoValue[]): ExpoValue[] {
    if (this.argumentsSchema.length === 0) return args;
    const values: ExpoValue[] = [];
    this.argumentsSchema.forEach((schema: ModuleArgument, index: number) => {
      let value: ExpoValue = args[index];
      if (value === undefined) {
        if (schema.defaultValue !== undefined) {
          value = schema.defaultValue;
        } else if (!schema.optional) {
          this.argumentError(index, schema, 'is required');
        }
      } else if (value === null) {
        if (!schema.nullable) this.argumentError(index, schema, 'does not accept null');
      } else if (!this.matchesType(value, schema.type)) {
        this.argumentError(index, schema, `expected ${schema.type}`);
      }
      if (value !== undefined && value !== null && schema.allowedValues.length > 0 &&
        !schema.allowedValues.some((allowed: ExpoValue) => allowed === value)) {
        this.argumentError(index, schema, `expected one of ${JSON.stringify(schema.allowedValues)}`);
      }
      values.push(value);
    });
    return values;
  }

  private matchesType(value: ExpoValue, type: ModuleArgumentType): boolean {
    if (type === 'any') return true;
    if (type === 'array') return Array.isArray(value);
    if (type === 'object') return typeof value === 'object' && !Array.isArray(value);
    return typeof value === type;
  }

  private argumentError(index: number, schema: ModuleArgument, message: string): never {
    throw new Error(`${this.moduleName}.${this.name} argument ${index + 1} (${schema.name}) ${message}`);
  }
}

export class ModuleDefinition {
  readonly moduleName: string;
  private readonly functions: Map<string, ModuleFunctionDefinition> = new Map();
  private readonly functionsById: Map<number, ModuleFunctionDefinition> = new Map();
  private readonly events: string[] = [];
  private readonly constants: Map<string, ExpoValue> = new Map();
  private readonly views: Map<string, ModuleViewDefinition> = new Map();
  private createAction: ModuleLifecycleAction | undefined;
  private destroyAction: ModuleLifecycleAction | undefined;
  private startObservingAction: ModuleObservingAction | undefined;
  private stopObservingAction: ModuleObservingAction | undefined;
  private foregroundAction: ModuleAppLifecycleAction | undefined;
  private backgroundAction: ModuleAppLifecycleAction | undefined;
  private nextFunctionId: number = 1;

  constructor(moduleName: string) {
    this.moduleName = moduleName;
  }

  function(
    name: string,
    implementation: SyncModuleFunction,
    minimumArgumentCount: number = 0,
    maximumArgumentCount: number = -1,
    argumentsSchema: ModuleArgument[] = [],
  ): ModuleDefinition {
    this.addFunction(new ModuleFunctionDefinition(
      this.nextFunctionId++, this.moduleName, name, false,
      minimumArgumentCount, maximumArgumentCount, implementation, undefined, argumentsSchema,
      'ui', undefined,
    ));
    return this;
  }

  asyncFunction(
    name: string,
    implementation: AsyncModuleFunction,
    minimumArgumentCount: number = 0,
    maximumArgumentCount: number = -1,
    argumentsSchema: ModuleArgument[] = [],
  ): ModuleDefinition {
    this.addFunction(new ModuleFunctionDefinition(
      this.nextFunctionId++, this.moduleName, name, true,
      minimumArgumentCount, maximumArgumentCount, undefined, implementation, argumentsSchema,
      'ui', undefined,
    ));
    return this;
  }

  workerFunction(
    name: string,
    implementation: ExpoWorkerFunction,
    minimumArgumentCount: number = 0,
    maximumArgumentCount: number = -1,
    argumentsSchema: ModuleArgument[] = [],
  ): ModuleDefinition {
    this.addFunction(new ModuleFunctionDefinition(
      this.nextFunctionId++, this.moduleName, name, true,
      minimumArgumentCount, maximumArgumentCount, undefined, undefined, argumentsSchema,
      'worker', implementation,
    ));
    return this;
  }

  event(name: string): ModuleDefinition {
    if (this.events.indexOf(name) !== -1) {
      throw new Error(`Duplicate Expo module event: ${this.moduleName}.${name}`);
    }
    this.events.push(name);
    return this;
  }

  constant(name: string, value: ExpoValue): ModuleDefinition {
    if (this.constants.has(name)) {
      throw new Error(`Duplicate Expo module constant: ${this.moduleName}.${name}`);
    }
    this.constants.set(name, value);
    return this;
  }

  view(definition: ModuleViewDefinition): ModuleDefinition {
    if (definition.moduleName !== this.moduleName) {
      throw new Error(`Expo view ${definition.name} belongs to ${definition.moduleName}, expected ${this.moduleName}`);
    }
    if (this.views.has(definition.name)) {
      throw new Error(`Duplicate Expo module view: ${this.moduleName}.${definition.name}`);
    }
    this.views.set(definition.name, definition);
    return this;
  }

  getView(name: string = 'default'): ModuleViewDefinition {
    const definition = this.views.get(name);
    if (definition === undefined) throw new Error(`Unknown Expo module view: ${this.moduleName}.${name}`);
    return definition;
  }

  getViews(): ModuleViewDefinition[] { return Array.from(this.views.values()); }

  onCreate(action: ModuleLifecycleAction): ModuleDefinition {
    this.createAction = action;
    return this;
  }

  onDestroy(action: ModuleLifecycleAction): ModuleDefinition {
    this.destroyAction = action;
    return this;
  }

  onStartObserving(action: ModuleObservingAction): ModuleDefinition {
    this.startObservingAction = action;
    return this;
  }

  onStopObserving(action: ModuleObservingAction): ModuleDefinition {
    this.stopObservingAction = action;
    return this;
  }

  onAppForeground(action: ModuleAppLifecycleAction): ModuleDefinition {
    this.foregroundAction = action;
    return this;
  }

  onAppBackground(action: ModuleAppLifecycleAction): ModuleDefinition {
    this.backgroundAction = action;
    return this;
  }

  getFunction(name: string): ModuleFunctionDefinition {
    const definition = this.functions.get(name);
    if (definition === undefined) {
      throw new Error(`Unknown Expo module function: ${this.moduleName}.${name}`);
    }
    return definition;
  }

  getFunctionById(functionId: number): ModuleFunctionDefinition {
    const definition = this.functionsById.get(functionId);
    if (definition === undefined) {
      throw new Error(`Unknown Expo module function ID: ${this.moduleName}#${functionId}`);
    }
    return definition;
  }

  getFunctionNames(): string[] {
    const names: string[] = [];
    this.functions.forEach((_definition: ModuleFunctionDefinition, name: string) => {
      names.push(name);
    });
    return names;
  }

  getSyncFunctionNames(): string[] {
    const names: string[] = [];
    this.functions.forEach((definition: ModuleFunctionDefinition, name: string) => {
      if (!definition.isAsync) names.push(name);
    });
    return names;
  }

  getAsyncFunctionNames(): string[] {
    const names: string[] = [];
    this.functions.forEach((definition: ModuleFunctionDefinition, name: string) => {
      if (definition.isAsync) names.push(name);
    });
    return names;
  }

  getEventNames(): string[] {
    return [...this.events];
  }

  hasEvent(name: string): boolean {
    return this.events.indexOf(name) !== -1;
  }

  getConstants(): ESObject {
    const result: ESObject = {};
    this.constants.forEach((value: ExpoValue, name: string) => {
      result[name] = value;
    });
    return result;
  }

  invokeOnCreate(): void {
    if (this.createAction !== undefined) this.createAction();
  }

  invokeOnDestroy(): void {
    if (this.destroyAction !== undefined) this.destroyAction();
  }

  invokeOnStartObserving(eventName: string): void {
    if (this.startObservingAction !== undefined) this.startObservingAction(eventName);
  }

  invokeOnStopObserving(eventName: string): void {
    if (this.stopObservingAction !== undefined) this.stopObservingAction(eventName);
  }

  invokeOnAppForeground(): void {
    if (this.foregroundAction !== undefined) this.foregroundAction();
  }

  invokeOnAppBackground(): void {
    if (this.backgroundAction !== undefined) this.backgroundAction();
  }

  private addFunction(definition: ModuleFunctionDefinition): void {
    if (this.functions.has(definition.name)) {
      throw new Error(`Duplicate Expo module function: ${this.moduleName}.${definition.name}`);
    }
    this.functions.set(definition.name, definition);
    this.functionsById.set(definition.functionId, definition);
  }
}
