Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "StrFunc.nsh"
!include "TextFunc.nsh"
!include "FileFunc.nsh"
${StrStr}
${UnStrStr}
!ifdef VETRA_TEST_ROOT
  !ifndef VETRA_TEST_ID
    !error "A separate install identity is required for the installer fixture"
  !endif
  !define VETRA_INSTALL_ROOT "${VETRA_TEST_ROOT}\program\vetra"
  !define VETRA_REGISTRATION "Software\Vetra\InstallerFixture\${VETRA_TEST_ID}"
  !define VETRA_INSTALL_STATE "Software\Vetra\InstallerFixtureState\${VETRA_TEST_ID}"
  !define VETRA_DESKTOP "${VETRA_TEST_ROOT}\desktop"
  !define VETRA_PROGRAMS "${VETRA_TEST_ROOT}\programs"
  !define VETRA_INSTALL_LOG "${VETRA_TEST_ROOT}\logs"
  !define VETRA_MUTEX "Local\vetra.Installation.${VETRA_TEST_ID}"
!else
  !define VETRA_INSTALL_ROOT "$LOCALAPPDATA\Programs\vetra"
  !define VETRA_REGISTRATION "Software\Microsoft\Windows\CurrentVersion\Uninstall\vetra"
  !define VETRA_INSTALL_STATE "Software\Vetra\InstallerState"
  !define VETRA_DESKTOP "$DESKTOP"
  !define VETRA_PROGRAMS "$SMPROGRAMS"
  !define VETRA_INSTALL_LOG "$LOCALAPPDATA\vetra\Installer"
  !define VETRA_MUTEX "Local\vetra.Installation"
!endif
Name "Vetra"
OutFile "${OUTPUT}"
RequestExecutionLevel user
!ifdef VETRA_TEST_ROOT
  SetCompressor zlib
  SetCompress off
!else
  SetCompressor /SOLID lzma
!endif
InstallDir "${VETRA_INSTALL_ROOT}"
# First installs can choose a folder. Upgrades reuse the registered location.
InstallDirRegKey HKCU "${VETRA_REGISTRATION}" "InstallLocation"
Var BackupDir
Var CleanDir
Var InstallParent
Var PreviousInstallDir
Var RegisteredInstallDir
Var InstallerMutex
Var InstallLog
Var InstallPhase
Var LogLine
Var MoveFrom
Var MoveTo
Var MoveError
Var MoveAttempt
Var OldMoved
Var StageDir
Var PendingInstallDir
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Vetra"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Vetra Setup"
VIAddVersionKey "LegalCopyright" "Vetra"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE DirectoryPageLeave
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Vetra.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

LangString VETRA_DIR_FOREIGN ${LANG_ENGLISH} "This folder already holds other files and is not a Vetra installation. Choose an empty folder or the current Vetra location."
LangString VETRA_DIR_FOREIGN ${LANG_SIMPCHINESE} "这个文件夹里已有其他文件，不是 Vetra 安装位置。请选择一个空文件夹，或当前的 Vetra 安装位置。"
LangString VETRA_DIR_WRITE ${LANG_ENGLISH} "Vetra cannot write here. Administrator rights are required, so choose another folder."
LangString VETRA_DIR_WRITE ${LANG_SIMPCHINESE} "需要管理员权限，请选择其他文件夹。"
LangString VETRA_BUSY ${LANG_ENGLISH} "Another Vetra installer or uninstaller is running. Close it and try again."
LangString VETRA_BUSY ${LANG_SIMPCHINESE} "另一个 Vetra 安装或卸载程序正在运行。请先关闭它，再试一次。"
LangString VETRA_CLOSE ${LANG_ENGLISH} "Please close Vetra and its CLI, then choose Retry."
LangString VETRA_CLOSE ${LANG_SIMPCHINESE} "请退出 Vetra 及其命令行程序，然后点击“重试”。"
LangString VETRA_RETRY ${LANG_ENGLISH} "Windows could not move this application folder (error $MoveError):$\r$\n$MoveFrom$\r$\n$\r$\nClose programs or terminal windows using it, then choose Retry. Cancel stops this installation.$\r$\nLog: $InstallLog"
LangString VETRA_RETRY ${LANG_SIMPCHINESE} "Windows 无法移动以下程序文件夹（错误 $MoveError）：$\r$\n$MoveFrom$\r$\n$\r$\n请关闭正在使用它的程序或终端窗口，然后点击“重试”。点击“取消”将停止安装。$\r$\n安装日志：$InstallLog"
LangString VETRA_STOPPED ${LANG_ENGLISH} "Installation stopped. Your projects are preserved.$\r$\nLog: $InstallLog"
LangString VETRA_STOPPED ${LANG_SIMPCHINESE} "安装已停止，项目不会被删除。$\r$\n安装日志：$InstallLog"
LangString VETRA_RESTORE_FAILED ${LANG_ENGLISH} "Windows could not restore the previous application. It is preserved at:$\r$\n$BackupDir$\r$\nDo not delete this folder. Contact support with this log:$\r$\n$InstallLog"
LangString VETRA_RESTORE_FAILED ${LANG_SIMPCHINESE} "Windows 未能恢复原程序，原文件保留在：$\r$\n$BackupDir$\r$\n请不要删除此文件夹，并将安装日志发给客服：$\r$\n$InstallLog"
LangString VETRA_WEBVIEW_REQUIRED ${LANG_ENGLISH} "Install the Microsoft Edge WebView2 Runtime, then run Vetra Setup again."
LangString VETRA_WEBVIEW_REQUIRED ${LANG_SIMPCHINESE} "请安装 Microsoft Edge WebView2 运行时，然后重新运行 Vetra 安装程序。"

# Keep the handle until process exit. Installation and uninstallation must not
# race while moving folders or updating the per-user registration.
!macro InstallerLock PREFIX
Function ${PREFIX}AcquireInstallerLock
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "${VETRA_MUTEX}") p .r0 ?e'
  Pop $1
  StrCpy $InstallerMutex $0
  ${If} $0 == 0
  ${OrIf} $1 == 183
!if "${PREFIX}" == ""
    StrCpy $LogLine "installer mutex unavailable (Win32 $1)"
    Call WriteInstallLog
!endif
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(VETRA_BUSY)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
FunctionEnd
!macroend
!insertmacro InstallerLock ""
!insertmacro InstallerLock "un."

Function WriteInstallLog
  Push $0
  FileOpen $0 "$InstallLog" a
  FileSeek $0 0 END
  FileWrite $0 "$InstallPhase: $LogLine$\r$\n"
  FileClose $0
  Pop $0
FunctionEnd

# MoveFileW exposes the actual Windows error; NSIS Rename only exposes a flag.
# Brief file scanner/shutdown locks get a bounded automatic retry.
Function MoveInstallFolder
  move_retry:
  StrCpy $MoveAttempt 0
  move_attempt:
  System::Call 'kernel32::MoveFileW(w "$MoveFrom", w "$MoveTo") i .r0 ?e'
  Pop $MoveError
  ${If} $0 != 0
    StrCpy $LogLine 'moved "$MoveFrom" -> "$MoveTo"'
    Call WriteInstallLog
    Return
  ${EndIf}
  StrCpy $LogLine 'error=$MoveError moving "$MoveFrom" -> "$MoveTo"'
  Call WriteInstallLog
  IntOp $MoveAttempt $MoveAttempt + 1
  ${If} $MoveAttempt < 20
    ${If} $MoveError == 5
    ${OrIf} $MoveError == 32
    ${OrIf} $MoveError == 33
      Sleep 500
      Goto move_attempt
    ${EndIf}
  ${EndIf}
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(VETRA_RETRY)" /SD IDCANCEL IDRETRY move_retry
  StrCpy $0 0
FunctionEnd

# Appends a dedicated vetra subfolder to the chosen location (including drive
# roots like D:\ or E:\), then validates that final folder. Choosing E:\ or
# D:\Apps therefore installs to E:\vetra or D:\Apps\vetra and never mixes the
# payload with the user's other files. Sets $0 to 0 when valid, or 2 (foreign
# folder), 3 (not writable).
Function PrepareInstallDir
  StrCpy $0 0
  ${If} $INSTDIR == ""
    StrCpy $INSTDIR "${VETRA_INSTALL_ROOT}"
  ${EndIf}
  # Drop trailing separators so the last component is a real name.
  StrCpy $1 "$INSTDIR"
  PrepareInstallDir_trim:
    StrCpy $2 "$1" 1 -1
    ${If} $2 == "\"
    ${OrIf} $2 == "/"
      StrCpy $3 "$1" -1
      ${If} $3 != ""
        StrCpy $1 "$3"
        Goto PrepareInstallDir_trim
      ${EndIf}
    ${EndIf}
  ${GetRoot} "$1" $2
  ${If} $2 == "$1"
    StrCpy $1 "$1\vetra"
  ${Else}
    ${GetFileName} "$1" $2
    ${If} $2 != "vetra"
      StrCpy $1 "$1\vetra"
    ${EndIf}
  ${EndIf}
!ifdef VETRA_TEST_ROOT
  StrLen $2 "${VETRA_TEST_ROOT}\"
  StrCpy $3 $1 $2
  ${If} $3 != "${VETRA_TEST_ROOT}\"
    StrCpy $0 2
    Return
  ${EndIf}
!endif
  # An existing final folder is only reused when it is a previous vetra
  # install (or portable vetra directory) or empty.
  ${If} $PreviousInstallDir != ""
  ${AndIf} $PreviousInstallDir != $1
    StrCpy $0 2
    Return
  ${EndIf}
  ${If} $PreviousInstallDir == ""
  ${AndIf} $PendingInstallDir != ""
  ${AndIf} $PendingInstallDir != $1
    StrCpy $0 2
    Return
  ${EndIf}
  System::Call 'kernel32::GetFileAttributesW(w r1) i .r2'
  ${If} $2 != -1
    IntOp $3 $2 & 0x400
    ${If} $3 != 0
      StrCpy $0 2
      Return
    ${EndIf}
  ${EndIf}
  StrCpy $5 ""
  ${If} ${FileExists} "$1\*.*"
    StrCpy $6 "$PreviousInstallDir"
    ${If} $6 == ""
    ${AndIf} $PendingInstallDir == $1
    ${AndIf} ${FileExists} "$1\vetra-components.json"
    ${AndIf} ${FileExists} "$1\vetra-sidecar.exe"
      StrCpy $6 "$PendingInstallDir"
    ${EndIf}
    ${If} $6 != $1
    ${OrIfNot} ${FileExists} "$1\.installed-root-files.txt"
    ${OrIfNot} ${FileExists} "$1\Vetra.exe"
      StrCpy $3 ""
      FindFirst $2 $4 "$1\*"
      PrepareInstallDir_scan:
        ${If} $4 != ""
        ${AndIf} $4 != "."
        ${AndIf} $4 != ".."
          StrCpy $3 "1"
        ${EndIf}
        ${If} $4 != ""
          FindNext $2 $4
          Goto PrepareInstallDir_scan
        ${EndIf}
      FindClose $2
      ${If} $3 != ""
        StrCpy $0 2
        Return
      ${EndIf}
    ${EndIf}
  ${ElseIf} ${FileExists} "$1"
    StrCpy $0 2
    Return
  ${Else}
    StrCpy $5 "created"
  ${EndIf}
  # The installer runs as the current user, so Program Files and other
  # administrator-only folders must be rejected before anything is written.
  ClearErrors
  CreateDirectory "$1"
  FileOpen $2 "$1\.vetra-write-test" w
  ${If} ${Errors}
    StrCpy $0 3
  ${Else}
    FileClose $2
    Delete "$1\.vetra-write-test"
  ${EndIf}
  # Leave no empty folder behind if the user goes back and picks another one.
  ${If} $5 == "created"
    RMDir "$1"
  ${EndIf}
  ${If} $0 == 0
    StrCpy $INSTDIR "$1"
  ${EndIf}
FunctionEnd

Function ShowInstallDirError
  ${If} $0 == 2
    MessageBox MB_OK|MB_ICONSTOP "$(VETRA_DIR_FOREIGN)" /SD IDOK
  ${ElseIf} $0 == 3
    MessageBox MB_OK|MB_ICONSTOP "$(VETRA_DIR_WRITE)" /SD IDOK
  ${EndIf}
FunctionEnd

Function DirectoryPageLeave
  Call PrepareInstallDir
  ${If} $0 != 0
    Call ShowInstallDirError
    Abort
  ${EndIf}
FunctionEnd

!macro RequireClosed PREFIX
Function ${PREFIX}RequireClosed
  retry_closed_${PREFIX}:
  StrCpy $3 0
  check_closed_${PREFIX}:
  nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq Vetra.exe" /NH'
  Pop $0
  Pop $1
!if "${PREFIX}" == "un."
  ${UnStrStr} $2 $1 "Vetra.exe"
!else
  ${StrStr} $2 $1 "Vetra.exe"
!endif
  ${If} $2 == ""
!if "${PREFIX}" == "un."
    ${UnStrStr} $2 $1 "Vetra.exe"
!else
    ${StrStr} $2 $1 "Vetra.exe"
!endif
  ${EndIf}
  ${If} $0 == 0
  ${AndIf} $2 == ""
    nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq vetra-sidecar.exe" /NH'
    Pop $0
    Pop $1
!if "${PREFIX}" == "un."
    ${UnStrStr} $2 $1 "vetra-sidecar.exe"
!else
    ${StrStr} $2 $1 "vetra-sidecar.exe"
!endif
    ${If} $0 != 0
    ${OrIf} $2 != ""
      Goto wait_closed_${PREFIX}
    ${EndIf}
    ${If} $3 > 0
      # Allow child WebView2 / runtime processes a brief moment to release handles.
      Sleep 500
    ${EndIf}
    Return
  ${EndIf}
  wait_closed_${PREFIX}:
  IntOp $3 $3 + 1
  ${If} $3 <= 20
    Sleep 500
    Goto check_closed_${PREFIX}
  ${EndIf}
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(VETRA_CLOSE)" /SD IDCANCEL IDRETRY retry_closed_${PREFIX}
  SetErrorLevel 2
  Abort
FunctionEnd
!macroend
!insertmacro RequireClosed ""
!insertmacro RequireClosed "un."

# A root-only inventory cannot establish ownership of files under subdirectories.
Function RemoveRootPayload
  FileOpen $0 "$CleanDir\.installed-root-files.txt" r
  ${If} $0 != ""
    remove_root_next:
      ClearErrors
      FileRead $0 $1
      IfErrors remove_root_done
      ${TrimNewLines} $1 $1
      ${StrStr} $2 $1 "\"
      ${StrStr} $3 $1 "/"
      ${StrStr} $4 $1 ":"
      ${StrStr} $5 $1 ".."
      ${If} $1 != ""
      ${AndIf} $2 == ""
      ${AndIf} $3 == ""
      ${AndIf} $4 == ""
      ${AndIf} $5 == ""
        Delete "$CleanDir\$1"
      ${EndIf}
      Goto remove_root_next
    remove_root_done:
    FileClose $0
  ${EndIf}
  Delete "$CleanDir\Vetra.exe"
  Delete "$CleanDir\.installed-root-files.txt"
  Delete "$CleanDir\Uninstall.exe"
  RMDir "$CleanDir"
FunctionEnd

# Do not traverse a junction or directory symlink inside the installation.
Function un.CheckCleanupDirectory
  cleanup_directory_parent:
  System::Call 'kernel32::GetFileAttributesW(w r0) i .r1'
  IntOp $1 $1 & 0x410
  ${If} $1 != 16
    StrCpy $0 0
    Return
  ${EndIf}
  ${If} $0 == $CleanDir
    StrCpy $0 1
    Return
  ${EndIf}
  ${GetParent} "$0" $1
  StrCpy $0 $1
  Goto cleanup_directory_parent
FunctionEnd

Function un.RemovePayload
  !include "${UNINSTALLFILES}"
  StrCpy $0 "$CleanDir"
  Call un.CheckCleanupDirectory
  ${If} $0 == 1
    Delete "$CleanDir\.installed-root-files.txt"
    Delete "$CleanDir\Uninstall.exe"
    RMDir "$CleanDir"
  ${EndIf}
FunctionEnd

Function RequireWebViewRuntime
!ifdef VETRA_TEST_WEBVIEW2
  !ifndef VETRA_TEST_ROOT
    !error "WebView2 test registration requires an isolated installer fixture"
  !endif
  !define WEBVIEW2_CLIENT "Software\Vetra\InstallerFixtureWebView2\${VETRA_TEST_ID}"
  # NSIS is a 32-bit process. The machine registration is in the 32-bit view.
  ReadRegStr $0 HKLM "${WEBVIEW2_CLIENT}" "pv"
  ${If} $0 != ""
  ${AndIf} $0 != "0.0.0.0"
    Return
  ${EndIf}
  ReadRegStr $0 HKCU "${WEBVIEW2_CLIENT}" "pv"
  ${If} $0 != ""
  ${AndIf} $0 != "0.0.0.0"
    Return
  ${EndIf}
!else
  # Run the shipped x64 loader before activation or registration, without starting Go or a profile.
  InitPluginsDir
  ClearErrors
  File /oname=$PLUGINSDIR\vetra-webview-probe.exe "${PAYLOAD}\Vetra.exe"
  IfErrors webview_unavailable
  ExecWait '"$PLUGINSDIR\vetra-webview-probe.exe" --check-webview-runtime' $0
  IfErrors webview_unavailable
  ${If} $0 == 0
    Return
  ${EndIf}
!endif
  webview_unavailable:
  StrCpy $LogLine 'Microsoft Edge WebView2 Runtime is not registered or loadable'
  Call WriteInstallLog
  MessageBox MB_OK|MB_ICONSTOP "$(VETRA_WEBVIEW_REQUIRED)" /SD IDOK
  SetErrorLevel 3
  Quit
FunctionEnd

Function RecoverInterruptedUpgrade
  ReadRegStr $BackupDir HKCU "${VETRA_INSTALL_STATE}" "PendingBackup"
  ${If} $BackupDir == ""
    Return
  ${EndIf}
  StrCpy $0 "$PreviousInstallDir"
  ${If} $0 == ""
    StrCpy $0 "$PendingInstallDir"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 != $INSTDIR
    Return
  ${EndIf}
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i .r0 ?e'
  Pop $1
  ${If} $0 != -1
    Return
  ${EndIf}

  StrCpy $InstallPhase "recover"
  ${GetParent} "$INSTDIR" $2
  ${GetParent} "$BackupDir" $3
  ${GetFileName} "$BackupDir" $4
  StrCpy $4 $4 16
  ${If} $3 != $2
  ${OrIf} $2 == ""
    Goto recover_failed
  ${EndIf}
  ${If} $1 != 2
  ${AndIf} $1 != 3
    Goto recover_failed
  ${EndIf}
  ${If} $4 != ".vetra-rollback-"
  ${AndIf} $4 != ".vetra-previous-"
    Goto recover_failed
  ${EndIf}
  System::Call 'kernel32::GetFileAttributesW(w "$BackupDir") i .r0'
  IntOp $0 $0 & 0x410
  ${If} $0 != 16
  ${OrIfNot} ${FileExists} "$BackupDir\Vetra.exe"
  ${OrIfNot} ${FileExists} "$BackupDir\.installed-root-files.txt"
    Goto recover_failed
  ${EndIf}
  StrCpy $MoveFrom "$BackupDir"
  StrCpy $MoveTo "$INSTDIR"
  Call MoveInstallFolder
  ${If} $0 == 0
    Goto recover_failed
  ${EndIf}
  Delete "$INSTDIR\.vetra-rollback"
!ifdef VETRA_TEST_ROOT
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/TEST_STOP_AFTER_RESTORE" $1
  ${IfNot} ${Errors}
    StrCpy $LogLine 'fixture interruption: restored="$INSTDIR"'
    Call WriteInstallLog
    Sleep 60000
  ${EndIf}
!endif
  Return

  recover_failed:
  StrCpy $LogLine 'could not recover interrupted installation destination="$INSTDIR" backup="$BackupDir"'
  Call WriteInstallLog
  MessageBox MB_OK|MB_ICONSTOP "$(VETRA_RESTORE_FAILED)" /SD IDOK
  SetErrorLevel 1
  Quit
FunctionEnd

Function .onInit
  SetShellVarContext current
  ClearErrors
  CreateDirectory "${VETRA_INSTALL_LOG}"
  GetTempFileName $InstallLog "${VETRA_INSTALL_LOG}"
  ${If} ${Errors}
    ClearErrors
    GetTempFileName $InstallLog "$TEMP"
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONSTOP "$(VETRA_DIR_WRITE)" /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}
  Delete "$InstallLog"
  StrCpy $InstallLog "$InstallLog.log"
  StrCpy $InstallPhase "startup"
  StrCpy $LogLine 'version=${VERSION} destination="$INSTDIR"'
  Call WriteInstallLog
  Call AcquireInstallerLock
  ReadRegStr $PreviousInstallDir HKCU "${VETRA_REGISTRATION}" "InstallLocation"
  ${If} $PreviousInstallDir == ""
    ReadRegStr $PendingInstallDir HKCU "${VETRA_INSTALL_STATE}" "PendingLocation"
    ${If} $PendingInstallDir != ""
    ${AndIf} $INSTDIR == "${VETRA_INSTALL_ROOT}"
      StrCpy $INSTDIR "$PendingInstallDir"
    ${EndIf}
  ${EndIf}
  Call RequireClosed
  Call RecoverInterruptedUpgrade
  Call RequireWebViewRuntime
  # Interactive runs validate on the directory page; /D= needs the same checks here.
  ${If} ${Silent}
    Call PrepareInstallDir
    ${If} $0 != 0
      Call ShowInstallDirError
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}
FunctionEnd

Function un.onInit
  SetShellVarContext current
  Call un.AcquireInstallerLock
  Call un.RequireClosed
FunctionEnd

Function .onInstFailed
  StrCpy $LogLine "installation failed or was cancelled"
  Call WriteInstallLog
FunctionEnd

Function InstallTauriPayload
  # The signed installer is also the repair media. Extract completely before
  # replacing any live files, and preserve backups from intervening attempts.
  StrCpy $OldMoved 0
  StrCpy $InstallPhase "stage"
  ClearErrors
  CreateDirectory "$InstallParent"
  IfErrors tauri_failed
  GetTempFileName $StageDir "$InstallParent"
  IfErrors tauri_failed
  Delete "$StageDir"
  IfErrors tauri_failed
  SetOutPath "$StageDir"
  IfErrors tauri_failed
  StrCpy $LogLine 'staging="$StageDir" destination="$INSTDIR"'
  Call WriteInstallLog
  File /r "${PAYLOAD}\*"
  IfErrors tauri_failed
  File /oname=.installed-root-files.txt "${ROOTFILES}"
  IfErrors tauri_failed
  WriteUninstaller "$StageDir\Uninstall.exe"
  IfErrors tauri_failed
  IfFileExists "$StageDir\vetra-components.json" 0 tauri_failed
  IfFileExists "$StageDir\Vetra.exe" 0 tauri_failed
  IfFileExists "$StageDir\vetra-sidecar.exe" 0 tauri_failed
  SetOutPath "$InstallParent"
  Call RequireClosed

  # A first install can be interrupted after activation but before registration.
  ${If} $PreviousInstallDir == ""
    ClearErrors
    WriteRegStr HKCU "${VETRA_INSTALL_STATE}" "PendingLocation" "$INSTDIR"
    IfErrors tauri_failed
  ${EndIf}

  StrCpy $InstallPhase "activate"
  IfFileExists "$INSTDIR\*.*" 0 tauri_activate
  ClearErrors
  GetTempFileName $BackupDir "$InstallParent"
  IfErrors tauri_failed
  Delete "$BackupDir"
  IfErrors tauri_failed
  ${GetFileName} "$BackupDir" $1
  ${If} ${FileExists} "$INSTDIR\vetra-components.json"
  ${AndIf} ${FileExists} "$INSTDIR\.installed-root-files.txt"
    StrCpy $BackupDir "$InstallParent.vetra-rollback-$1"
    # Write the marker before moving so recovery can find interrupted backups.
    FileOpen $0 "$INSTDIR\.vetra-rollback" w
    IfErrors tauri_failed
    FileWrite $0 "Vetra rollback v1$\r$\n"
    ${If} ${Errors}
      FileClose $0
      Goto tauri_failed
    ${EndIf}
    FileClose $0
    IfErrors tauri_failed
  ${Else}
    StrCpy $BackupDir "$InstallParent.vetra-previous-$1"
  ${EndIf}
  # Persist the exact backup before the first rename. A later setup can restore
  # it before extracting a new candidate, even if extraction subsequently fails.
  ClearErrors
  WriteRegStr HKCU "${VETRA_INSTALL_STATE}" "PendingBackup" "$BackupDir"
  IfErrors tauri_failed
  System::Call 'advapi32::RegFlushKey(p 0x80000001) i .r0'
  ${If} $0 != 0
    Goto tauri_failed
  ${EndIf}
  StrCpy $MoveFrom "$INSTDIR"
  StrCpy $MoveTo "$BackupDir"
  Call MoveInstallFolder
  ${If} $0 == 0
    Goto tauri_failed
  ${EndIf}
  StrCpy $OldMoved 1
!ifdef VETRA_TEST_ROOT
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/TEST_STOP_AFTER_BACKUP" $1
  ${IfNot} ${Errors}
    StrCpy $LogLine 'fixture interruption: backup="$BackupDir"'
    Call WriteInstallLog
    Sleep 60000
  ${EndIf}
!endif

  tauri_activate:
  StrCpy $MoveFrom "$StageDir"
  StrCpy $MoveTo "$INSTDIR"
  Call MoveInstallFolder
  ${If} $0 != 0
!ifdef VETRA_TEST_ROOT
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/TEST_STOP_BEFORE_REGISTRATION" $1
    ${IfNot} ${Errors}
      StrCpy $LogLine 'fixture interruption: activated="$INSTDIR"'
      Call WriteInstallLog
      Sleep 60000
    ${EndIf}
!endif
    Return
  ${EndIf}
  ${If} $OldMoved == 1
    StrCpy $InstallPhase "restore"
    StrCpy $MoveFrom "$BackupDir"
    StrCpy $MoveTo "$INSTDIR"
    Call MoveInstallFolder
    ${If} $0 == 0
      MessageBox MB_OK|MB_ICONSTOP "$(VETRA_RESTORE_FAILED)" /SD IDOK
      SetErrorLevel 1
      Quit
    ${EndIf}
    Delete "$INSTDIR\.vetra-rollback"
  ${EndIf}
  tauri_failed:
  StrCpy $LogLine 'installation interrupted destination="$INSTDIR" staging="$StageDir" backup="$BackupDir"'
  Call WriteInstallLog
  MessageBox MB_OK|MB_ICONSTOP "$(VETRA_STOPPED)" /SD IDOK
  SetErrorLevel 1
  Quit
FunctionEnd

Section "Vetra (required)" SEC_APP
  SectionIn RO
  Call RequireClosed
  StrCpy $InstallPhase "prepare"
  ${GetParent} "$INSTDIR" $InstallParent
  StrCpy $0 "$InstallParent" 1 -1
  ${If} $0 != "\"
    StrCpy $InstallParent "$InstallParent\"
  ${EndIf}
  Call InstallTauriPayload
  SetOutPath "$INSTDIR"
  # Windows names are case-insensitive: these deletes also remove the
  # lowercase shortcuts of earlier versions, so the new ones keep "Vetra".
  ${If} $PreviousInstallDir != ""
    Delete "${VETRA_DESKTOP}\Vetra.lnk"
    Delete "${VETRA_PROGRAMS}\Vetra\Vetra.lnk"
    Delete "${VETRA_PROGRAMS}\Vetra\Uninstall.lnk"
    RMDir "${VETRA_PROGRAMS}\Vetra"
  ${EndIf}
!ifdef VETRA_TEST_ROOT
  CreateDirectory "${VETRA_DESKTOP}"
!endif
  ClearErrors
  CreateDirectory "${VETRA_PROGRAMS}\Vetra"
  CreateShortcut "${VETRA_PROGRAMS}\Vetra\Vetra.lnk" "$INSTDIR\Vetra.exe"
  CreateShortcut "${VETRA_PROGRAMS}\Vetra\Uninstall.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortcut "${VETRA_DESKTOP}\Vetra.lnk" "$INSTDIR\Vetra.exe"
  WriteRegStr HKCU "${VETRA_REGISTRATION}" "DisplayName" "Vetra"
  WriteRegStr HKCU "${VETRA_REGISTRATION}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${VETRA_REGISTRATION}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegStr HKCU "${VETRA_REGISTRATION}" "QuietUninstallString" '$\"$INSTDIR\Uninstall.exe$\" /S'
  WriteRegStr HKCU "${VETRA_REGISTRATION}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${VETRA_REGISTRATION}" "DisplayIcon" "$INSTDIR\Vetra.exe"
  WriteRegDWORD HKCU "${VETRA_REGISTRATION}" "NoModify" 1
  WriteRegDWORD HKCU "${VETRA_REGISTRATION}" "NoRepair" 1
  ${If} ${Errors}
    StrCpy $InstallPhase "registration_failed"
    StrCpy $LogLine 'retry installer to repair registration for "$INSTDIR"'
    Call WriteInstallLog
    MessageBox MB_OK|MB_ICONSTOP "$(VETRA_STOPPED)" /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  DeleteRegValue HKCU "${VETRA_INSTALL_STATE}" "PendingLocation"
  DeleteRegValue HKCU "${VETRA_INSTALL_STATE}" "PendingBackup"
  DeleteRegKey /ifempty HKCU "${VETRA_INSTALL_STATE}"
  # Installations with only a root file list can be cleaned after registration.
  ${If} $OldMoved == 1
  ${AndIf} ${FileExists} "$BackupDir\.installed-root-files.txt"
  ${AndIfNot} ${FileExists} "$BackupDir\vetra-components.json"
    SetOutPath "$InstallParent"
    StrCpy $CleanDir "$BackupDir"
    Call RemoveRootPayload
    ${If} ${FileExists} "$BackupDir\*.*"
      StrCpy $LogLine 'unowned or locked files remain in "$BackupDir"'
      Call WriteInstallLog
    ${EndIf}
  ${EndIf}
  SetOutPath "$INSTDIR"
  StrCpy $InstallPhase "registered"
  StrCpy $LogLine 'installed="$INSTDIR"'
  Call WriteInstallLog
  ${If} ${Silent}
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "/UPDATE" $1
    ${IfNot} ${Errors}
      StrCpy $InstallPhase "relaunch"
      ClearErrors
      Exec '"$INSTDIR\Vetra.exe"'
      ${If} ${Errors}
        StrCpy $LogLine 'could not launch "$INSTDIR\Vetra.exe"; the installed application can be started manually'
        Call WriteInstallLog
        SetErrorLevel 4
      ${Else}
        StrCpy $LogLine 'started "$INSTDIR\Vetra.exe"'
        Call WriteInstallLog
      ${EndIf}
    ${EndIf}
  ${EndIf}
SectionEnd

Section "Uninstall"
  # NSIS sets $INSTDIR to the uninstaller's folder. Keep the working directory
  # out of it so the empty install folder can be removed.
  ${GetParent} "$INSTDIR" $0
  StrCpy $1 "$0" 1 -1
  ${If} $1 != "\"
    StrCpy $0 "$0\"
  ${EndIf}
  SetOutPath "$0"
  StrCpy $CleanDir "$INSTDIR"
  Call un.RemovePayload
  # A stale uninstaller copied from an older location must not unregister
  # or remove shortcuts for the current installation.
  ReadRegStr $RegisteredInstallDir HKCU "${VETRA_REGISTRATION}" "InstallLocation"
  ${If} $RegisteredInstallDir == $INSTDIR
    Delete "${VETRA_DESKTOP}\Vetra.lnk"
    Delete "${VETRA_PROGRAMS}\Vetra\Vetra.lnk"
    Delete "${VETRA_PROGRAMS}\Vetra\Uninstall.lnk"
    RMDir "${VETRA_PROGRAMS}\Vetra"
    DeleteRegKey HKCU "${VETRA_REGISTRATION}"
  ${EndIf}
SectionEnd
