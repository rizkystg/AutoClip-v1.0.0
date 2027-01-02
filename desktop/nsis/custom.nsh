!macro customInstall
  IfFileExists "$APPDATA\autoclip-desktop\.skip-env-prompt" 0 +2
  Delete "$APPDATA\autoclip-desktop\.skip-env-prompt"
!macroend

!macro customUnInstall
  RMDir /r "$APPDATA\autoclip-desktop"
  RMDir /r "$APPDATA\AutoClip"
  RMDir /r "$APPDATA\klipotomatis-desktop"
  RMDir /r "$LOCALAPPDATA\autoclip-desktop-updater"
  RMDir /r "$LOCALAPPDATA\AutoClip"
  RMDir /r "$LOCALAPPDATA\klipotomatis-desktop-updater"
!macroend
