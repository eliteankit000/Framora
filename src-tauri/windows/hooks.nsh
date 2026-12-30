; FRAMORA NSIS Installer Hooks (supported Tauri v2 installerHooks integration)
; Keeps currentUser non-admin installation while ensuring full HKCU Uninstall registration
; including QuietUninstallString and clean stale-key removal on uninstall.

!macro NSIS_HOOK_POSTINSTALL
  ; Explicitly ensure per-user 64-bit Uninstall metadata is complete for Windows Settings -> Installed Apps
  ; and silent automation tools without creating machine-wide HKLM entries.
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr SHCTX "${UNINSTKEY}" "Publisher" "${MANUFACTURER}"
  WriteRegStr SHCTX "${UNINSTKEY}" "InstallLocation" "$\"$INSTDIR$\""
  WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" "$\"$INSTDIR\uninstall.exe$\""
  WriteRegStr SHCTX "${UNINSTKEY}" "QuietUninstallString" "$\"$INSTDIR\uninstall.exe$\" /S"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; On real uninstall (never during an in-place /UPDATE upgrade), clean up legacy/current manufacturer
  ; tracking keys from HKCU\Software so no stale registration remains while user projects/SQLite stay intact
  ; under %LOCALAPPDATA%\app.framora.desktop\data\.
  ${If} $UpdateMode <> 1
    DeleteRegKey SHCTX "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty SHCTX "${MANUKEY}"
    DeleteRegKey HKCU "Software\framora\${PRODUCTNAME}"
    DeleteRegKey /ifempty HKCU "Software\framora"
  ${EndIf}
!macroend
