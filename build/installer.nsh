; ------------------------------------------------------------------
; 安装前结束旧实例
;
; 为什么不用内置逻辑：
; electron-builder 内置的 CHECK_APP_RUNNING 发现同名进程关不掉时，
; 会弹一个「无法关闭，请手动关闭它，然后重试」的对话框，把安装卡死。
; 定义 customCheckAppRunning / customInit 之后，这两处都换成这里的强杀。
;
; 这个应用没有未保存数据，强杀是安全的；关不掉才弹窗让用户去任务管理器，
; 是最差的一种体验。
; ------------------------------------------------------------------

!macro AA_TRACE _msg
  FileOpen $9 "$TEMP\accountanalyst-installer-trace.log" a
  FileSeek $9 0 END
  FileWrite $9 "${_msg}$\r$\n"
  FileClose $9
!macroend

; 按可执行文件名强杀，最多 5 轮（每轮 700ms）。
; 多轮是因为主进程被结束后，渲染进程可能短暂残留为孤儿进程。
!macro AA_KILL_APP
  StrCpy $R9 0
  aaKillLoop:
    nsExec::ExecToLog 'taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
    Pop $0
    !insertmacro AA_TRACE "taskkill round=$R9 rc=$0"
    Sleep 700
    IntOp $R9 $R9 + 1
    IntCmp $R9 5 aaKillDone aaKillLoop aaKillDone
  aaKillDone:
  Sleep 300
!macroend

; 安装器一启动就清场，不等用户点完向导。
; 这样即使安装中途应用被重新拉起，也不会撞上「无法关闭」。
!macro customInit
  !insertmacro AA_TRACE "== customInit =="
  !insertmacro AA_KILL_APP

  ; 关键一步：跳过「先卸载旧版本」。
  ;
  ; electron-builder 的 uninstallOldVersion 会调用旧版卸载器，最多试 5 次；
  ; 只要旧安装目录里有一个文件删不掉（典型是资源被某个残留进程占着），
  ; 它就弹出「无法关闭，请手动关闭它」——文案和真正的原因完全不相干，
  ; 用户点重试只会再走 5 次，永远装不完。
  ;
  ; 覆盖安装本来就会把 $INSTDIR 里的文件全部替换掉，跳过旧卸载器更可靠，
  ; 装完 registryAddInstallInfo 会重新写回卸载信息。
  DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
!macroend

!macro customCheckAppRunning
  !insertmacro AA_TRACE "== customCheckAppRunning =="
  !insertmacro AA_KILL_APP
!macroend

; 卸载时同样先结束进程，否则文件被占用删不干净
!macro customUnInstall
  nsExec::ExecToLog 'taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Sleep 500
!macroend
