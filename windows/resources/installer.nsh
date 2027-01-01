; Registers Quantum as a browser, so that it can be chosen under Windows' Default apps, and takes it out again.
!define QB_KEY "Software\Clients\StartMenuInternet\QuantumBrowser"

!macro customInstall
  WriteRegStr SHCTX "${QB_KEY}" "" "Quantum Browser"
  WriteRegStr SHCTX "${QB_KEY}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "${QB_KEY}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  WriteRegStr SHCTX "${QB_KEY}\Capabilities" "ApplicationName" "Quantum Browser"
  WriteRegStr SHCTX "${QB_KEY}\Capabilities" "ApplicationDescription" "Private browser with Shields, playlists and a fast downloader"
  WriteRegStr SHCTX "${QB_KEY}\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "${QB_KEY}\Capabilities\StartMenu" "StartMenuInternet" "QuantumBrowser"
  WriteRegStr SHCTX "${QB_KEY}\Capabilities\URLAssociations" "http" "QuantumBrowserURL"
  WriteRegStr SHCTX "${QB_KEY}\Capabilities\URLAssociations" "https" "QuantumBrowserURL"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Quantum Browser" "${QB_KEY}\Capabilities"
  WriteRegStr SHCTX "Software\Classes\QuantumBrowserURL" "" "Quantum Browser link"
  WriteRegStr SHCTX "Software\Classes\QuantumBrowserURL" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\QuantumBrowserURL\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\QuantumBrowserURL\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey SHCTX "${QB_KEY}"
    DeleteRegValue SHCTX "Software\RegisteredApplications" "Quantum Browser"
    DeleteRegKey SHCTX "Software\Classes\QuantumBrowserURL"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
  ${endIf}
!macroend
