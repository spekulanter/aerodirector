; What AeroDirector adds to the installer that Tauri makes: a page that asks for
; which drones the ready-made openings are wanted. The videos are not in the
; installer. The program fetches them after its start, told by a small file
; beside it, and people can fetch and delete them there later.

!include LogicLib.nsh
!include nsDialogs.nsh
; Written by scripts/intros.py: how many there are for each drone and how big.
!include "${__FILEDIR__}\sizes.nsh"

!define INTROS_FILE "intros.txt"
!define INTROS_ALL " any mini3 mini4 mini5 fimimini fimix8 "

!macro IntrosBox word name facts y
  ${NSD_CreateCheckbox} 0 ${y}u 60% 11u "${name}"
  Pop $IntrosBox_${word}
  ${StrLoc} $R0 "$IntrosWish" " ${word} " ">"
  ${If} $R0 != ""
    ${NSD_Check} $IntrosBox_${word}
  ${EndIf}
  ${NSD_CreateLabel} 62% ${y}u 38% 11u "${facts}"
  Pop $R0
!macroend

!macro IntrosRead word
  ${NSD_GetState} $IntrosBox_${word} $R0
  ${If} $R0 = ${BST_CHECKED}
    StrCpy $IntrosWish "$IntrosWish${word} "
  ${EndIf}
!macroend

; The time makes every answer a new one, so what was deleted in the program
; comes back when somebody asks for it in the installer again.
!macro IntrosWrite words
  ${GetTime} "" "L" $R1 $R2 $R3 $R4 $R5 $R6 $R7
  ClearErrors
  FileOpen $R0 "$INSTDIR\${INTROS_FILE}" w
  ${IfNot} ${Errors}
    FileWrite $R0 "$R3-$R2-$R1T$R5:$R6:$R7${words}"
    FileClose $R0
  ${EndIf}
!macroend

; The page comes right before the one that asks for the folder. The variables of
; Tauri's script are known only there, so everything is in the macro.
!macroundef MUI_PAGE_DIRECTORY
!macro MUI_PAGE_DIRECTORY
  Var IntrosWish
  Var IntrosAsked
  Var IntrosBox_any
  Var IntrosBox_mini3
  Var IntrosBox_mini4
  Var IntrosBox_mini5
  Var IntrosBox_fimimini
  Var IntrosBox_fimix8

  Page custom IntrosPage IntrosPageLeave

  Function IntrosPage
    ${IfThen} $PassiveMode = 1 ${|} Abort ${|}
    ; After going back the last answer is still there, then the one of the
    ; installation before this one.
    ${If} $IntrosAsked != 1
      StrCpy $IntrosWish "${INTROS_ALL}"
      ClearErrors
      FileOpen $R1 "$INSTDIR\${INTROS_FILE}" r
      ${IfNot} ${Errors}
        FileRead $R1 $R2
        FileClose $R1
        StrCpy $IntrosWish "$R2 "
      ${EndIf}
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Intrá s dronom" "Vyber drony, ktorých intrá chceš mať v ponuke."
    nsDialogs::Create 1018
    Pop $R0
    ${If} $R0 == error
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 20u "Krátke hotové videá na začiatok a koniec filmu. Appka si ich stiahne po prvom spustení, na pozadí."
    Pop $R0
    !insertmacro IntrosBox any "Univerzálne, bez určitého modelu" "${INTROS_any}" 26
    !insertmacro IntrosBox mini3 "DJI Mini 3" "${INTROS_mini3}" 40
    !insertmacro IntrosBox mini4 "DJI Mini 4 Pro" "${INTROS_mini4}" 54
    !insertmacro IntrosBox mini5 "DJI Mini 5 Pro" "${INTROS_mini5}" 68
    !insertmacro IntrosBox fimimini "Fimi X8 Mini" "${INTROS_fimimini}" 82
    !insertmacro IntrosBox fimix8 "Fimi X8 SE" "${INTROS_fimix8}" 96
    ${NSD_CreateLabel} 0 116u 100% 20u "Čo tu nevyberieš, stiahneš si hocikedy v Štúdiu, v záložke Intro. Tam sa dajú aj zmazať."
    Pop $R0
    nsDialogs::Show
  FunctionEnd

  Function IntrosPageLeave
    StrCpy $IntrosAsked 1
    StrCpy $IntrosWish " "
    !insertmacro IntrosRead any
    !insertmacro IntrosRead mini3
    !insertmacro IntrosRead mini4
    !insertmacro IntrosRead mini5
    !insertmacro IntrosRead fimimini
    !insertmacro IntrosRead fimix8
  FunctionEnd

  !insertmacro MUI_PAGE_INIT
  !insertmacro MUI_PAGEDECLARATION_DIRECTORY
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $IntrosAsked = 1
    !insertmacro IntrosWrite "$IntrosWish"
  ${ElseIf} $UpdateMode = 1
  ${AndIfNot} ${FileExists} "$INSTDIR\${INTROS_FILE}"
    ; Up to version 0.4.1 all of them were a part of the program.
    !insertmacro IntrosWrite "${INTROS_ALL}"
  ${EndIf}
  ; Videos in a folder `intra` beside the installer do not have to be fetched. The
  ; program looks at each of them first and takes only what it knows and wants.
  ${If} ${FileExists} "$EXEDIR\intra\*.mp4"
    CreateDirectory "$APPDATA\${BUNDLEID}\intros\ready\beside"
    CopyFiles /SILENT "$EXEDIR\intra\*.mp4" "$APPDATA\${BUNDLEID}\intros\ready\beside"
  ${EndIf}
!macroend

; A newer installer that removes the old version first runs the uninstaller where
; it lies; for a person it runs from a temporary folder. Only a person who
; removes the program wants the fetched videos gone too.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
  ${AndIf} $EXEDIR != $INSTDIR
    Delete "$INSTDIR\${INTROS_FILE}"
    ; Only what the program fetched. Films and own openings are not here.
    Delete "$APPDATA\${BUNDLEID}\intros\ready\*-2k.mp4"
    Delete "$APPDATA\${BUNDLEID}\intros\ready\*-4k.mp4"
    Delete "$APPDATA\${BUNDLEID}\intros\ready\*.part"
    Delete "$APPDATA\${BUNDLEID}\intros\ready\list.json"
    RMDir /r "$APPDATA\${BUNDLEID}\intros\ready\beside"
    RMDir "$APPDATA\${BUNDLEID}\intros\ready"
  ${EndIf}
!macroend
