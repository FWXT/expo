import type { ModuleViewDefinition } from './ModuleDefinition';

export class ExpoRoute3ViewRegistration {
  readonly componentName: string;
  readonly moduleName: string;
  readonly viewName: string;

  constructor(componentName: string, moduleName: string, viewName: string) {
    this.componentName = componentName;
    this.moduleName = moduleName;
    this.viewName = viewName;
  }
}

/** Core-owned process registry populated only by generated autolinking output. */
export class ExpoRoute3ViewRegistry {
  private readonly registrations: Map<string, ExpoRoute3ViewRegistration> = new Map();
  private readonly activeDefinitions: Map<string, ModuleViewDefinition> = new Map();

  register(componentName: string, moduleName: string, viewName: string): void {
    const existing = this.registrations.get(componentName);
    if (existing !== undefined && (existing.moduleName !== moduleName || existing.viewName !== viewName)) {
      throw new Error(`Duplicate Expo Route 3 view component: ${componentName}`);
    }
    this.registrations.set(componentName, new ExpoRoute3ViewRegistration(componentName, moduleName, viewName));
  }

  activate(definition: ModuleViewDefinition): void {
    this.activeDefinitions.set(this.key(definition.moduleName, definition.name), definition);
  }

  getRegistrations(): ExpoRoute3ViewRegistration[] { return Array.from(this.registrations.values()); }

  getRegistration(componentName: string): ExpoRoute3ViewRegistration {
    const registration = this.registrations.get(componentName);
    if (registration === undefined) throw new Error(`Unknown Expo Route 3 view component: ${componentName}`);
    return registration;
  }

  viewAppeared(componentName: string, tag: number): void {
    const registration = this.getRegistration(componentName);
    this.activeDefinitions.get(this.key(registration.moduleName, registration.viewName))?.invokeOnAppear(tag);
  }

  viewDisappeared(componentName: string, tag: number): void {
    const registration = this.getRegistration(componentName);
    this.activeDefinitions.get(this.key(registration.moduleName, registration.viewName))?.invokeOnDisappear(tag);
  }

  private key(moduleName: string, viewName: string): string { return `${moduleName}#${viewName}`; }
}

export const expoRoute3ViewRegistry = new ExpoRoute3ViewRegistry();

export function registerExpoRoute3View(componentName: string, moduleName: string, viewName: string): void {
  expoRoute3ViewRegistry.register(componentName, moduleName, viewName);
}
