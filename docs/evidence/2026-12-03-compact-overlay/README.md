# Native translation control comparison

These are unscaled crops of the same 1280 × 800 Windows 11 x64 guest running on the NUC. The guest view and capture region were the same for both builds.

- Before: baseline `49849b2`; after: compact pill `dea5902`.
- In the compact build, the synthetic source line translated live, hovering showed the controls, Subtitle Style opened, and Exit Translation returned to Home.
- The renderer measured 103 × 48 → 87 × 42 CSS pixels, with both button targets kept at 32 × 32.
