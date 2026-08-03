#pragma once

#include <map>
#include <set>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include <ReactCommon/TurboModule.h>
#include <jsi/jsi.h>

#include "RNOH/ArkTSTurboModule.h"

namespace rnoh::expo {

/**
 * Descriptor-backed Expo module object. Feature modules provide their
 * ModuleDefinition from ArkTS; this HostObject only translates the descriptor
 * into JSI functions and never declares feature TurboModule metadata.
 */
class ExpoModuleHostObject final : public facebook::jsi::HostObject {
 public:
  ExpoModuleHostObject(
      std::string moduleName,
      std::shared_ptr<ArkTSTurboModule> coreModule,
      std::map<std::string, double> syncFunctions,
      std::map<std::string, double> asyncFunctions,
      std::set<std::string> events,
      facebook::jsi::Object constants)
      : moduleName_(std::move(moduleName)),
        coreModule_(std::move(coreModule)),
        syncFunctions_(std::move(syncFunctions)),
        asyncFunctions_(std::move(asyncFunctions)),
        events_(std::move(events)),
        constants_(std::move(constants)),
        nextSubscriptionId_(std::make_shared<double>(1)) {}

  facebook::jsi::Value get(
      facebook::jsi::Runtime& runtime,
      const facebook::jsi::PropNameID& name) override {
    const auto propertyName = name.utf8(runtime);
    const auto syncFunction = syncFunctions_.find(propertyName);
    if (syncFunction != syncFunctions_.end()) {
      return createFunction(runtime, propertyName, syncFunction->second, false);
    }
    const auto asyncFunction = asyncFunctions_.find(propertyName);
    if (asyncFunction != asyncFunctions_.end()) {
      return createFunction(runtime, propertyName, asyncFunction->second, true);
    }
    if (propertyName == "addListener" && !events_.empty()) {
      return createAddListener(runtime);
    }
    if (constants_.hasProperty(runtime, propertyName.c_str())) {
      return constants_.getProperty(runtime, propertyName.c_str());
    }
    return facebook::jsi::Value::undefined();
  }

  std::vector<facebook::jsi::PropNameID> getPropertyNames(
      facebook::jsi::Runtime& runtime) override {
    std::vector<facebook::jsi::PropNameID> names;
    for (const auto& entry : syncFunctions_) {
      names.push_back(facebook::jsi::PropNameID::forUtf8(runtime, entry.first));
    }
    for (const auto& entry : asyncFunctions_) {
      names.push_back(facebook::jsi::PropNameID::forUtf8(runtime, entry.first));
    }
    if (!events_.empty()) {
      names.push_back(facebook::jsi::PropNameID::forAscii(runtime, "addListener"));
    }
    auto constantNames = constants_.getPropertyNames(runtime);
    for (size_t index = 0; index < constantNames.size(runtime); ++index) {
      names.push_back(facebook::jsi::PropNameID::forUtf8(
          runtime,
          constantNames.getValueAtIndex(runtime, index).asString(runtime).utf8(runtime)));
    }
    return names;
  }

 private:
  facebook::jsi::Value createFunction(
      facebook::jsi::Runtime& runtime,
      const std::string& functionName,
      double functionId,
      bool isAsync) {
    return facebook::jsi::Function::createFromHostFunction(
        runtime,
        facebook::jsi::PropNameID::forUtf8(runtime, functionName),
        0,
        [coreModule = coreModule_, moduleName = moduleName_, functionName, functionId, isAsync](
            facebook::jsi::Runtime& runtime,
            const facebook::jsi::Value&,
            const facebook::jsi::Value* args,
            size_t count) -> facebook::jsi::Value {
          auto functionArgs = facebook::jsi::Array(runtime, count);
          for (size_t index = 0; index < count; index++) {
            validateExpoValue(
                runtime,
                args[index],
                moduleName + "." + functionName + " argument " +
                    std::to_string(index),
                0);
            functionArgs.setValueAtIndex(
                runtime, index, facebook::jsi::Value(runtime, args[index]));
          }
          facebook::jsi::Value dispatchArgs[] = {
              facebook::jsi::String::createFromUtf8(runtime, moduleName),
              facebook::jsi::Value(functionId),
              std::move(functionArgs)};
          if (!isAsync) {
            auto result = coreModule->call(runtime, "invokeSync", dispatchArgs, 3);
            validateExpoValue(
                runtime, result, moduleName + "." + functionName + " result", 0);
            return result;
          }
          auto promiseValue = coreModule->callAsync(
              runtime, "invokeAsync", dispatchArgs, 3);
          auto promise = promiseValue.asObject(runtime);
          auto thenFunction = promise.getPropertyAsFunction(runtime, "then");
          auto unwrapResult = facebook::jsi::Function::createFromHostFunction(
              runtime,
              facebook::jsi::PropNameID::forAscii(runtime, "unwrapExpoResult"),
              1,
              [moduleName, functionName](facebook::jsi::Runtime& runtime,
                 const facebook::jsi::Value&,
                 const facebook::jsi::Value* args,
                 size_t count) -> facebook::jsi::Value {
                if (count != 1 || !args[0].isObject()) {
                  throw facebook::jsi::JSError(
                      runtime, "Invalid Expo async function result");
                }
                auto result = args[0].asObject(runtime);
                auto success = result.getProperty(runtime, "success");
                if (success.isBool() && success.getBool()) {
                  auto value = result.getProperty(runtime, "value");
                  validateExpoValue(
                      runtime,
                      value,
                      moduleName + "." + functionName + " result",
                      0);
                  return value;
                }
                auto codeValue = result.getProperty(runtime, "code");
                auto messageValue = result.getProperty(runtime, "message");
                const auto code = codeValue.isString()
                    ? codeValue.asString(runtime).utf8(runtime)
                    : "ERR_EXPO_UNEXPECTED";
                const auto message = messageValue.isString()
                    ? messageValue.asString(runtime).utf8(runtime)
                    : "Expo Harmony async function failed";
                auto errorConstructor =
                    runtime.global().getPropertyAsFunction(runtime, "Error");
                auto errorObject = errorConstructor
                    .callAsConstructor(
                        runtime,
                        facebook::jsi::String::createFromUtf8(runtime, message))
                    .asObject(runtime);
                errorObject.setProperty(runtime, "code", code);
                throw facebook::jsi::JSError(
                    runtime, facebook::jsi::Value(std::move(errorObject)));
              });
          return thenFunction.callWithThis(
              runtime, promise, std::move(unwrapResult));
        });
  }

  facebook::jsi::Value createAddListener(facebook::jsi::Runtime& runtime) {
    return facebook::jsi::Function::createFromHostFunction(
        runtime,
        facebook::jsi::PropNameID::forAscii(runtime, "addListener"),
        2,
        [coreModule = coreModule_, moduleName = moduleName_, events = events_,
         nextSubscriptionId = nextSubscriptionId_](
            facebook::jsi::Runtime& runtime,
            const facebook::jsi::Value&,
            const facebook::jsi::Value* args,
            size_t count) -> facebook::jsi::Value {
          if (count != 2 || !args[0].isString() ||
              !args[1].isObject() || !args[1].asObject(runtime).isFunction(runtime)) {
            throw facebook::jsi::JSError(
                runtime, moduleName + ".addListener received invalid arguments");
          }
          const auto eventName = args[0].asString(runtime).utf8(runtime);
          if (events.count(eventName) == 0) {
            throw facebook::jsi::JSError(
                runtime, "Unknown " + moduleName + " event: " + eventName);
          }
          const auto subscriptionId = (*nextSubscriptionId)++;
          facebook::jsi::Value listenerArgs[] = {
              facebook::jsi::String::createFromUtf8(runtime, moduleName),
              facebook::jsi::String::createFromUtf8(runtime, eventName),
              facebook::jsi::Value(static_cast<double>(subscriptionId)),
              facebook::jsi::Value(runtime, args[1])};
          coreModule->call(runtime, "addModuleListener", listenerArgs, 4);
          auto subscription = facebook::jsi::Object(runtime);
          auto remove = facebook::jsi::Function::createFromHostFunction(
              runtime,
              facebook::jsi::PropNameID::forAscii(runtime, "remove"),
              0,
              [coreModule, moduleName, eventName, subscriptionId](facebook::jsi::Runtime& runtime,
                           const facebook::jsi::Value&,
                           const facebook::jsi::Value*,
                           size_t) -> facebook::jsi::Value {
                facebook::jsi::Value removeArgs[] = {
                    facebook::jsi::String::createFromUtf8(runtime, moduleName),
                    facebook::jsi::String::createFromUtf8(runtime, eventName),
                    facebook::jsi::Value(static_cast<double>(subscriptionId))};
                return coreModule->call(
                    runtime, "removeModuleListener", removeArgs, 3);
              });
          subscription.setProperty(runtime, "remove", std::move(remove));
          return subscription;
        });
  }

  static void validateExpoValue(
      facebook::jsi::Runtime& runtime,
      const facebook::jsi::Value& value,
      const std::string& path,
      size_t depth) {
    if (depth > 64) {
      throw facebook::jsi::JSError(
          runtime, "Expo value nesting is too deep at " + path);
    }
    if (value.isUndefined() || value.isNull() || value.isBool() ||
        value.isNumber() || value.isString()) {
      return;
    }
    if (!value.isObject()) {
      throw facebook::jsi::JSError(
          runtime, "Unsupported Expo value at " + path);
    }

    auto object = value.asObject(runtime);
    if (object.isFunction(runtime)) {
      throw facebook::jsi::JSError(
          runtime, "Functions are not supported Expo values at " + path);
    }
    if (object.isArray(runtime)) {
      auto array = object.asArray(runtime);
      for (size_t index = 0; index < array.length(runtime); index++) {
        auto item = array.getValueAtIndex(runtime, index);
        validateExpoValue(
            runtime,
            item,
            path + "[" + std::to_string(index) + "]",
            depth + 1);
      }
      return;
    }

    auto propertyNames = object.getPropertyNames(runtime);
    for (size_t index = 0; index < propertyNames.length(runtime); index++) {
      auto propertyName = propertyNames
          .getValueAtIndex(runtime, index)
          .asString(runtime)
          .utf8(runtime);
      auto propertyValue = object.getProperty(runtime, propertyName.c_str());
      validateExpoValue(
          runtime,
          propertyValue,
          path + "." + propertyName,
          depth + 1);
    }
  }

  std::string moduleName_;
  std::shared_ptr<ArkTSTurboModule> coreModule_;
  std::map<std::string, double> syncFunctions_;
  std::map<std::string, double> asyncFunctions_;
  std::set<std::string> events_;
  facebook::jsi::Object constants_;
  std::shared_ptr<double> nextSubscriptionId_;
};

} // namespace rnoh::expo
