; ============================================================================
; build/installer.nsh — GlozaNet Windows default-browser registration.
;
; electron-builder's NSIS template (`nsis.include` in package.json) includes
; this file and calls the macros below at the right points in the generated
; installer/uninstaller. Nothing else about the installer is touched — the
; existing oneClick/perMachine/allowElevation/shortcut options in
; package.json's build.nsis block are unchanged.
;
; WHY THIS EXISTS (see the Windows sections of the task brief this answers):
; Electron's app.setAsDefaultProtocolClient() alone does not make an app
; discoverable in Windows' Settings -> Apps -> Default apps as a genuine
; browser choice. That requires the same registry pattern every real
; browser (Chrome, Firefox, Edge, Brave, Vivaldi, ...) uses:
;   1. A "Clients\StartMenuInternet\<AppName>" registration describing
;      GlozaNet as an internet-client application, with a Capabilities
;      sub-key listing which URL schemes/file types it can handle.
;   2. An entry under "RegisteredApplications" pointing Windows at that
;      Capabilities key -- this is literally the list Settings reads to
;      populate "Choose a default browser".
;   3. A ProgID (GlozaNetHTML) with a real shell\open\command pointing at
;      the installed executable, which is what actually runs when the user
;      picks GlozaNet and then clicks a link.
;   4. An "Applications\<exe>" registration -- what Windows 11's per-app
;      Default Apps page and the "Open with" picker use to find an app by
;      its executable directly, independent of the ProgID above.
; This file writes exactly that, scoped under SHCTX (HKLM for a per-machine
; install, HKCU for a per-user install -- electron-builder's NSIS template
; already calls SetShellVarContext appropriately before customInstall runs,
; so SHCTX always resolves to the correct hive for however THIS install was
; actually chosen), and removes exactly the same keys on uninstall. It never
; touches UserChoice (the actually-active-default record) or any other
; application's registration -- Windows' own Default Apps UI, or the user,
; is what moves UserChoice, matching "do not attempt to bypass Windows'
; default-application security mechanisms" in the brief.
; ============================================================================

!macro customInstall
  ; ---- 1. StartMenuInternet client registration (marks GlozaNet as a
  ;         genuine "internet client" application, not just some app that
  ;         happens to claim http/https) ----
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\GlozaNet" "" "GlozaNet"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\GlozaNet\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\GlozaNet\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'

  ; ---- 2. Capabilities -- the actual payload RegisteredApplications points
  ;         at; this is what Windows reads to render GlozaNet's entry in
  ;         Settings -> Apps -> Default apps and its own app page there ----
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\GlozaNet\Capabilities" "ApplicationName" "GlozaNet"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\GlozaNet\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\GlozaNet\Capabilities" "ApplicationDescription" "The official Gloza browser."
  ; Legacy "Set Program Access and Defaults" hook -- harmless on current
  ; Windows, still read by some older management tooling.
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\GlozaNet\Capabilities\StartMenu" "StartMenuInternet" "GlozaNet"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\GlozaNet\Capabilities\URLAssociations" "http" "GlozaNetHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\GlozaNet\Capabilities\URLAssociations" "https" "GlozaNetHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\GlozaNet\Capabilities\FileAssociations" ".htm" "GlozaNetHTML"
  WriteRegStr SHCTX "Software\Clients\StartMenuInternet\GlozaNet\Capabilities\FileAssociations" ".html" "GlozaNetHTML"

  ; ---- 3. The actual candidate-list entry. THIS is what makes GlozaNet
  ;         show up at all in Default Apps -- without it, everything above
  ;         is invisible to Windows no matter how correct it is. ----
  WriteRegStr SHCTX "Software\RegisteredApplications" "GlozaNet" "Software\Clients\StartMenuInternet\GlozaNet\Capabilities"

  ; ---- 4. ProgID -- what shell\open\command actually runs once the user
  ;         picks GlozaNet and clicks a link or opens an .html file.
  ;         Written under Software\Classes (not HKCR directly) so it lands
  ;         in the SAME hive (HKLM or HKCU) as everything else above,
  ;         matching this install's actual per-machine/per-user scope. ----
  WriteRegStr SHCTX "Software\Classes\GlozaNetHTML" "" "GlozaNet HTML Document"
  WriteRegStr SHCTX "Software\Classes\GlozaNetHTML\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\GlozaNetHTML\shell\open\FriendlyAppName" "" "GlozaNet"
  ; NSIS allows a '...'-delimited string to contain literal " characters
  ; with no escaping needed (only a literal ' would need that) -- so this
  ; writes the registry value exactly as shown: "C:\...\GlozaNet.exe" "%1"
  ; (quoted exe path, so a Program Files path containing spaces still
  ; works; quoted %1, so the URL/path Windows substitutes in is always
  ; passed as one argument even if it contains spaces).
  WriteRegStr SHCTX "Software\Classes\GlozaNetHTML\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

  ; ---- 5. Applications\<exe> -- the modern, executable-keyed registration
  ;         Windows 11's per-app Default Apps page and the "Open with"
  ;         picker use directly, independent of the ProgID above. Belt and
  ;         suspenders alongside it, not a replacement for it. ----
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\FriendlyAppName" "" "GlozaNet"
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".htm" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".html" ""

  ; Tell Explorer/Settings to re-read file associations now, so GlozaNet
  ; can appear in Default Apps immediately without a reboot or re-login.
  ; SHCNE_ASSOCCHANGED = 0x08000000, SHCNF_IDLIST = 0.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  ; Mirror image of customInstall above -- removes exactly GlozaNet's own
  ; keys. Never touches Software\RegisteredApplications entries for any
  ; other app, UserChoice (if GlozaNet happened to be the active default,
  ; Windows itself falls back gracefully -- this installer never sets
  ; UserChoice in the first place), or any other application's ProgIDs.
  DeleteRegValue SHCTX "Software\RegisteredApplications" "GlozaNet"
  DeleteRegKey SHCTX "Software\Clients\StartMenuInternet\GlozaNet"
  DeleteRegKey SHCTX "Software\Classes\GlozaNetHTML"
  DeleteRegKey SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
