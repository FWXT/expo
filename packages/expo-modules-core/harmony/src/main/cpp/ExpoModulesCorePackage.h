#pragma once
#include "RNOH/ArkTSTurboModule.h"
#include "RNOH/Package.h"
#include "ExpoModulesJSIBinder.h"
namespace rnoh {

class ExpoModulesCoreTurboModule : public ArkTSTurboModule {
 public:
  ExpoModulesCoreTurboModule(Context ctx, const std::string& name) : ArkTSTurboModule(ctx, name) {
    // The bootstrap adapter's dispatcher is an internal Core ABI. It is not a
    // feature module registration; declaring it here only lets RNOH expose the
    // ArkTS method to the adapter's JSI HostFunction.
    methodMap_ = {
        ARK_METHOD_METADATA(installModules, 0),
        ARK_METHOD_METADATA(invokeSync, 3),
        ARK_ASYNC_METHOD_METADATA(invokeAsync, 3),
        ARK_METHOD_METADATA(addModuleListener, 4),
        ARK_METHOD_METADATA(removeModuleListener, 3),
        ARK_METHOD_METADATA(getRuntimeModuleNames, 0),
        ARK_METHOD_METADATA(getModuleDescriptor, 1),
        ARK_METHOD_METADATA(getViewConfig, 2),
    };
  }
};

class ExpoViewMetadataTurboModule : public ArkTSTurboModule {
 public:
  ExpoViewMetadataTurboModule(Context ctx, const std::string& name) : ArkTSTurboModule(ctx, name) {
    methodMap_ = {
        ARK_METHOD_METADATA(getConstants, 0),
        ARK_ASYNC_METHOD_METADATA(callMethod, 3),
    };
  }
};

class ExpoModulesCorePackage : public Package {
 public:
  explicit ExpoModulesCorePackage(Context ctx) : Package(ctx) {}

  GlobalJSIBinders createGlobalJSIBinders(
      const GlobalJSIBinder::Context& ctx) override {
    return {std::make_shared<expo::ExpoModulesJSIBinder>(ctx)};
  }

  std::unique_ptr<TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override {
    class Delegate final : public TurboModuleFactoryDelegate {
     public:
      SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
        if (name == "ExpoModulesCore") return std::make_shared<ExpoModulesCoreTurboModule>(ctx, name);
        if (name == "NativeUnimoduleProxy") return std::make_shared<ExpoViewMetadataTurboModule>(ctx, name);
        return nullptr;
      }
    };
    return std::make_unique<Delegate>();
  }
};
}
