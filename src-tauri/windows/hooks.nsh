; Tauri skips the previous NSIS uninstaller for in-app updates.
; These exact resources/ filenames come from both official v0.12.2 NSIS bundles.
; Root runtime DLLs, resources/core, and user data are not part of this migration.
Var MeowcalReplaceLegacyOverlay

; Whether Core's program can be replaced, tried every 250 ms up to `tries`
; times. Leaves 1 in $R9 once it can, and 0 when it is still in use.
!macro MEOWCAL_WAIT_FOR_CORE tries
  StrCpy $R9 0
  ${For} $R8 1 ${tries}
    ClearErrors
    FileOpen $R7 "$INSTDIR\resources\core\meowcal-core.exe" a
    ${IfNot} ${Errors}
      FileClose $R7
      StrCpy $R9 1
      ${ExitFor}
    ${EndIf}
    Sleep 250
  ${Next}
  ClearErrors
!macroend

; Tauri closes the app before it copies files, but not Core. A Core still
; running or just ending keeps its file in use, and a silent installer skips
; such a file and reports success, which leaves the old Core beside the new
; app. Core is therefore free before the first file is written, or the
; installed version stays as it was.
!macro MEOWCAL_RELEASE_CORE
  ${If} ${FileExists} "$INSTDIR\resources\core\meowcal-core.exe"
    !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    Push $R7
    Push $R8
    Push $R9
    SetFileAttributes "$INSTDIR\resources\core\meowcal-core.exe" NORMAL
    ; Core ends by itself once the app is gone.
    !insertmacro MEOWCAL_WAIT_FOR_CORE 12
    ${If} $R9 = 0
      !insertmacro CheckIfAppIsRunning "$INSTDIR\resources\core\meowcal-core.exe" "${PRODUCTNAME}"
      !insertmacro MEOWCAL_WAIT_FOR_CORE 40
    ${EndIf}
    ${If} $R9 = 0
      SetErrorLevel 2
      Abort "$FailedToKillAppMessage"
    ${EndIf}
    Pop $R9
    Pop $R8
    Pop $R7
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro MEOWCAL_RELEASE_CORE
  StrCpy $MeowcalReplaceLegacyOverlay 0
  ${If} ${FileExists} "$INSTDIR\meowcal-sub.exe"
  ${AndIf} ${FileExists} "$INSTDIR\resources\OverlayHost.exe"
    StrCpy $MeowcalReplaceLegacyOverlay 1
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $MeowcalReplaceLegacyOverlay = 1
  ${AndIf} ${FileExists} "$INSTDIR\resources\OverlayHost.exe"
    ; Do not prune from a redirected install or resource directory.
    Push $8
    Push $9
    System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i .r8'
    System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\resources") i .r9'
    IntOp $8 $8 | $9
    IntOp $8 $8 & 0x400
    ${If} $8 = 0
      !insertmacro MEOWCAL_DELETE_RETIRED_WINUI_RESOURCES
    ${EndIf}
    Pop $9
    Pop $8
  ${EndIf}
!macroend

!macro MEOWCAL_DELETE_RETIRED_WINUI_RESOURCES
  ClearErrors
  Delete "$INSTDIR\resources\CommunityToolkit.Common.dll"
  Delete "$INSTDIR\resources\CommunityToolkit.WinUI.Controls.Primitives.dll"
  Delete "$INSTDIR\resources\CommunityToolkit.WinUI.Extensions.dll"
  Delete "$INSTDIR\resources\CoreMessagingXP.dll"
  Delete "$INSTDIR\resources\DWriteCore.dll"
  Delete "$INSTDIR\resources\DwmSceneI.dll"
  Delete "$INSTDIR\resources\MRM.dll"
  Delete "$INSTDIR\resources\Microsoft.DirectManipulation.dll"
  Delete "$INSTDIR\resources\Microsoft.Graphics.Display.dll"
  Delete "$INSTDIR\resources\Microsoft.InputStateManager.dll"
  Delete "$INSTDIR\resources\Microsoft.InteractiveExperiences.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Internal.FrameworkUdk.dll"
  Delete "$INSTDIR\resources\Microsoft.UI.Composition.OSSupport.dll"
  Delete "$INSTDIR\resources\Microsoft.UI.Input.dll"
  Delete "$INSTDIR\resources\Microsoft.UI.Windowing.Core.dll"
  Delete "$INSTDIR\resources\Microsoft.UI.Windowing.dll"
  Delete "$INSTDIR\resources\Microsoft.UI.Xaml.Controls.dll"
  Delete "$INSTDIR\resources\Microsoft.UI.Xaml.Controls.pri"
  Delete "$INSTDIR\resources\Microsoft.UI.Xaml.Internal.dll"
  Delete "$INSTDIR\resources\Microsoft.UI.Xaml.Phone.dll"
  Delete "$INSTDIR\resources\Microsoft.UI.dll"
  Delete "$INSTDIR\resources\Microsoft.UI.pri"
  Delete "$INSTDIR\resources\Microsoft.Web.WebView2.Core.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\resources\Microsoft.WinUI.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.AppLifecycle.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.AppNotifications.Builder.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.AppNotifications.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.ApplicationModel.DynamicDependency.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.ApplicationModel.Resources.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.ApplicationModel.Resources.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.ApplicationModel.WindowsAppRuntime.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.Management.Deployment.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.PushNotifications.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.SDK.NET.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.Security.AccessControl.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.Storage.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.System.Power.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.System.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.Widgets.Projection.dll"
  Delete "$INSTDIR\resources\Microsoft.Windows.Widgets.dll"
  Delete "$INSTDIR\resources\Microsoft.WindowsAppRuntime.Bootstrap.Net.dll"
  Delete "$INSTDIR\resources\Microsoft.WindowsAppRuntime.Bootstrap.dll"
  Delete "$INSTDIR\resources\Microsoft.WindowsAppRuntime.Insights.Resource.dll"
  Delete "$INSTDIR\resources\Microsoft.WindowsAppRuntime.dll"
  Delete "$INSTDIR\resources\Microsoft.ui.xaml.dll"
  Delete "$INSTDIR\resources\Microsoft.ui.xaml.resources.19h1.dll"
  Delete "$INSTDIR\resources\Microsoft.ui.xaml.resources.common.dll"
  Delete "$INSTDIR\resources\OverlayHost.dll"
  Delete "$INSTDIR\resources\PushNotificationsLongRunningTask.ProxyStub.dll"
  Delete "$INSTDIR\resources\WebView2Loader.dll"
  Delete "$INSTDIR\resources\WinRT.Runtime.dll"
  Delete "$INSTDIR\resources\WinUIEdit.dll"
  Delete "$INSTDIR\resources\WindowsAppRuntime.DeploymentExtensions.OneCore.dll"
  Delete "$INSTDIR\resources\WindowsAppSdk.AppxDeploymentExtensions.Desktop-EventLog-Instrumentation.dll"
  Delete "$INSTDIR\resources\WindowsAppSdk.AppxDeploymentExtensions.Desktop.dll"
  Delete "$INSTDIR\resources\dcompi.dll"
  Delete "$INSTDIR\resources\dwmcorei.dll"
  Delete "$INSTDIR\resources\marshal.dll"
  Delete "$INSTDIR\resources\resources.pri"
  Delete "$INSTDIR\resources\wuceffectsi.dll"
  ; Retain the marker if a locked file needs another update pass.
  ${IfNot} ${Errors}
    Delete "$INSTDIR\resources\OverlayHost.exe"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\resources\OverlayHost.exe"
    DetailPrint "Some retired WinUI resources could not be removed."
  ${EndIf}
  ClearErrors
!macroend

!macro MEOWCAL_RETRY_APP_DATA_CLEANUP dataDir
  Push $R8
  ${For} $R8 1 4
    ${IfNot} ${FileExists} "${dataDir}\*.*"
      ${ExitFor}
    ${EndIf}
    Sleep 250
    RmDir /r "${dataDir}"
  ${Next}
  Pop $R8
!macroend

; Meowcal Core keeps the translation engine outside this app's identifier
; folders, so "Delete the application data" does not reach it on its own.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    RmDir /r "$LOCALAPPDATA\Meowcal\Core\sub1\production"
    !insertmacro MEOWCAL_RETRY_APP_DATA_CLEANUP "$LOCALAPPDATA\Meowcal\Core\sub1\production"
    RmDir "$LOCALAPPDATA\Meowcal\Core\sub1"
    ; Core releases before the per-app level stored every app's engine here.
    ; Meowcal Sub 2 may still run from it, so keep it once that app has run.
    ${IfNot} ${FileExists} "$APPDATA\com.meowcal.sub2\*.*"
    ${AndIfNot} ${FileExists} "$LOCALAPPDATA\com.meowcal.sub2\*.*"
    ${AndIfNot} ${FileExists} "$APPDATA\meowcal-sub-2\*.*"
      RmDir /r "$LOCALAPPDATA\Meowcal\Core\production"
    ${EndIf}
    RmDir "$LOCALAPPDATA\Meowcal\Core"
    RmDir "$LOCALAPPDATA\Meowcal"
    ; Tauri's first cleanup pass can miss files with open handles.
    !insertmacro MEOWCAL_RETRY_APP_DATA_CLEANUP "$APPDATA\${BUNDLEID}"
    !insertmacro MEOWCAL_RETRY_APP_DATA_CLEANUP "$LOCALAPPDATA\${BUNDLEID}"
  ${EndIf}
!macroend
