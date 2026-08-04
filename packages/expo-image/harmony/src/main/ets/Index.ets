import type {
  ComponentBuilderContext,
  Descriptor,
  RNComponentContext,
  RNPackageContext,
} from '@rnoh/react-native-openharmony';
import { RNOHPackage, RNViewBase } from '@rnoh/react-native-openharmony';
import type { AppContext, ExpoValue } from '@expo/expo-modules-core';
import {
  CodedException,
  Module,
  ModuleDefinition,
  ModuleViewDefinition,
  expoRoute3ModuleRegistry,
  expoRoute3ViewRegistry,
} from '@expo/expo-modules-core';

const EXPO_IMAGE_COMPONENT_NAME = 'ViewManagerAdapter_ExpoImage';

interface ExpoImageSource {
  uri?: string;
  width?: number;
  height?: number;
}

interface ExpoImageRawProps {
  source?: ExpoImageSource[];
  placeholder?: ExpoImageSource[];
  contentFit?: string;
}

type ExpoImageDescriptor = Descriptor<string, Object, Object, ExpoImageRawProps>;

class ExpoImageModule extends Module {
  static readonly NAME = 'ExpoImage';
  private readonly moduleDefinition: ModuleDefinition;

  constructor(appContext: AppContext) {
    super(appContext);
    this.moduleDefinition = new ModuleDefinition(ExpoImageModule.NAME)
      .view(new ModuleViewDefinition(ExpoImageModule.NAME)
        .prop('source', 'array')
        .prop('placeholder', 'array')
        .prop('contentFit', 'string')
        .prop('placeholderContentFit', 'string')
        .prop('contentPosition', 'object')
        .prop('transition', 'object')
        .prop('cachePolicy', 'string')
        .prop('priority', 'string')
        .prop('blurRadius', 'number')
        .prop('recyclingKey', 'string')
        .prop('autoplay', 'boolean')
        .prop('tintColor', 'color')
        .prop('backgroundColor', 'color')
        .prop('allowDownscaling', 'boolean')
        .prop('decodeFormat', 'string')
        .prop('enforceEarlyResizing', 'boolean')
        .event('onLoadStart')
        .event('onLoad')
        .event('onProgress')
        .event('onError')
        .event('onDisplay'))
      .asyncFunction('prefetch', async (_args: ExpoValue[]): Promise<ExpoValue> => this.unsupported('prefetch'))
      .asyncFunction('clearMemoryCache', async (_args: ExpoValue[]): Promise<ExpoValue> => this.unsupported('clearMemoryCache'))
      .asyncFunction('clearDiskCache', async (_args: ExpoValue[]): Promise<ExpoValue> => this.unsupported('clearDiskCache'))
      .asyncFunction('getCachePathAsync', async (_args: ExpoValue[]): Promise<ExpoValue> => null)
      // The view path used by <Image> does not call loadAsync. SharedRef-backed
      // useImage() remains outside the current support matrix.
      .asyncFunction('loadAsync', async (_args: ExpoValue[]): Promise<ExpoValue> => this.unsupported('loadAsync'));
  }

  override definition(): ModuleDefinition { return this.moduleDefinition; }

  private unsupported(operation: string): never {
    throw new CodedException(
      'ERR_EXPO_IMAGE_UNAVAILABLE',
      `ExpoImage.${operation} is not available on HarmonyOS API 22`,
    );
  }
}

@Builder
export function buildExpoImageView(ctx: ComponentBuilderContext) {
  ExpoImageView({ ctx: ctx.rnComponentContext, tag: ctx.tag })
}

@Component
export struct ExpoImageView {
  public ctx: RNComponentContext = {} as RNComponentContext;
  public tag: number = 0;
  @State private descriptor: ExpoImageDescriptor = {} as ExpoImageDescriptor;
  @State private sourceUri: string = '';
  @State private contentFit: string = 'cover';
  private cleanUpCallbacks: (() => void)[] = [];

  aboutToAppear(): void {
    this.applyDescriptor(this.ctx.descriptorRegistry.getDescriptor<ExpoImageDescriptor>(this.tag));
    this.cleanUpCallbacks.push(this.ctx.descriptorRegistry.subscribeToDescriptorChanges(
      this.tag,
      (descriptor: ExpoImageDescriptor) => this.applyDescriptor(descriptor),
    ));
    expoRoute3ViewRegistry.viewAppeared(EXPO_IMAGE_COMPONENT_NAME, this.tag);
  }

  aboutToDisappear(): void {
    this.cleanUpCallbacks.forEach((callback) => callback());
    this.cleanUpCallbacks = [];
    expoRoute3ViewRegistry.viewDisappeared(EXPO_IMAGE_COMPONENT_NAME, this.tag);
  }

  build() {
    Stack() {
      RNViewBase({ ctx: this.ctx, tag: this.tag }) {
        if (this.sourceUri.length > 0) {
          Image(this.sourceUri)
            .width('100%')
            .height('100%')
            .objectFit(this.resolveImageFit())
            .onComplete((event) => {
              const width = event?.width ?? 0;
              const height = event?.height ?? 0;
              this.ctx.rnInstance.emitComponentEvent(this.tag, 'load', {
                cacheType: 'none',
                source: {
                  url: this.sourceUri,
                  width,
                  height,
                  mediaType: null,
                  isAnimated: false,
                },
              });
              this.ctx.rnInstance.emitComponentEvent(this.tag, 'progress', {
                loaded: 1,
                total: 1,
              });
              this.ctx.rnInstance.emitComponentEvent(this.tag, 'display', {});
            })
            .onError((error: ImageError) => {
              this.ctx.rnInstance.emitComponentEvent(this.tag, 'error', {
                error: error.message,
              });
            })
        }
      }
    }
    .width('100%')
    .height('100%')
  }

  private applyDescriptor(descriptor: ExpoImageDescriptor): void {
    this.descriptor = descriptor;
    const sources: ExpoImageSource[] | undefined = descriptor.rawProps?.source;
    const nextUri: string = sources !== undefined && sources.length > 0 ? sources[0].uri ?? '' : '';
    if (nextUri !== this.sourceUri && nextUri.length > 0) {
      this.ctx.rnInstance.emitComponentEvent(this.tag, 'loadStart', {});
    }
    this.sourceUri = nextUri;
    this.contentFit = descriptor.rawProps?.contentFit ?? 'cover';
  }

  private resolveImageFit(): ImageFit {
    if (this.contentFit === 'contain') return ImageFit.Contain;
    if (this.contentFit === 'fill') return ImageFit.Fill;
    if (this.contentFit === 'none') return ImageFit.None;
    if (this.contentFit === 'scale-down') return ImageFit.ScaleDown;
    return ImageFit.Cover;
  }
}

export class ExpoImageHarmonyPackage extends RNOHPackage {
  constructor(ctx: RNPackageContext) {
    super(ctx);
    expoRoute3ModuleRegistry.register(
      ExpoImageModule.NAME,
      (appContext: AppContext): Module => new ExpoImageModule(appContext),
    );
  }

  override createWrappedCustomRNComponentBuilderByComponentNameMap(): Map<
    string,
    WrappedBuilder<[ComponentBuilderContext]>
  > {
    return new Map<string, WrappedBuilder<[ComponentBuilderContext]>>()
      .set(EXPO_IMAGE_COMPONENT_NAME, wrapBuilder(buildExpoImageView));
  }

  override getDebugName(): string { return 'expo-image-harmony'; }
}

export default ExpoImageHarmonyPackage;
