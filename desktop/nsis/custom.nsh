!macro customInstall
  ${ifNot} ${isUpdated}
    SetShellVarContext current
    Delete "$APPDATA\autoclip-desktop\.skip-env-prompt"
  ${endIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    SetShellVarContext current
    RMDir /r "$APPDATA\autoclip-desktop"
    RMDir /r "$APPDATA\AutoClip"
    RMDir /r "$APPDATA\klipotomatis-desktop"
    RMDir /r "$LOCALAPPDATA\autoclip-desktop-updater"
    RMDir /r "$LOCALAPPDATA\AutoClip"
    RMDir /r "$LOCALAPPDATA\klipotomatis-desktop-updater"
  ${endIf}
!macroend
