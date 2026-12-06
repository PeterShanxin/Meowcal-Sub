# Meowcal Core v0.2.5

Windows x64 and ARM64 · Core API 1

Automatic now tests short translations on this PC and remembers which available backend worked best. Programs using this Core release can check CPU, GPU and, on supported Windows on Snapdragon devices, the optional Hexagon NPU worker. Compatibility continues to use CPU translation.

- Setup can reuse an existing verified HY-MT1.5 1.8B Q4_K_M model. The optional accelerator uses the same GGUF.
- An eligible existing user can download acceleration at first Start or skip and translate immediately. Settings also offers download and recalibration. A failed optional download leaves the existing engine available.
- A valid calibration survives restart. Changes to the runtime, detected hardware or accelerator files can trigger a new check. The translation worker remains isolated and can fall back if acceleration fails.

This standalone release is consumed by each app through its reviewed dependency lock. Users receive the change with an app build that includes Core 0.2.5. Verify the ZIP for your architecture against its accompanying `.sha256` file.

## 中文

Automatic 会用短句在本机试译，记住表现合适的后端。可选路径包括 CPU、GPU，以及受支持的骁龙 Windows 设备上的 Hexagon NPU。Compatibility 继续使用 CPU 翻译。

- 首次设置会复用通过校验的 HY-MT 模型。可选加速组件也使用同一份 GGUF。
- 符合条件的老用户首次开始翻译时，可下载加速组件，也可跳过并立即翻译。设置中仍可下载或重新校准。可选下载失败后，现有引擎仍可用于翻译。
- 重启可复用校准结果。运行时、检测到的硬件或加速组件发生变化后，Core 会重新判断是否需要校准。加速异常时，独立翻译进程可以回退。

两代妙影分别锁定 Core 版本。安装包含 Core 0.2.5 的应用版本后即可使用这些功能。手动下载 Core 时，请使用同架构的 `.sha256` 文件校验 ZIP。
