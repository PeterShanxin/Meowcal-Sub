# Meowcal Core 0.3.6

## Performance

- On Windows x64, the primary CPU worker spends less CPU time waiting between requests (`KMP_BLOCKTIME=20`). Explicit OpenMP settings are left alone (#610).
- On Windows x64 and ARM64, Core checks CPU readiness every 125 ms between one and three seconds after start, so the first translation can begin sooner (#610).
- On Windows x64 with more than one core, Core reads the model while it verifies the runtime. It rejects an incomplete runtime before reading the model and stops the model read if verification fails. Startup still requires both checks to pass (#610).
- On Windows ARM64, the primary CPU and NPU workers bound historical prompt states to 48 MiB. Explicit launch arguments take precedence (#610).

## Fixes

- A Snapdragon PC that already has the optional NPU runtime from an earlier Core version no longer sees the acceleration download offered again after an update. The next start adopts that copy offline (#612).
