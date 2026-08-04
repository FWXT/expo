import type { RNPackageContext } from '@rnoh/react-native-openharmony';
import { RNOHPackage } from '@rnoh/react-native-openharmony';
import type { AppContext, ExpoValue } from '@expo/expo-modules-core';
import {
  CodedException,
  Module,
  ModuleDefinition,
  expoRoute3ModuleRegistry,
} from '@expo/expo-modules-core';
import photoAccessHelper from '@ohos.file.photoAccessHelper';
import abilityAccessCtrl from '@ohos.abilityAccessCtrl';
import type { Permissions } from '@ohos.abilityAccessCtrl';
import dataSharePredicates from '@ohos.data.dataSharePredicates';

interface Permission { status: string; granted: boolean; canAskAgain: boolean; expires: string }
interface AssetRef { id: string; uri: string; filename: string; mediaType: string }
interface AlbumRef { id: string; title: string; assetCount: number }

function granted(): Permission { return { status: 'granted', granted: true, canAskAgain: true, expires: 'never' }; }
function denied(): Permission { return { status: 'denied', granted: false, canAskAgain: true, expires: 'never' }; }

class ExpoMediaLibraryModule extends Module {
  static readonly NAME = 'ExpoMediaLibrary';
  private readonly moduleDefinition: ModuleDefinition;

  constructor(appContext: AppContext) {
    super(appContext);
    this.moduleDefinition = new ModuleDefinition(ExpoMediaLibraryModule.NAME)
      .asyncFunction('getPermissionsAsync', async (args: ExpoValue[]): Promise<ExpoValue> => this.getPermissionsAsync(args[0] as boolean | undefined))
      .asyncFunction('requestPermissionsAsync', async (args: ExpoValue[]): Promise<ExpoValue> => this.requestPermissionsAsync(args[0] as boolean | undefined))
      .asyncFunction('createAssetAsync', async (args: ExpoValue[]): Promise<ExpoValue> => this.createAssetAsync(args[0] as string))
      .asyncFunction('getAlbumAsync', async (args: ExpoValue[]): Promise<ExpoValue> => this.getAlbumAsync(args[0] as string))
      .asyncFunction('addAssetsToAlbumAsync', async (args: ExpoValue[]): Promise<ExpoValue> => this.addAssetsToAlbumAsync(args[0] as string[], args[1] as string, args[2] as boolean | undefined))
      .asyncFunction('createAlbumAsync', async (args: ExpoValue[]): Promise<ExpoValue> => this.createAlbumAsync(args[0] as string, args[1] as string, args[2] as boolean | undefined));
  }

  override definition(): ModuleDefinition { return this.moduleDefinition; }

  private permissionNames(writeOnly: boolean): Permissions[] {
    return writeOnly
      ? ['ohos.permission.WRITE_IMAGEVIDEO']
      : ['ohos.permission.READ_IMAGEVIDEO', 'ohos.permission.WRITE_IMAGEVIDEO'];
  }

  private async getPermission(writeOnly: boolean): Promise<Permission> {
    try {
      const manager = abilityAccessCtrl.createAtManager();
      const tokenId = this.appContext.uiAbilityContext.applicationInfo.accessTokenId;
      for (const name of this.permissionNames(writeOnly)) {
        if (await manager.checkAccessToken(tokenId, name) !== abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED) return denied();
      }
      return granted();
    } catch (_error) { return denied(); }
  }

  private async requestPermission(writeOnly: boolean): Promise<Permission> {
    try {
      const result = await abilityAccessCtrl.createAtManager()
        .requestPermissionsFromUser(this.appContext.uiAbilityContext, this.permissionNames(writeOnly));
      return result.authResults.every((status) => status === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED) ? granted() : denied();
    } catch (_error) { return denied(); }
  }

  private async getPermissionsAsync(writeOnly?: boolean): Promise<Permission> {
    return this.getPermission(writeOnly === true);
  }

  private async requestPermissionsAsync(writeOnly?: boolean): Promise<Permission> {
    return this.requestPermission(writeOnly === true);
  }

  private async createAssetAsync(uri: string): Promise<AssetRef> {
    const helper = photoAccessHelper.getPhotoAccessHelper(this.appContext.uiAbilityContext);
    const request = photoAccessHelper.MediaAssetChangeRequest.createImageAssetRequest(
      this.appContext.uiAbilityContext,
      uri,
    );
    await helper.applyChanges(request);
    const asset = request.getAsset();
    return { id: asset.uri, uri: asset.uri, filename: asset.displayName, mediaType: 'photo' };
  }

  private async getAlbumAsync(title: string): Promise<AlbumRef | null> {
    const helper = photoAccessHelper.getPhotoAccessHelper(this.appContext.uiAbilityContext);
    const result = await helper.getAlbums(
      photoAccessHelper.AlbumType.USER,
      photoAccessHelper.AlbumSubtype.USER_GENERIC,
      {
        fetchColumns: ['album_name', 'album_uri', 'count'],
        predicates: new dataSharePredicates.DataSharePredicates(),
      },
    );
    try {
      for (let index = 0; index < result.getCount(); index += 1) {
        const album = await result.getObjectByPosition(index);
        if (album.albumName === title) {
          return { id: album.albumUri, title: album.albumName, assetCount: album.count };
        }
      }
      return null;
    } finally {
      result.close();
    }
  }

  // API 22's public PhotoAccessHelper creates assets but does not expose a
  // public create-user-album request. Asset creation remains successful; the
  // app treats this optional grouping step as best-effort.
  private async addAssetsToAlbumAsync(
    _assetIds: string[],
    _albumId: string,
    _copy?: boolean,
  ): Promise<boolean> {
    throw new CodedException(
      'ERR_MEDIA_LIBRARY_ALBUM_UNAVAILABLE',
      'Adding assets to user albums is unavailable on HarmonyOS API 22',
    );
  }

  private async createAlbumAsync(
    title: string,
    _assetId: string,
    _copy?: boolean,
  ): Promise<AlbumRef> {
    throw new CodedException(
      'ERR_MEDIA_LIBRARY_ALBUM_UNAVAILABLE',
      `Creating album ${title} is unavailable on HarmonyOS API 22`,
    );
  }
}

export class ExpoMediaLibraryHarmonyPackage extends RNOHPackage {
  constructor(ctx: RNPackageContext) {
    super(ctx);
    expoRoute3ModuleRegistry.register(
      ExpoMediaLibraryModule.NAME,
      (appContext: AppContext): Module => new ExpoMediaLibraryModule(appContext),
    );
  }
  override getDebugName(): string { return 'expo-media-library-harmony'; }
}

export default ExpoMediaLibraryHarmonyPackage;
