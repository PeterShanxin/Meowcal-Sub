# Check & Repair on Honor ARM64

Both captures use the Honor laptop’s built-in screen on Windows 26H2 (26300.10075). The Before view uses the main-branch UI at `95cdf99` in the native test host. The After view uses the updated desktop app, Windows OCR and Core 0.2.6. All test assets and settings are isolated from the user’s profile.

| Previous Settings | After skipping the acceleration offer |
| --- | --- |
| ![Previous engine repair entry](before.png) | ![Check results with the optional 108 MiB acceleration installation button](after.png) |

An eligible device keeps the installation button after the one-time offer is dismissed. The initial check works offline with local files. Clicking the button starts the existing component download, calibrates Automatic, and rechecks the installation.

![Native installation from the repair result, including measured download progress, calibration and successful verification](install-acceleration.gif)

| During the check | After a refused download |
| --- | --- |
| ![Model checksum progress and concurrent text recognition](checking.png) | ![Failed download with the other component results still available](offline.png) |

## Device results

| Scenario | Observed result |
| --- | --- |
| Existing installation | Local files, Windows OCR and a real translation sample passed. |
| Missing configured translation model | Home opened Check & Repair directly. The first pass requested consent to download. Refusing the network connection affected only translation. |
| Same-size damaged runtime DLL | Verified local runtime files restored the DLL offline. |
| Restored translation | The Settings sample test passed after the original model was available again. |
| Optional acceleration previously skipped | Core reported `offer: false` and `canDownload: true`. The dialog displayed **Install acceleration (108 MiB)**. A refused transfer preserved the button and other results. Online installation reported actual transfer progress, three calibration trials and a healthy result on the automatic recheck. |
| Healthy acceleration | Rechecking a verified installation did not start another calibration or download. |

The driver used the app’s native claim and skip operations to reproduce a returning user who had dismissed the offer. Installation, repair, retries and the sample test were exercised through the visible app controls. Offline and connection failure used a proxy scoped to the test process. Sub 1’s saved settings matched before and after. The Windows language-pack installation prompt was exercised in a browser test with a substituted installation call.
