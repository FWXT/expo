#pragma once

#include <algorithm>
#include <mutex>
#include <string>
#include <vector>

namespace rnoh::expo {

/**
 * Native registrations owned by the Harmony implementation of Expo Modules.
 *
 * RNOH still creates the underlying ArkTS/C++ TurboModules, but the registry
 * gives the Expo runtime a platform-neutral discovery point.  Package
 * delegates register their Expo name while RNOH is assembling the package
 * graph; the JSI binder consumes the completed graph before the JS bundle is
 * evaluated.
 */
struct ExpoModuleRegistration {
  std::string name;
  std::string turboModuleName;
};

class ExpoModulesRegistry {
 public:
  static ExpoModulesRegistry& instance() {
    static ExpoModulesRegistry registry;
    return registry;
  }

  void registerModule(std::string name, std::string turboModuleName = {}) {
    if (turboModuleName.empty()) {
      turboModuleName = name;
    }
    std::lock_guard<std::mutex> lock(mutex_);
    const auto alreadyRegistered = std::find_if(
        modules_.begin(), modules_.end(), [&](const auto& module) {
          return module.name == name;
        });
    if (alreadyRegistered == modules_.end()) {
      modules_.push_back({std::move(name), std::move(turboModuleName)});
    }
  }

  std::vector<ExpoModuleRegistration> modules() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return modules_;
  }

 private:
  mutable std::mutex mutex_;
  std::vector<ExpoModuleRegistration> modules_;
};

} // namespace rnoh::expo
