import type { Module } from './Module';
import { ModuleHolder } from './ModuleHolder';

/** Runtime-owned registry for ModuleDefinition modules (never feature TurboModules). */
export class ModuleRegistry {
  private readonly holders: Map<string, ModuleHolder> = new Map();
  private destroyed: boolean = false;

  register(module: Module): void {
    this.assertActive();
    const holder = new ModuleHolder(module);
    if (this.holders.has(holder.name)) {
      throw new Error(`Duplicate Expo Harmony module: ${holder.name}`);
    }
    holder.create();
    this.holders.set(holder.name, holder);
  }

  getModule(name: string): Module {
    return this.getHolder(name).getModule();
  }

  getHolder(name: string): ModuleHolder {
    this.assertActive();
    const holder = this.holders.get(name);
    if (holder === undefined) {
      throw new Error(`Unknown Expo Harmony module: ${name}`);
    }
    return holder;
  }

  getModuleNames(): string[] {
    this.assertActive();
    const names: string[] = [];
    this.holders.forEach((_holder: ModuleHolder, name: string) => names.push(name));
    return names;
  }

  appForeground(): void {
    this.assertActive();
    this.holders.forEach((holder: ModuleHolder) => holder.appForeground());
  }

  appBackground(): void {
    this.assertActive();
    this.holders.forEach((holder: ModuleHolder) => holder.appBackground());
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.holders.forEach((holder: ModuleHolder) => holder.destroy());
    this.holders.clear();
  }

  private assertActive(): void {
    if (this.destroyed) {
      throw new Error('Expo Harmony module registry has been destroyed');
    }
  }
}
