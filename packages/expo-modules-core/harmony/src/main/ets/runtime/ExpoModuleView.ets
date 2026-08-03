import type {
  ComponentBuilderContext,
  Descriptor,
  RNComponentContext,
} from '@rnoh/react-native-openharmony';
import { RNViewBase } from '@rnoh/react-native-openharmony';
import { expoRoute3ViewRegistry } from './ViewRegistry';

interface ExpoModuleViewRawProps {
  label?: string;
  color?: number;
}

type ExpoModuleViewDescriptor = Descriptor<string, Object, Object, ExpoModuleViewRawProps>;

@Builder
export function buildExpoModuleView(ctx: ComponentBuilderContext) {
  ExpoModuleView({ ctx: ctx.rnComponentContext, tag: ctx.tag, componentName: ctx.componentName })
}

/** Generic RNOH host. Feature behavior and lifecycle stay in ModuleDefinition. */
@Component
export struct ExpoModuleView {
  public ctx!: RNComponentContext;
  public tag: number = 0;
  public componentName: string = '';
  @State private descriptor: ExpoModuleViewDescriptor = {} as ExpoModuleViewDescriptor;
  private cleanUpCallbacks: (() => void)[] = [];

  aboutToAppear(): void {
    this.descriptor = this.ctx.descriptorRegistry.getDescriptor<ExpoModuleViewDescriptor>(this.tag);
    this.cleanUpCallbacks.push(this.ctx.descriptorRegistry.subscribeToDescriptorChanges(
      this.tag,
      (descriptor) => {
        this.descriptor = descriptor as ExpoModuleViewDescriptor;
        console.info(`[ExpoHarmony:M7] view props updated ${this.componentName}#${this.tag}`);
        this.emitChange();
      },
    ));
    expoRoute3ViewRegistry.viewAppeared(this.componentName, this.tag);
    console.info(`[ExpoHarmony:M7] view appeared ${this.componentName}#${this.tag}`);
    this.emitChange();
  }

  aboutToDisappear(): void {
    this.cleanUpCallbacks.forEach((callback) => callback());
    this.cleanUpCallbacks = [];
    expoRoute3ViewRegistry.viewDisappeared(this.componentName, this.tag);
    console.info(`[ExpoHarmony:M7] view disappeared ${this.componentName}#${this.tag}`);
  }

  build() {
    Column() {
      RNViewBase({ tag: this.tag, ctx: this.ctx }) {
        Text(this.descriptor.rawProps?.label ?? 'Expo Route 3 View')
          .fontSize(16)
          .fontColor(Color.White)
      }
    }
    .width('100%')
    .height('100%')
    .justifyContent(FlexAlign.Center)
    .alignItems(HorizontalAlign.Center)
    .backgroundColor(this.descriptor.rawProps?.color ?? 0xff3467eb)
    .onClick(() => {
      this.emitChange();
    })
  }

  private emitChange(): void {
    this.ctx.rnInstance.emitComponentEvent(this.tag, 'change', {
      label: this.descriptor.rawProps?.label ?? '',
      tag: this.tag,
    });
  }
}
