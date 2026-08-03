import { Module } from './Module';
import type { ModuleDefinition } from './ModuleDefinition';

/** Owns one Expo module instance and guarantees balanced lifecycle calls. */
export class ModuleHolder {
  readonly name: string;
  private readonly module: Module;
  private readonly moduleDefinition: ModuleDefinition;
  private created: boolean = false;
  private destroyed: boolean = false;

  constructor(module: Module) {
    this.module = module;
    this.moduleDefinition = module.getModuleDefinition();
    this.name = this.moduleDefinition.moduleName;
  }

  create(): void {
    if (this.destroyed) {
      throw new Error(`Cannot create destroyed Expo module: ${this.name}`);
    }
    if (this.created) return;
    this.module.onCreate();
    this.moduleDefinition.invokeOnCreate();
    this.created = true;
  }

  getModule(): Module {
    this.assertActive();
    return this.module;
  }

  getDefinition(): ModuleDefinition {
    this.assertActive();
    return this.moduleDefinition;
  }

  appForeground(): void {
    this.assertActive();
    this.module.onAppForeground();
    this.moduleDefinition.invokeOnAppForeground();
  }

  appBackground(): void {
    this.assertActive();
    this.module.onAppBackground();
    this.moduleDefinition.invokeOnAppBackground();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.created) {
      this.module.removeAllListeners();
      this.module.onDestroy();
      this.moduleDefinition.invokeOnDestroy();
      this.created = false;
    }
  }

  private assertActive(): void {
    if (!this.created || this.destroyed) {
      throw new Error(`Expo module is not active: ${this.name}`);
    }
  }
}
