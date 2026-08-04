# Expo HarmonyOS 官方仓库写法集成计划

状态：Route 3 官方包结构、CLI 发布物与 API 22 模拟器闭环已完成
编制日期：2026-08-03
目标仓库：`/Users/qinzhiqiang/Documents/GitHub/ForkExpo/expo`
可运行基线来源：RorkAnalysis `ccf1001`（Route 3，Expo SDK 54 / RN 0.82.1 / RNOH 0.82.29 / HarmonyOS API 22）

## 1. 目标与边界

本计划的目标不是把 `@rork/*-harmony` 目录原样复制进 Expo monorepo，而是将已经走通的 Route 3 能力重构为 Expo 仓库现有的包组织、模块声明、CNG、autolinking、CLI、测试和发布方式。

完成后的开发者体验应为：

```bash
npx expo run:harmony
```

该命令负责检查版本、生成或同步 Harmony Host、自动链接 Expo Modules 和普通 RNOH ports、打 JS bundle、构建 HAP、通过 HDC 安装并启动。

需要区分两个概念：

- “官方仓库写法”表示代码结构和工具链遵循 Expo monorepo 的规范。
- “Expo 官方支持”还要求上游 Expo 接受、维护和发布，不能仅凭 fork 内完成实现就对外宣称。

## 2. 当前版本门禁

| 项目         | 已验证 Route 3 | ForkExpo 当前分支                | 结论            |
| ------------ | -------------- | -------------------------------- | --------------- |
| Expo SDK     | 54             | 57                               | 不兼容          |
| React        | 19.1.1         | 19.2.3                           | 需要随 SDK 对齐 |
| React Native | 0.82.1         | 0.86.x                           | 不兼容          |
| RNOH         | 0.82.29        | 尚无本计划已验证的 0.86 对应版本 | 外部阻塞项      |
| HarmonyOS    | API 22         | 目标仍为 API 22                  | 可沿用          |

执行原则：

1. 不允许为了复用当前实现，把 ForkExpo SDK 57 的 React Native 强行降到 0.82。
2. 先在与 Expo SDK 54/RN 0.82 匹配的仓库基线完成“官方结构版”设备闭环。
3. 当前 `dev/SupportOH` 可并行完成不依赖设备版本的 schema、autolinking、CLI 和测试框架设计。
4. 只有获得匹配 RN 0.86 的 RNOH，并通过完整设备回归后，SDK 57 分支才能标记为可运行。

这是整个计划的第一个 Go/No-Go 门禁，不满足版本匹配时不得把静态编译通过写成运行支持。

## 2.1 本次合入的实际状态（2026-08-04）

本分支已经完成一个可运行的 source-checkout 集成，不再只是计划：

- `expo-modules-core/harmony` 已承载 JSI Runtime、`ModuleDefinition`、模块注册、Promise/事件/生命周期和 Module View。功能模块本身没有注册功能 TurboModule；core 中的 `ExpoModulesCore`/`NativeUnimoduleProxy` 仅是 RNOH bootstrap adapter。
- Harmony descriptor 已进入各包的 `expo-module.config.json`，autolinking 能解析 Harmony 模块。
- Harmony base mods 已进入 `@expo/config-plugins`。
- `expo prebuild --platform harmony`、`expo run:harmony`、`expo run harmony` 已进入 Expo CLI。runner 由 `tools/harmony/` 作为源码真源，在 CLI build/prepack 时同步到可发布的 `packages/@expo/cli/harmony/`。
- `--platform all` 已包含 Harmony；Harmony prebuild 不再进入只含 iOS/Android 的 template pass，不会生成一个无法修复的 partial `harmony/` 目录。
- 模块发现使用正式 `expo-modules-autolinking resolve --platform harmony --json`，生成 `.expo/harmony-autolinking.json`；不再依赖硬编码包列表或私有 `package.json.harmony.autolinking` 字段，第三方 Expo Module 可通过 `expo-module.config.json` 接入。
- Harmony config mods 统一为 `moduleJson`、`buildProfile`、`ohPackage`，由 `BaseMods.withHarmonyBaseMods` 提供；JSON5 使用 `@expo/json-file` 读写，只读时保留用户注释和格式。
- Constants、Haptics、Image、ImagePicker、Linking、MediaLibrary 的 ArkTS/HAR 工程已经放入各自官方 package 的 `harmony/`，测试应用无需安装任何 `@rork/expo-*-harmony` 业务包。
- `build`/`--no-install` 不调用 HDC。使用 `HDC=/nonexistent` 的隔离构建仍生成未签名 HAP，证明构建和设备安装已经解耦。

API 22 模拟器已对 `/Users/qinzhiqiang/Documents/GitHub/testzeroExpo/test3/expo` 完成以下真实闭环：

1. 无 `harmony/` 的干净 prebuild，并验证第二次 prebuild 幂等。
2. 编译 7 个 Route 3 HAR，生成并安装未签名 HAP，启动 EntryAbility。
3. 首页渲染正常；打开系统图片选择器；选择图片后恢复 Promise 并进入编辑子页。
4. 编辑页图片正常展示；ViewShot 输出图片；MediaLibrary 获权后保存到系统相册成功。
5. 保存后首页“最近导出”出现新图片，确认 MediaLibrary 写入成功。
6. Constants 以 native module 属性形式导出；Expo Image 发送 load/progress/display/error 事件；Linking 支持 initial URL、`clearInitialURL` 和 `onURLReceived`。
7. ImagePicker 相机调用改为 Harmony `cameraPicker.pick`。API 22 模拟器无 camera provider 时返回 canceled，不再挂起 Promise、访问 `undefined.resultCode` 或依赖外部 host 事件生产者。

验收产物：

```text
/Users/qinzhiqiang/Documents/GitHub/testzeroExpo/test3/expo/harmony/entry/build/default/outputs/default/entry-default-unsigned.hap
.tmp/test3-validation/test3-home.jpeg
.tmp/test3-validation/test3-picker.jpeg
.tmp/test3-validation/test3-after-select.jpeg
.tmp/test3-validation/test3-saved.jpeg
.tmp/test3-validation/test3-home-saved.jpeg
```

`.tmp/` 是本机验收证据，不进入 Git 提交。

仍需明确的边界：

- ForkExpo 当前是 Expo 57/RN 0.86 源码；本次 API 22 运行闭环使用 Expo 54/RN 0.82.1/RNOH 0.82.29 测试应用。获得匹配 RN 0.86 的 RNOH 并重新跑完设备矩阵之前，不能宣称 Expo 57/RN 0.86 已获运行支持。
- source checkout 和发布版都只消费 autolinking resolver 选中的应用安装 package revision；不再支持用 `EXPO_HARMONY_REPOSITORY_ROOT` 替换 native source。CLI runner 本身由 `@expo/cli/harmony/` 发布，不依赖应用查找 Expo 仓库的 `tools/harmony/`。
- Screens、SVG、ViewShot 等普通 RNOH ports 的兼容修改仍由带校验的迁移逻辑处理，后续应上游修复或收敛为正式 compatibility registry；它们不是 Expo 功能模块，也没有被伪装成 Route 3 模块。
- RNOH/Hvigor 对已占用 8081 的 Metro 探测会输出 `TCP Port listen failed`，但离线 bundle 与 HAP 构建不依赖该探测，构建仍以 Hvigor 退出码和 HAP 产物为准。

## 2.2 二次规范 review 与 test4 验收（2026-08-04）

二次 review 提出的六项问题均属实，已按 iOS/Android 的集成语义处理：

1. `ExpoConfig.platforms`、公共 `Platform` 类型、React Native 平台探测、config 过滤和 Metro bundler map 均正式包含 `harmony`，因此 `--platform all` 不再在完整调用链中丢失 Harmony。
2. runner 先执行官方 `expo-modules-autolinking resolve --platform harmony --json`，再对完整 resolution 做 stage；每个 package 校验 name、version 和 source。已删除 `EXPO_HARMONY_REPOSITORY_ROOT` 源码优先逻辑，native source 必须来自 resolver 选中的应用安装 revision，core 缺失时 fail closed。
3. prebuild 生成 `rawfile/app.config` 和 `rawfile/expo-linking-uri`；Harmony Constants 从嵌入资源读取 public app config，向 JS 暴露 `manifest`、`linkingUri`、`experienceUrl` 等字段。test4 的 Router origin、scheme 和 Harmony platforms 已进入 embedded config。
4. Harmony base mods 已提供与 iOS/Android 一致的 no-op `dangerous`、`finalized` provider，并让 `moduleJson`、`buildProfile`、`ohPackage` 跟随 `harmonyProjectRoot` 和 `entryModuleRoot`。针对性 Jest 覆盖 custom roots 和两个 lifecycle mods。
5. ImagePicker 对 API 22 可实现的 images-only、多选和 `selectionLimit` 生效；对 video、editing、quality、base64、EXIF 等未实现选项显式抛出平台错误，不再静默忽略。
6. Expo Image 的 Harmony Module View 只声明实际实现的 `source`、`contentFit` 和真实 load/error/display 事件，不再接受却忽略 placeholder、transition、cachePolicy、priority、blurRadius、tintColor、recyclingKey 等高级 props。

此外，test4 暴露并验证了三个集成细节：

- runner 必须从当前 CLI owner 加载 `@expo/config` 和 config plugins，不能从旧 Expo 应用加载旧实现，否则 embedded config 会再次过滤 Harmony。
- 已生成的 `metro.harmony.config.js` 会自动迁移；嵌套 CLI runtime 通过 `expo/package.json` 的绝对目录解析，避免 package `exports` 拒绝 `expo/node_modules/...` 子路径。
- 多设备或 TCP 模拟器场景通过 `HDC_TARGET` 或唯一在线 target 固定 install、force-stop、start 和 syscap validation，避免 `ExecuteCommand need connect-key`。

`/Users/qinzhiqiang/Documents/GitHub/testzeroExpo/test4/expo` 的 API 22 实机流程已完成：

1. 从无 Harmony host 的项目执行 `prebuild --platform harmony --no-install`，resolver 找到并 stage 7 个同 revision Expo package。
2. Metro 生成离线 Harmony bundle 和 20 个 assets；7 个 Route 3 HAR 与最终 47 MB 未签名 HAP 全部 `BUILD SUCCESSFUL`。
3. runner 通过 `HDC_TARGET=127.0.0.1:5555` 自动安装并启动应用，首页无白屏和 JS error dialog。
4. 点击“从相册导入”打开系统 Photo Picker，选择并确认图片后进入编辑子 page，Expo Image 正常显示选中图片。
5. test4 使用 Expo 57 时，旧函数式 MediaLibrary API 按 iOS/Android 相同的 SDK 57 迁移规则从 `expo-media-library/legacy` 导入；点击“保存到相册”后显示“已存入相册”，无 native module error 和失败弹窗。

test4 还证明 Expo JS 主包、`expo-modules-core` 和功能模块必须保持同一 revision。只升级功能 native package、保留旧 `expo` 主包会缺失 `createPermissionHook`；runner 不再用 monorepo source override 掩盖这种错配。当前 ForkExpo 57 尚未发布的内部依赖会阻止普通 npm 完整安装，因此本次测试用 `pnpm pack` 的同 revision Expo JS 产物覆盖实验项目；正式发布后应由正常包管理器解析同一 SDK revision。

新增验收证据位于 `.tmp/test4-validation/`（不进入 Git）：

```text
home-after-revision.jpeg
picker.jpeg
post-confirm.jpeg
saved-success.jpeg
```

## 3. 当前实现与目标位置映射

| 当前独立包                                               | Expo monorepo 目标位置                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------------------- |
| `@rork/expo-modules-core-harmony` Runtime                | `packages/expo-modules-core/harmony/`                                     |
| `expo-harmony.mjs` 的 prebuild/run 能力                  | `packages/@expo/cli/src/prebuild/`、`packages/@expo/cli/src/run/harmony/` |
| 自定义 Harmony autolinking                               | `packages/expo-modules-autolinking/src/platforms/harmony/`                |
| 自定义 Harmony config mods                               | `packages/@expo/config-plugins/src/harmony/` 和 Harmony base mods         |
| `@rork/expo-constants-harmony`                           | `packages/expo-constants/harmony/`                                        |
| `@rork/expo-haptics-harmony`                             | `packages/expo-haptics/harmony/`                                          |
| `@rork/expo-image-harmony`                               | `packages/expo-image/harmony/`                                            |
| `@rork/expo-image-picker-harmony`                        | `packages/expo-image-picker/harmony/`                                     |
| `@rork/expo-linking-harmony`                             | `packages/expo-linking/harmony/`                                          |
| `@rork/expo-media-library-harmony`                       | `packages/expo-media-library/harmony/`                                    |
| Safe Area、Screens、SVG、Gesture Handler、ViewShot ports | 普通 React Native/RNOH 兼容清单；不合并进 Expo Modules Runtime            |

迁移后不再要求应用安装七个 `file:/.../RorkAnalysis/packages/*-harmony` 依赖，也不再通过 `package.json` 中的私有 `harmony.autolinking` 字段描述 Expo 模块。

## 4. 目标架构

```text
标准 Expo JS package
        ↓
requireNativeModule / requireNativeViewManager
        ↓
expo-modules-core Harmony JSI Runtime
        ↓
expo-module.config.json 的 harmony 声明
        ↓
expo-modules-autolinking --platform harmony
        ↓
生成 ArkTS/C++ Provider + Hvigor/HAR 依赖
        ↓
RNOH Host + HarmonyOS System Kits
```

普通 React Native 包保持另一条标准链路：

```text
react-native-* JS package
        ↓
RN dependency metadata / Harmony compatibility registry
        ↓
对应 @react-native-oh-tpl port
        ↓
RNOH ArkTS/C++ Package Provider
```

Expo 功能模块不得退回功能 TurboModule；只允许 `expo-modules-core` 保留安装 JSI Runtime 所需的内部 bootstrap adapter。

## 5. 完成定义

只有同时满足以下条件，才能认为完成“官方仓库写法”：

- Harmony 是 `expo-module.config.json`、`expo-modules-autolinking`、config plugins、prebuild 和 Expo CLI 的一等平台。
- Expo Harmony 原生源码位于对应的官方 Expo package 内，不再以 `@rork/expo-*-harmony` 伴生包发布。
- 新 Expo fixture 不包含本地绝对路径、手工复制 HAR、手工编辑 ArkTS/CMake 或单独 bundle 命令。
- `npx expo prebuild --platform harmony` 连续执行两次结果幂等。
- `npx expo run:harmony` 从没有 `harmony/` 的干净项目完成生成、构建、安装和启动。
- 不在 Expo CLI 中用脆弱的字符串替换长期修补第三方 port 源码。
- 所有版本不匹配、缺失 port 和不支持 API 都 fail closed，并给出可操作错误信息。
- API 22 模拟器和至少一台真机通过启动、Router 导航、选图、图片展示、保存图片、震动、Linking 和 Runtime reload 回归。
- monorepo 的 format、lint、typecheck、unit test、fixture test 和 release gate 全部通过。

## 6. 分阶段实施计划

### M0：建立可迁移基线与 ADR

目标：先固定事实和架构决策，避免把实验性行为带入公共 API。

工作内容：

- 为当前 Route 3 commit `ccf1001` 保存源码映射、API 22 日志和功能验收结果。
- 建立 SDK 54/RN 0.82 的官方结构集成分支，用于保持真实设备闭环。
- 在 `dev/SupportOH` 建立版本矩阵，不改变 Expo 57 的 RN 版本。
- 编写 ADR：选择 RNOH runtime installer、HAR 源码/二进制交付方式、Harmony 模块声明 schema、普通 RN port 解析策略。
- 明确哪些现有补丁必须上游到 RNOH 或对应 port。

验收标准：

- 版本矩阵由测试读取，而不是仅写在文档中。
- SDK 54 的原始 Route 3 fixture 仍能一条命令运行。
- 对 SDK 57 明确输出“等待匹配 RNOH”或通过真实设备测试，不出现模糊状态。

### M1：扩展 Expo Module 标准声明

目标：用 Expo 自身的 `expo-module.config.json` 替代私有 `package.json.harmony.autolinking`。

主要修改：

- `packages/expo-modules-autolinking/src/types.ts`
- `packages/expo-modules-autolinking/src/ExpoModuleConfig.ts`
- 各目标 Expo package 的 `expo-module.config.json`

建议 schema：

```json
{
  "platforms": ["apple", "android", "harmony"],
  "harmony": {
    "path": "harmony",
    "modules": ["ExpoImage"],
    "arktsPackageClass": "ExpoImagePackage",
    "harName": "expo_image",
    "requiredSysCaps": ["SystemCapability.Multimedia.Image.Core"]
  }
}
```

最终字段名须通过 ADR 和 schema 测试确定；不得机械照搬当前私有字段。

验收标准：

- `ExpoModuleConfig.supportsPlatform('harmony')` 正确工作。
- search/resolve 输出稳定、可序列化的 Harmony descriptor。
- 非 Harmony 模块行为和 Apple/Android snapshot 不发生回归。

### M2：把 Harmony Runtime 合入 expo-modules-core

目标：将已经验证的 JSI HostObject、Module Registry、Promise、事件、生命周期、worker 和 view registry 移入官方 core package。

主要修改：

- `packages/expo-modules-core/harmony/`
- `packages/expo-modules-core/expo-module.config.json`
- `packages/expo-modules-core/package.json` 的发布文件和平台元数据

必须保留的 Route 3 契约：

- 功能模块是普通 Expo Module，不注册功能 TurboModule。
- ArkTS `ModuleDefinition` 是唯一方法描述来源。
- C++ 只消费 descriptor 和 opaque function ID。
- Runtime 销毁后拒绝 pending Promise，停止旧 listener。
- 同步、异步、CodedError、事件、参数 schema、生命周期和 Module View 均有测试。

需要改造的非标准部分：

- 移除 `@rork/*` 名称和本地 HAR 路径。
- 去除发布物中的 `BuildProfile.ets`、lock、build、`.hvigor` 等生成产物。
- 将构建接入 monorepo package scripts、pnpm 和 CI，而非依赖 RorkAnalysis 相对路径。

验收标准：

- Core Runtime 单元测试和 C++ 测试进入标准 package test。
- `pnpm --filter expo-modules-core build/typecheck/test` 通过。
- API 22 上 JSI bootstrap 和 Runtime reload 契约通过。

### M3：在 expo-modules-autolinking 中实现 Harmony 平台

目标：不再运行独立的 1176 行 autolinking 脚本，而是复用 Expo dependency linker 和模块配置解析器。

主要修改：

- `packages/expo-modules-autolinking/src/platforms/harmony/`
- `packages/expo-modules-autolinking/src/platforms/index.ts`
- resolve/search/generate 命令及测试 fixtures

功能要求：

- 从 workspace、npm、symlink、monorepo 和自定义 search path 发现模块。
- 生成 Expo Module ArkTS provider、C++ package、Module View descriptor 和 CMake fragment。
- 结构化更新 Hvigor module、`oh-package.json5` 和 syscap；保留用户字段。
- 卸载依赖后清理对应生成项。
- 检查重复模块名、重复 OHPM 名称、HAR 缺失、syscap 缺失和版本冲突。
- 连续执行两次无 diff。

验收标准：

- `expo-modules-autolinking resolve --platform harmony` 可用。
- clean fixture 的 add/remove/idempotency/custom-root 测试全部通过。
- Apple、Android、Web autolinking 测试无回归。

### M4：给 config-plugins 增加 Harmony base mods

目标：让现有 Expo config plugin 模型能够安全修改 Harmony 工程，而不是由独立 CLI 私下执行 plugin。

主要修改：

- `packages/@expo/config-plugins/src/Plugin.types.ts`
- `packages/@expo/config-plugins/src/harmony/`
- `packages/@expo/config-plugins/src/plugins/withHarmonyBaseMods.ts`
- `packages/@expo/config-plugins/src/plugins/mod-compiler.ts`
- app config schema/types

首批 base mods：

- `moduleJson`
- `buildProfile`
- `ohPackage`
- `strings`
- `colors`
- `permissions`
- `entryAbility`
- `resources`

验收标准：

- `ModPlatform` 正式包含 `harmony`。
- `compileModsAsync(... platforms: ['harmony'])` 可运行。
- mods 读写结构化、幂等，并支持 introspection 测试。
- Android/iOS config plugin 行为不变。

### M5：把 Harmony Host 纳入 CNG/prebuild

目标：让 `expo prebuild --platform harmony` 成为正式入口。

主要修改：

- `packages/@expo/cli/src/prebuild/`
- `packages/@expo/prebuild-config/`
- Harmony bare-minimum template 或受版本管理的 Host generator
- `.gitignore`、资源生成和 app config 同步逻辑

生成内容包括：

- RNOH EntryAbility、PackageProvider 和 C++ bootstrap。
- Metro Harmony 配置及 bundle resource 位置。
- Hvigor workspace、entry module、API 22 配置和未签名 debug product。
- name、icon、bundle name、scheme、permissions、orientation 等 app config。

验收标准：

- 没有 `harmony/` 的项目可生成完整 Host。
- `--clean` 可恢复生成目录且不删除业务文件。
- 第二次 prebuild 无 diff。
- 不再需要项目自建 `metro.harmony.config.js` 或 `index.harmony.js`。

### M6：实现 Expo CLI 的 run:harmony

目标：把 `expo-harmony run` 收敛为官方 CLI 命令。

主要修改：

- `packages/@expo/cli/src/index.ts`
- `packages/@expo/cli/src/run/harmony/`
- run events、device resolution、错误提示和测试

命令职责：

1. 校验 Expo/RN/RNOH/DevEco/API 版本。
2. 必要时调用 Harmony prebuild。
3. 调用 Harmony autolinking。
4. 生成 JS bundle。
5. 调用 Hvigor 构建未签名 HAP。
6. 自动发现或接受 `HDC`，选择在线设备。
7. 安装并启动 EntryAbility。

验收标准：

```bash
npx expo run:harmony
```

从干净 fixture 完成整个链路；无需手工设置 `HDC` 时可从 DevEco 默认位置发现，非默认 SDK 支持显式参数或环境变量。

### M7：迁移首批 Expo 功能模块

按以下顺序迁移，以降低调试复杂度：

1. `expo-constants`
2. `expo-haptics`
3. `expo-linking`
4. `expo-image`
5. `expo-image-picker`
6. `expo-media-library`

每个模块必须：

- 把 ArkTS 源码放入原 Expo package 的 `harmony/`。
- 在原有 `expo-module.config.json` 增加 Harmony 声明。
- 使用现有 JS API，不建立 `*.harmony.ts` 业务分叉，除非平台能力确实要求。
- 对不支持能力抛出稳定 unavailable 错误，不伪造成功。
- 增加模块级单测、autolinking fixture 和 API 22 E2E marker。

特别验收：

- `expo-image` 能在 Router 子页显示图片。
- ImagePicker 选择后 Promise 正确恢复并进入子页。
- MediaLibrary 保存到“所有图片”成功；API 22 无法创建自定义 album 时保持明确 best-effort 语义。

### M8：治理普通 React Native Harmony ports

目标：去掉当前 CLI 内针对第三方 HAR 的长期字符串补丁。

当前需治理对象：

- AsyncStorage
- Gesture Handler（含未声明的 lodash 依赖）
- Safe Area Context
- Screens
- SVG
- ViewShot

处理优先级：

1. 向对应 RNOH port 仓库提交修复并发布新版本。
2. 在 Expo autolinking 中维护带版本范围和完整性校验的 Harmony compatibility registry。
3. 只有等待上游发布期间才允许使用正式 patch 文件；禁止无校验的源码字符串替换。

ViewShot 必须上游包含 React/Fabric tag 到 ArkUI native node ID 的转换修复，这是导出照片成功的必要条件。

验收标准：

- CLI 主流程不再包含 Screens/SVG/ViewShot 的源码字符串片段。
- 每个 port 都有明确的 JS package 版本、Harmony port 版本、RN/RNOH 版本范围。
- 缺失或不匹配时一次性列出准确安装建议。

### M9：发布、模板、CI 与文档

目标：让功能可以被其他项目消费，而不仅在 monorepo 内运行。

工作内容：

- 确定 RNOH support package 的发布归属及版本策略。
- 更新 Expo bundled native modules/version policy。
- 给 create-expo / bare-minimum / module template 增加 Harmony 选项。
- 添加 Harmony package build、API 22 emulator E2E 和 artifact 检查 CI。
- 编写 `run:harmony`、自定义 native module、port 兼容和故障排查文档。
- 生成第三方许可和发布内容检查。

验收标准：

- npm pack 内容不包含绝对路径、缓存、lock、构建目录和本机 SDK 信息。
- 从 registry 安装的 fixture 可运行，不依赖 RorkAnalysis checkout。
- CI 能从空缓存复现 HAR/HAP。

### M10：最终端到端验收与旧实现下线

验收矩阵：

| 场景                         | 必须通过                         |
| ---------------------------- | -------------------------------- |
| 无 `harmony/` 的新 Expo 项目 | prebuild、build、install、launch |
| 已生成 Host 的项目           | 增量同步且用户字段不丢失         |
| Expo Router                  | 首页和子页导航                   |
| ImagePicker                  | 选择、取消、Ability 恢复         |
| ExpoImage                    | 本地 URI 显示和布局              |
| ViewShot + MediaLibrary      | 连续两次导出成功                 |
| Haptics                      | 真实系统调用                     |
| Linking                      | initial URL 与事件               |
| Runtime reload               | 无旧 Promise/listener 回调       |
| 删除一个模块                 | 自动链接生成项被清理             |
| 缺失普通 RN port             | 构建前给出准确错误               |

全部通过后：

- 删除独立 `@rork/expo-*-harmony` 的应用安装说明。
- 将 RorkAnalysis 保留为历史原型和行为对照，不再作为新项目依赖源。
- 新项目文档只保留标准 Expo 安装和 `npx expo run:harmony`。

## 7. 建议拆分的 PR

为便于评审和回退，建议至少拆成以下 PR：

1. Harmony platform types、schema 和 ADR。
2. `expo-modules-core/harmony` Runtime。
3. `expo-modules-autolinking` Harmony implementation。
4. config-plugins Harmony base mods。
5. prebuild Harmony Host generation。
6. CLI `run:harmony`。
7. Constants/Haptics/Linking 三个无 View 模块。
8. ExpoImage Module View。
9. ImagePicker/MediaLibrary 和权限生命周期。
10. 普通 RNOH ports compatibility registry。
11. templates、CI、文档和 release gates。

每个 PR 均要求自身测试通过，不提交 `build/`、`.hvigor/`、`oh_modules/`、本机生成 lock 或 HAP。

## 8. 工作量与关键路径

在匹配版本的 RNOH 已可用、且有持续 API 22 设备环境的前提下，预计：

| 工作流                    | 预计工作量              |
| ------------------------- | ----------------------- |
| Schema + autolinking      | 2～3 周                 |
| config-plugins + prebuild | 2～3 周                 |
| CLI run:harmony           | 1～2 周                 |
| Core Runtime 官方结构迁移 | 2～3 周                 |
| 六个 Expo 模块迁移        | 2～4 周                 |
| 普通 ports 上游治理       | 2～6 周，受外部发布影响 |
| CI、模板、发布和文档      | 1～2 周                 |

部分工作可并行；整体工程量约为 8～14 周。RNOH 与 RN 0.86 的匹配版本属于外部关键路径，未解决时 SDK 57 的运行验收工期不可承诺。

## 9. 优先执行顺序

下一步不应先复制六个功能模块，而应按以下顺序开始：

1. 完成 M0 的版本/分支 ADR。
2. 在 `expo-modules-autolinking` 完成 M1 Harmony schema。
3. 迁移 Core Runtime 并保持 SDK 54 API 22 闭环。
4. 完成 autolinking、config-plugins、prebuild 和 CLI 主干。
5. 再逐个迁移功能模块。
6. 最后移除第三方源码字符串补丁并完成发布验收。

这样可以确保每个 Expo 模块都走同一条标准工具链，避免再次形成七个需要应用手工安装和维护的旁路包。
