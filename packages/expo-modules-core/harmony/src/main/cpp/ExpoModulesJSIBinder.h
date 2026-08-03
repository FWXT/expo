#pragma once

#include <algorithm>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <vector>

#include "ExpoModuleHostObject.h"
#include "ExpoModulesRegistry.h"
#include "RNOH/ArkTSTurboModule.h"
#include "RNOH/GlobalJSIBinder.h"
#include "RNOH/TurboModuleProvider.h"
#include <ReactCommon/TurboModuleWithJSIBindings.h>
#include <glog/logging.h>

namespace rnoh::expo {

/**
 * Installs the Harmony Expo Modules Runtime into JSI.
 *
 * Expo's requireNativeModule() deliberately checks globalThis.expo.modules
 * before NativeModulesProxy and TurboModuleRegistry. Route 3 feature packages
 * are ordinary ArkTS Modules and dispatch through the Core-only bootstrap
 * adapter; they have no feature TurboModule registration or ARK_* metadata.
 */
class ExpoModulesJSIBinder final : public GlobalJSIBinder {
 public:
  explicit ExpoModulesJSIBinder(GlobalJSIBinder::Context ctx)
      : GlobalJSIBinder(ctx) {}

  void createBindings(
      facebook::jsi::Runtime& runtime,
      std::shared_ptr<TurboModuleProvider> provider) override {
    auto expo = getOrCreateObject(runtime, "expo");
    auto modules = getOrCreateObject(runtime, expo, "modules");
    auto registrations = ExpoModulesRegistry::instance().modules();

    // Publish the complete SDK bootstrap surface before obtaining the ArkTS
    // Core adapter. RNOH can re-enter JS while creating that adapter, so Expo
    // SDK modules may evaluate during the call below.
    installSdkBaseClasses(runtime, expo);
    installSdkCompatibilityModules(runtime, modules);
    expo.setProperty(runtime, "modules", modules);
    runtime.global().setProperty(runtime, "expo", expo);

    const auto runtimeModuleNames =
        installExpoRuntimeModules(runtime, modules, provider);
    const bool m1TestModuleInstalled = std::find(
        runtimeModuleNames.begin(),
        runtimeModuleNames.end(),
        "HarmonyTestModule") != runtimeModuleNames.end();
    auto moduleNames = facebook::jsi::Array(
        runtime, registrations.size() + runtimeModuleNames.size());
    expo.setProperty(runtime, "modules", modules);
    installViewConfig(runtime, expo, provider);
    expo.setProperty(runtime, "__harmonyBridgeCheckpoint", true);
    expo.setProperty(runtime, "__harmonyM1TestModule", m1TestModuleInstalled);
    runtime.global().setProperty(runtime, "expo", expo);

    size_t index = 0;
    for (const auto& registration : registrations) {
      moduleNames.setValueAtIndex(
          runtime, index++, facebook::jsi::String::createFromUtf8(
                        runtime, registration.name));

      auto turboModule = provider->getTurboModule(registration.turboModuleName);
      if (!turboModule) {
        continue;
      }

      // Keep the same method/event binding behavior as RNOH's TurboModule
      // proxy, but expose the object directly under Expo's JSI registry.
      facebook::react::TurboModuleWithJSIBindings::installJSIBindings(
          turboModule, runtime);

      // Use the same prototype shape as React Native's TurboModuleBinding:
      // Expo constants become own properties while native methods/events stay
      // on the TurboModule HostObject prototype.
      auto moduleObject = facebook::jsi::Object(runtime);
      auto hostObject = facebook::jsi::Object::createFromHostObject(
          runtime, std::move(turboModule));
      moduleObject.setProperty(runtime, "__proto__", std::move(hostObject));
      copyConstants(runtime, moduleObject);
      modules.setProperty(
          runtime,
          facebook::jsi::String::createFromUtf8(runtime, registration.name),
          std::move(moduleObject));
    }

    for (const auto& runtimeModuleName : runtimeModuleNames) {
      moduleNames.setValueAtIndex(
          runtime,
          index++,
          facebook::jsi::String::createFromUtf8(runtime, runtimeModuleName));
    }

    expo.setProperty(runtime, "modules", std::move(modules));
    expo.setProperty(runtime, "__moduleNames", std::move(moduleNames));
    runtime.global().setProperty(runtime, "expo", std::move(expo));
    LOG(INFO) << "ExpoModulesJSIBinder installed bridge with "
              << registrations.size()
              << " legacy modules; M1 HarmonyTestModule="
              << (m1TestModuleInstalled ? "ready" : "failed");
  }

 private:
  static facebook::jsi::Function createSdkBaseClass(
      facebook::jsi::Runtime& runtime,
      const char* className) {
    auto constructor = facebook::jsi::Function::createFromHostFunction(
        runtime,
        facebook::jsi::PropNameID::forAscii(runtime, className),
        0,
        [](facebook::jsi::Runtime& runtime,
           const facebook::jsi::Value& thisValue,
           const facebook::jsi::Value*,
           size_t) -> facebook::jsi::Value {
          return thisValue.isObject()
              ? facebook::jsi::Value(runtime, thisValue)
              : facebook::jsi::Object(runtime);
        });
    // JSI HostFunctions are callable but do not receive a JavaScript function
    // prototype automatically. Expo SDK classes extend these constructors.
    auto prototype = facebook::jsi::Object(runtime);
    constructor.setProperty(runtime, "prototype", prototype);
    prototype.setProperty(
        runtime,
        "addListener",
        facebook::jsi::Function::createFromHostFunction(
            runtime,
            facebook::jsi::PropNameID::forAscii(runtime, "addListener"),
            2,
            [](facebook::jsi::Runtime& runtime,
               const facebook::jsi::Value&,
               const facebook::jsi::Value*,
               size_t) -> facebook::jsi::Value {
              auto subscription = facebook::jsi::Object(runtime);
              subscription.setProperty(
                  runtime,
                  "remove",
                  facebook::jsi::Function::createFromHostFunction(
                      runtime,
                      facebook::jsi::PropNameID::forAscii(runtime, "remove"),
                      0,
                      [](facebook::jsi::Runtime&,
                         const facebook::jsi::Value&,
                         const facebook::jsi::Value*,
                         size_t) -> facebook::jsi::Value {
                        return facebook::jsi::Value::undefined();
                      }));
              return subscription;
            }));
    for (const auto* methodName : {"removeListener", "removeAllListeners", "emit"}) {
      prototype.setProperty(
          runtime,
          methodName,
          facebook::jsi::Function::createFromHostFunction(
              runtime,
              facebook::jsi::PropNameID::forAscii(runtime, methodName),
              0,
              [](facebook::jsi::Runtime&,
                 const facebook::jsi::Value&,
                 const facebook::jsi::Value*,
                 size_t) -> facebook::jsi::Value {
                return facebook::jsi::Value::undefined();
              }));
    }
    prototype.setProperty(
        runtime,
        "listenerCount",
        facebook::jsi::Function::createFromHostFunction(
            runtime,
            facebook::jsi::PropNameID::forAscii(runtime, "listenerCount"),
            1,
            [](facebook::jsi::Runtime&,
               const facebook::jsi::Value&,
               const facebook::jsi::Value*,
               size_t) -> facebook::jsi::Value { return 0; }));
    return constructor;
  }

  static void installSdkBaseClasses(
      facebook::jsi::Runtime& runtime,
      facebook::jsi::Object& expo) {
    // Expo SDK evaluates these class bindings before it resolves an individual
    // feature module. Core owns them as part of the Route 3 JSI bootstrap;
    // feature packages remain descriptor-driven ordinary ArkTS Modules.
    for (const auto* className : {"EventEmitter", "NativeModule", "SharedObject", "SharedRef"}) {
      expo.setProperty(runtime, className, createSdkBaseClass(runtime, className));
    }
  }

  static void installSdkCompatibilityModules(
      facebook::jsi::Runtime& runtime,
      facebook::jsi::Object& modules) {
    // SDK 54 still evaluates NativeModulesProxy while loading expo-modules-core.
    // Keep its deprecated metadata surface in Core; no feature function is
    // dispatched through this object.
    auto proxy = facebook::jsi::Object(runtime);
    proxy.setProperty(runtime, "modulesConstants", facebook::jsi::Object(runtime));
    proxy.setProperty(runtime, "exportedMethods", facebook::jsi::Object(runtime));
    modules.setProperty(runtime, "NativeModulesProxy", std::move(proxy));
  }

  static std::vector<std::string> installExpoRuntimeModules(
      facebook::jsi::Runtime& runtime,
      facebook::jsi::Object& modules,
      const std::shared_ptr<TurboModuleProvider>& provider) {
    auto coreModule = std::dynamic_pointer_cast<ArkTSTurboModule>(
        provider->getTurboModule("ExpoModulesCore"));
    if (!coreModule) {
      LOG(ERROR) << "M1 spike couldn't obtain the Core bootstrap adapter";
      return {};
    }

    auto namesValue = coreModule->call(
        runtime, "getRuntimeModuleNames", nullptr, 0);
    if (!namesValue.isObject() || !namesValue.asObject(runtime).isArray(runtime)) {
      throw facebook::jsi::JSError(
          runtime, "Expo Core returned invalid runtime module names");
    }
    auto namesArray = std::move(namesValue).asObject(runtime).asArray(runtime);
    std::vector<std::string> installedNames;
    for (size_t index = 0; index < namesArray.length(runtime); index++) {
      auto nameValue = namesArray.getValueAtIndex(runtime, index);
      if (!nameValue.isString()) {
        throw facebook::jsi::JSError(
            runtime, "Expo Core returned a non-string runtime module name");
      }
      auto requestedName = nameValue.asString(runtime).utf8(runtime);
      facebook::jsi::Value descriptorArgs[] = {
          facebook::jsi::String::createFromUtf8(runtime, requestedName)};
      auto descriptor = coreModule
          ->call(runtime, "getModuleDescriptor", descriptorArgs, 1)
          .asObject(runtime);
      auto moduleName = descriptor
          .getProperty(runtime, "name")
          .asString(runtime)
          .utf8(runtime);
      auto hostObject = facebook::jsi::Object::createFromHostObject(
          runtime,
          std::make_shared<ExpoModuleHostObject>(
              moduleName,
              coreModule,
              readFunctionMap(runtime, descriptor, false),
              readFunctionMap(runtime, descriptor, true),
              readStringSet(runtime, descriptor, "events"),
              readObject(runtime, descriptor, "constants")));
      modules.setProperty(runtime, moduleName.c_str(), std::move(hostObject));
      installedNames.push_back(std::move(moduleName));
    }
    return installedNames;
  }

  static void installViewConfig(
      facebook::jsi::Runtime& runtime,
      facebook::jsi::Object& expo,
      const std::shared_ptr<TurboModuleProvider>& provider) {
    auto coreModule = std::dynamic_pointer_cast<ArkTSTurboModule>(
        provider->getTurboModule("ExpoModulesCore"));
    if (!coreModule) {
      throw facebook::jsi::JSError(runtime, "Expo Core view registry is unavailable");
    }
    expo.setProperty(
        runtime,
        "getViewConfig",
        facebook::jsi::Function::createFromHostFunction(
            runtime,
            facebook::jsi::PropNameID::forAscii(runtime, "getViewConfig"),
            2,
            [coreModule](
                facebook::jsi::Runtime& rt,
                const facebook::jsi::Value&,
                const facebook::jsi::Value* args,
                size_t count) -> facebook::jsi::Value {
              if (count < 1 || !args[0].isString()) {
                throw facebook::jsi::JSError(rt, "getViewConfig requires a module name");
              }
              facebook::jsi::Value callArgs[] = {
                  facebook::jsi::Value(rt, args[0]),
                  count > 1 ? facebook::jsi::Value(rt, args[1])
                            : facebook::jsi::Value::undefined()};
              return coreModule->call(rt, "getViewConfig", callArgs, 2);
            }));
  }

  static std::map<std::string, double> readFunctionMap(
      facebook::jsi::Runtime& runtime,
      const facebook::jsi::Object& descriptor,
      bool isAsync) {
    auto value = descriptor.getProperty(runtime, "functions");
    if (!value.isObject() || !value.asObject(runtime).isArray(runtime)) {
      throw facebook::jsi::JSError(
          runtime, "Invalid Expo module descriptor field: functions");
    }
    auto array = std::move(value).asObject(runtime).asArray(runtime);
    std::map<std::string, double> result;
    for (size_t index = 0; index < array.length(runtime); index++) {
      auto item = array.getValueAtIndex(runtime, index);
      if (!item.isObject()) {
        throw facebook::jsi::JSError(
            runtime, "Invalid Expo module function descriptor");
      }
      auto function = item.asObject(runtime);
      auto name = function.getProperty(runtime, "name");
      auto functionId = function.getProperty(runtime, "functionId");
      auto asyncFlag = function.getProperty(runtime, "isAsync");
      if (!name.isString() || !functionId.isNumber() || !asyncFlag.isBool()) {
        throw facebook::jsi::JSError(
            runtime, "Incomplete Expo module function descriptor");
      }
      if (asyncFlag.getBool() == isAsync) {
        result.emplace(
            name.asString(runtime).utf8(runtime), functionId.asNumber());
      }
    }
    return result;
  }

  static std::set<std::string> readStringSet(
      facebook::jsi::Runtime& runtime,
      const facebook::jsi::Object& descriptor,
      const char* propertyName) {
    auto value = descriptor.getProperty(runtime, propertyName);
    if (!value.isObject() || !value.asObject(runtime).isArray(runtime)) {
      throw facebook::jsi::JSError(
          runtime, std::string("Invalid Expo module descriptor field: ") + propertyName);
    }
    auto array = std::move(value).asObject(runtime).asArray(runtime);
    std::set<std::string> result;
    for (size_t index = 0; index < array.length(runtime); index++) {
      auto item = array.getValueAtIndex(runtime, index);
      if (!item.isString()) {
        throw facebook::jsi::JSError(
            runtime, std::string("Invalid Expo module descriptor item: ") + propertyName);
      }
      result.insert(item.asString(runtime).utf8(runtime));
    }
    return result;
  }

  static facebook::jsi::Object readObject(
      facebook::jsi::Runtime& runtime,
      const facebook::jsi::Object& descriptor,
      const char* propertyName) {
    auto value = descriptor.getProperty(runtime, propertyName);
    if (!value.isObject() || value.asObject(runtime).isArray(runtime) ||
        value.asObject(runtime).isFunction(runtime)) {
      throw facebook::jsi::JSError(
          runtime, std::string("Invalid Expo module descriptor field: ") + propertyName);
    }
    return value.asObject(runtime);
  }

  static facebook::jsi::Object getOrCreateObject(
      facebook::jsi::Runtime& runtime,
      const char* globalName) {
    auto global = runtime.global();
    if (global.hasProperty(runtime, globalName)) {
      auto value = global.getProperty(runtime, globalName);
      if (value.isObject()) {
        return value.asObject(runtime);
      }
    }
    return facebook::jsi::Object(runtime);
  }

  static facebook::jsi::Object getOrCreateObject(
      facebook::jsi::Runtime& runtime,
      const facebook::jsi::Object& parent,
      const char* propertyName) {
    if (parent.hasProperty(runtime, propertyName)) {
      auto value = parent.getProperty(runtime, propertyName);
      if (value.isObject()) {
        return value.asObject(runtime);
      }
    }
    return facebook::jsi::Object(runtime);
  }

  static void copyConstants(
      facebook::jsi::Runtime& runtime,
      const facebook::jsi::Object& moduleObject) {
    auto getConstants = moduleObject.getProperty(runtime, "getConstants");
    if (!getConstants.isObject() || !getConstants.asObject(runtime).isFunction(runtime)) {
      return;
    }
    auto constants = getConstants.asObject(runtime).asFunction(runtime).call(runtime);
    if (!constants.isObject()) {
      return;
    }
    auto constantsObject = constants.asObject(runtime);
    auto propertyNames = constantsObject.getPropertyNames(runtime);
    for (size_t index = 0; index < propertyNames.size(runtime); ++index) {
      auto name = propertyNames.getValueAtIndex(runtime, index);
      auto value = constantsObject.getProperty(runtime, name);
      moduleObject.setProperty(runtime, name, std::move(value));
    }
  }
};

} // namespace rnoh::expo
