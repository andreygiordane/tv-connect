Unicode true
!include MUI2.nsh
!include x64.nsh

!define APP "TV Connect"
!define UNINST "Software\Microsoft\Windows\CurrentVersion\Uninstall\TVConnect"
!define SVC "$INSTDIR\service\tvconnect-service.exe"
!define PANEL "http://localhost:8080/painel"

Name "${APP}"
OutFile "${OUT}"
InstallDir "$PROGRAMFILES64\TV Connect"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
!define MUI_ICON "${STAGE}\icon.ico"
!define MUI_UNICON "${STAGE}\icon.ico"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o painel do TV Connect"
!define MUI_FINISHPAGE_RUN_FUNCTION OpenPanel

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "O TV Connect precisa de um Windows de 64 bits."
    Abort
  ${EndIf}
  SetRegView 64
FunctionEnd

Function OpenPanel
  ; via explorer, para o navegador não abrir como administrador
  Exec '"$WINDIR\explorer.exe" "${PANEL}"'
FunctionEnd

Section
  SetShellVarContext all
  ; atualização: para e remove o serviço antigo antes de trocar os arquivos
  IfFileExists "${SVC}" 0 fresh
    nsExec::ExecToLog '"${SVC}" stop'
    nsExec::ExecToLog '"${SVC}" uninstall'
    Sleep 2000
  fresh:
  SetOutPath "$INSTDIR"
  File /r "${STAGE}\*.*"

  ; dados (vídeos, playlists, logs); o serviço roda com a conta limitada LocalService
  CreateDirectory "$APPDATA\TVConnect\videos"
  CreateDirectory "$APPDATA\TVConnect\logs"
  nsExec::ExecToLog 'icacls "$APPDATA\TVConnect" /grant "*S-1-5-19:(OI)(CI)M" /T /Q'

  nsExec::ExecToLog '"${SVC}" install'
  Pop $0
  StrCmp $0 "0" +2
    MessageBox MB_ICONEXCLAMATION "Não foi possível registrar o serviço do Windows (código $0)."
  nsExec::ExecToLog 'sc.exe config TVConnect obj= "NT AUTHORITY\LocalService"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="TV Connect"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="TV Connect" dir=in action=allow protocol=TCP localport=8080 remoteip=localsubnet program="$INSTDIR\node.exe"'
  nsExec::ExecToLog '"${SVC}" start'

  WriteINIStr "$INSTDIR\Painel.url" "InternetShortcut" "URL" "${PANEL}"
  CreateDirectory "$SMPROGRAMS\TV Connect"
  CreateShortcut "$SMPROGRAMS\TV Connect\TV Connect (painel).lnk" "$INSTDIR\Painel.url" "" "$INSTDIR\icon.ico"
  CreateShortcut "$DESKTOP\TV Connect.lnk" "$INSTDIR\Painel.url" "" "$INSTDIR\icon.ico"
  CreateShortcut "$SMPROGRAMS\TV Connect\Iniciar servidor.lnk" "powershell.exe" "-WindowStyle Hidden -Command $\"Start-Process '${SVC}' start -Verb RunAs$\"" "$INSTDIR\icon.ico"
  CreateShortcut "$SMPROGRAMS\TV Connect\Parar servidor.lnk" "powershell.exe" "-WindowStyle Hidden -Command $\"Start-Process '${SVC}' stop -Verb RunAs$\"" "$INSTDIR\icon.ico"
  CreateShortcut "$SMPROGRAMS\TV Connect\Reiniciar servidor.lnk" "powershell.exe" "-WindowStyle Hidden -Command $\"Start-Process '${SVC}' restart -Verb RunAs$\"" "$INSTDIR\icon.ico"
  CreateShortcut "$SMPROGRAMS\TV Connect\Pasta de vídeos.lnk" "$APPDATA\TVConnect\videos"
  CreateShortcut "$SMPROGRAMS\TV Connect\Desinstalar.lnk" "$INSTDIR\uninstall.exe"

  WriteUninstaller "$INSTDIR\uninstall.exe"
  SetRegView 64
  WriteRegStr HKLM "${UNINST}" "DisplayName" "${APP}"
  WriteRegStr HKLM "${UNINST}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINST}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKLM "${UNINST}" "Publisher" "TV Connect"
  WriteRegStr HKLM "${UNINST}" "UninstallString" '"$INSTDIR\uninstall.exe"'
SectionEnd

Section "Uninstall"
  SetShellVarContext all
  SetRegView 64
  nsExec::ExecToLog '"${SVC}" stop'
  nsExec::ExecToLog '"${SVC}" uninstall'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="TV Connect"'
  Sleep 2000
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\bin"
  RMDir /r "$INSTDIR\service"
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\tvconnect.svg"
  Delete "$INSTDIR\Painel.url"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$DESKTOP\TV Connect.lnk"
  RMDir /r "$SMPROGRAMS\TV Connect"
  DeleteRegKey HKLM "${UNINST}"
  ; os vídeos e playlists em ProgramData\TVConnect são preservados
SectionEnd
