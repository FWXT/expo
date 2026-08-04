import type { RNPackageContext } from '@rnoh/react-native-openharmony';
import { RNOHPackage } from '@rnoh/react-native-openharmony';
import type { AppContext, ExpoValue } from '@expo/expo-modules-core';
import {
  Module,
  ModuleDefinition,
  expoRoute3ModuleRegistry,
} from '@expo/expo-modules-core';
import photoAccessHelper from '@ohos.file.photoAccessHelper';
import image from '@ohos.multimedia.image';
import fs from '@ohos.file.fs';
import abilityAccessCtrl from '@ohos.abilityAccessCtrl';
import type { Permissions } from '@ohos.abilityAccessCtrl';
import cameraPicker from '@ohos.multimedia.cameraPicker';
import camera from '@ohos.multimedia.camera';
import fileUri from '@ohos.file.fileuri';

interface Permission { status: string; granted: boolean; canAskAgain: boolean; expires: string }
interface PickerAsset { uri: string; width: number; height: number; type: 'image'; fileName?: string; mimeType?: string }
interface PickerResult { canceled: boolean; assets: PickerAsset[] }
interface PickerOptions {
  mediaTypes?: string[];
  allowsMultipleSelection?: boolean;
  selectionLimit?: number;
  allowsEditing?: boolean;
  quality?: number;
  base64?: boolean;
  exif?: boolean;
  cameraType?: string;
}

function granted(): Permission { return { status: 'granted', granted: true, canAskAgain: true, expires: 'never' }; }
function denied(): Permission { return { status: 'denied', granted: false, canAskAgain: true, expires: 'never' }; }

class ExponentImagePickerModule extends Module {
  static readonly NAME = 'ExponentImagePicker';
  private readonly moduleDefinition: ModuleDefinition;

  constructor(appContext: AppContext) {
    super(appContext);
    this.moduleDefinition = new ModuleDefinition(ExponentImagePickerModule.NAME)
      .asyncFunction('getCameraPermissionsAsync', async (_args: ExpoValue[]): Promise<ExpoValue> => this.getCameraPermissionsAsync())
      .asyncFunction('getMediaLibraryPermissionsAsync', async (args: ExpoValue[]): Promise<ExpoValue> => this.getMediaLibraryPermissionsAsync(args[0] as boolean | undefined))
      .asyncFunction('requestCameraPermissionsAsync', async (_args: ExpoValue[]): Promise<ExpoValue> => this.requestCameraPermissionsAsync())
      .asyncFunction('requestMediaLibraryPermissionsAsync', async (args: ExpoValue[]): Promise<ExpoValue> => this.requestMediaLibraryPermissionsAsync(args[0] as boolean | undefined))
      .asyncFunction('getPendingResultAsync', async (_args: ExpoValue[]): Promise<ExpoValue> => this.getPendingResultAsync())
      .asyncFunction('launchCameraAsync', async (args: ExpoValue[]): Promise<ExpoValue> => this.launchCameraAsync(args[0] as object | undefined))
      .asyncFunction('launchImageLibraryAsync', async (args: ExpoValue[]): Promise<ExpoValue> => this.launchImageLibraryAsync(args[0] as object | undefined));
  }

  override definition(): ModuleDefinition { return this.moduleDefinition; }

  private async permission(name: Permissions): Promise<Permission> {
    try {
      const tokenId = this.appContext.uiAbilityContext.applicationInfo.accessTokenId;
      const status = await abilityAccessCtrl.createAtManager().checkAccessToken(tokenId, name);
      return status === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED ? granted() : denied();
    } catch (_error) { return denied(); }
  }

  private async requestPermission(name: Permissions): Promise<Permission> {
    try {
      const result = await abilityAccessCtrl.createAtManager()
        .requestPermissionsFromUser(this.appContext.uiAbilityContext, [name]);
      return result.authResults[0] === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED ? granted() : denied();
    } catch (_error) { return denied(); }
  }

  private async asset(uri: string): Promise<PickerAsset> {
    const file = fs.openSync(uri, fs.OpenMode.READ_ONLY);
    const source = image.createImageSource(file.fd);
    try {
      const info = await source.getImageInfo();
      const name = uri.substring(uri.lastIndexOf('/') + 1);
      const extension = name.includes('.') ? name.substring(name.lastIndexOf('.') + 1).toLowerCase() : 'jpeg';
      return { uri, width: info.size.width, height: info.size.height, type: 'image', fileName: name,
        mimeType: `image/${extension === 'jpg' ? 'jpeg' : extension}` };
    } finally {
      source.release();
      fs.closeSync(file);
    }
  }

  private async getCameraPermissionsAsync(): Promise<Permission> {
    return this.permission('ohos.permission.CAMERA');
  }

  private async getMediaLibraryPermissionsAsync(writeOnly?: boolean): Promise<Permission> {
    const names: Permissions[] = writeOnly === true
      ? ['ohos.permission.WRITE_IMAGEVIDEO']
      : ['ohos.permission.READ_IMAGEVIDEO', 'ohos.permission.WRITE_IMAGEVIDEO'];
    try {
      const tokenId = this.appContext.uiAbilityContext.applicationInfo.accessTokenId;
      const manager = abilityAccessCtrl.createAtManager();
      for (const name of names) {
        if (await manager.checkAccessToken(tokenId, name) !== abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED) return denied();
      }
      return granted();
    } catch (_error) { return denied(); }
  }

  private async requestCameraPermissionsAsync(): Promise<Permission> {
    return this.requestPermission('ohos.permission.CAMERA');
  }

  private async requestMediaLibraryPermissionsAsync(writeOnly?: boolean): Promise<Permission> {
    const names: Permissions[] = writeOnly === true
      ? ['ohos.permission.WRITE_IMAGEVIDEO']
      : ['ohos.permission.READ_IMAGEVIDEO', 'ohos.permission.WRITE_IMAGEVIDEO'];
    try {
      const result = await abilityAccessCtrl.createAtManager()
        .requestPermissionsFromUser(this.appContext.uiAbilityContext, names);
      return result.authResults.every((status) => status === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED) ? granted() : denied();
    } catch (_error) { return denied(); }
  }

  private async getPendingResultAsync(): Promise<PickerResult> { return { canceled: true, assets: [] }; }

  private assertSupportedOptions(options?: PickerOptions, camera: boolean = false): void {
    if (options === undefined) return;
    const unsupported: string[] = [];
    if (options.mediaTypes?.some((type: string) => type !== 'images')) unsupported.push('mediaTypes');
    if (options.allowsEditing === true) unsupported.push('allowsEditing');
    if (options.quality !== undefined && options.quality !== 1) unsupported.push('quality');
    if (options.base64 === true) unsupported.push('base64');
    if (options.exif === true) unsupported.push('exif');
    if (camera && options.cameraType !== undefined && options.cameraType !== 'back') {
      unsupported.push('cameraType');
    }
    if (unsupported.length > 0) {
      throw new Error(
        `Expo ImagePicker option(s) ${unsupported.join(', ')} are not supported on HarmonyOS API 22`,
      );
    }
  }

  private async launchCameraAsync(rawOptions?: object): Promise<PickerResult> {
    const options = rawOptions as PickerOptions | undefined;
    this.assertSupportedOptions(options, true);
    const path = `${this.appContext.uiAbilityContext.cacheDir}/expo_camera_${Date.now()}.jpg`;
    const created = fs.openSync(path, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE);
    fs.closeSync(created);
    const profile: cameraPicker.PickerProfile = {
      cameraPosition: camera.CameraPosition.CAMERA_POSITION_BACK,
      saveUri: new fileUri.FileUri(path).toString(),
    };
    const result: cameraPicker.PickerResult | undefined = await cameraPicker.pick(
      this.appContext.uiAbilityContext,
      [cameraPicker.PickerMediaType.PHOTO],
      profile,
    );
    // Some API 22 emulators expose the camera picker syscap but have no
    // virtual camera provider. In that case the system API resolves without a
    // result. Treat it exactly like user cancellation instead of surfacing an
    // unrelated TypeError to JavaScript.
    if (result === undefined || result.resultCode !== 0) {
      if (fs.accessSync(path)) fs.unlinkSync(path);
      return { canceled: true, assets: [] };
    }
    const uri = result.resultUri.length > 0 ? result.resultUri : new fileUri.FileUri(path).toString();
    return { canceled: false, assets: [await this.asset(uri)] };
  }

  private async launchImageLibraryAsync(rawOptions?: object): Promise<PickerResult> {
    const pickerOptions = rawOptions as PickerOptions | undefined;
    this.assertSupportedOptions(pickerOptions);
    const allowsMultiple = pickerOptions?.allowsMultipleSelection === true;
    const requestedLimit = pickerOptions?.selectionLimit ?? 0;
    const selectionLimit = allowsMultiple ? (requestedLimit > 0 ? requestedLimit : 50) : 1;
    const nativeOptions = new photoAccessHelper.PhotoSelectOptions();
    nativeOptions.MIMEType = photoAccessHelper.PhotoViewMIMETypes.IMAGE_TYPE;
    nativeOptions.maxSelectNumber = selectionLimit;
    const result = await new photoAccessHelper.PhotoViewPicker().select(nativeOptions);
    if (result.photoUris.length === 0) return { canceled: true, assets: [] };
    const assets: PickerAsset[] = [];
    for (const uri of result.photoUris) assets.push(await this.asset(uri));
    return { canceled: false, assets };
  }
}

export class ExpoImagePickerHarmonyPackage extends RNOHPackage {
  constructor(ctx: RNPackageContext) {
    super(ctx);
    expoRoute3ModuleRegistry.register(
      ExponentImagePickerModule.NAME,
      (appContext: AppContext): Module => new ExponentImagePickerModule(appContext),
    );
  }
  override getDebugName(): string { return 'expo-image-picker-harmony'; }
}

export default ExpoImagePickerHarmonyPackage;
