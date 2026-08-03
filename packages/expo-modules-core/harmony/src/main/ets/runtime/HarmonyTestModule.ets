/**
 * M1/M2 technical-spike module.
 *
 * This class is deliberately not an RNOH TurboModule. It is owned by the
 * Expo Modules Core bootstrap adapter and reached through the Expo JSI module
 * object, proving that feature modules do not need their own TurboModule.
 */
import { Module } from './Module';
import { ExpoValue, ModuleArgument, ModuleDefinition, ModuleViewDefinition } from './ModuleDefinition';
import { CodedException } from './CodedException';
import type { AppContext } from './AppContext';
import type { AnyThreadRNInstance } from '@rnoh/react-native-openharmony';
import type { WorkerTaskRunnable } from '@rnoh/react-native-openharmony/src/main/ets/RNOH/WorkerTaskRunner';

@Sendable
class Route3WorkerProbe implements WorkerTaskRunnable<string, string> {
  run(_rnInstance: AnyThreadRNInstance, encodedArgs: string): string {
    const value = encodedArgs.substring(2, encodedArgs.length - 2);
    return `{"actor":"worker","value":"${value}"}`;
  }
}

export class HarmonyTestModule extends Module {
  private timerId: number = -1;
  private lifecycleCreated: boolean = false;
  private observingStarts: number = 0;
  private observingStops: number = 0;
  private foregrounds: number = 0;
  private backgrounds: number = 0;
  private viewAppears: number = 0;
  private viewDisappears: number = 0;
  private readonly moduleDefinition: ModuleDefinition;

  constructor(appContext: AppContext) {
    super(appContext);
    this.moduleDefinition = new ModuleDefinition('HarmonyTestModule')
      .constant('route3Constant', 'ready')
      .view(new ModuleViewDefinition('HarmonyTestModule', 'TestView')
        .prop('label', 'string')
        .prop('color', 'color')
        .event('onChange', 'direct')
        .onAppear(() => { this.viewAppears += 1; })
        .onDisappear(() => { this.viewDisappears += 1; }))
      .function('add', (args: ExpoValue[]) => this.add(args[0] as number, args[1] as number), 2, 2)
      .function('echo', (args: ExpoValue[]): ExpoValue => args[0])
      .function('validateSchema', (args: ExpoValue[]): ExpoValue => args, 1, 5, [
        new ModuleArgument('mode', 'string', false, false, undefined, ['fast', 'safe']),
        new ModuleArgument('count', 'number', true, false, 3),
        new ModuleArgument('items', 'array', true),
        new ModuleArgument('options', 'object', true, true),
        new ModuleArgument('enabled', 'boolean', true),
      ])
      .function('getDefinitionState', (_args: ExpoValue[]): ExpoValue => ({
        lifecycleCreated: this.lifecycleCreated,
        observingStarts: this.observingStarts,
        observingStops: this.observingStops,
        foregrounds: this.foregrounds,
        backgrounds: this.backgrounds,
        viewAppears: this.viewAppears,
        viewDisappears: this.viewDisappears,
      }))
      .function('scheduleTick', (_args: ExpoValue[]): ExpoValue => {
        this.startTicking();
        return undefined;
      })
      .asyncFunction('delayAsync', (args: ExpoValue[]) => this.delayAsync(args[0] as number))
      .asyncFunction('echoAsync', async (args: ExpoValue[]): Promise<ExpoValue> => args[0])
      .workerFunction('runWorkerProbe', new Route3WorkerProbe(), 1, 1, [
        new ModuleArgument('value', 'string'),
      ])
      .asyncFunction('failAsync', (_args: ExpoValue[]) => this.failAsync())
      .event('tick')
      .onCreate(() => { this.lifecycleCreated = true; })
      .onDestroy(() => { this.lifecycleCreated = false; })
      .onStartObserving((eventName: string) => {
        if (eventName === 'tick') {
          this.observingStarts += 1;
        }
      })
      .onStopObserving((eventName: string) => {
        if (eventName === 'tick') {
          this.observingStops += 1;
          this.stopTicking();
        }
      })
      .onAppForeground(() => { this.foregrounds += 1; })
      .onAppBackground(() => { this.backgrounds += 1; });
  }

  override definition(): ModuleDefinition {
    return this.moduleDefinition;
  }

  add(left: number, right: number): number {
    return left + right;
  }

  delayAsync(milliseconds: number): Promise<number> {
    return new Promise<number>((resolve) => {
      setTimeout(() => resolve(milliseconds), milliseconds);
    });
  }

  async failAsync(): Promise<number> {
    throw new CodedException('ERR_HARMONY_TEST', 'HarmonyTestModule failure from ArkTS');
  }

  startTicking(): void {
    this.stopTicking();
    this.timerId = setTimeout(() => {
      this.timerId = -1;
      this.emit('tick', 1);
    }, 10);
  }

  stopTicking(): void {
    if (this.timerId !== -1) {
      clearTimeout(this.timerId);
      this.timerId = -1;
    }
  }

  override onDestroy(): void {
    this.stopTicking();
  }
}
