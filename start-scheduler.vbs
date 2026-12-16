' start-scheduler.vbs —— 开机/登录时把调度器看门狗悄悄拉起来，不开任何窗口。
'
' 为什么用 vbs：任务计划在这台机器上已经访问不了（Get-ScheduledTask 报 0x80070003），
' 注册新任务也被拒。放一个 .vbs 在「启动」文件夹，由 explorer 在登录时用 wscript 执行，
' WScript.Shell.Run 的第二参数 0 = 隐藏窗口，第三参数 False = 不等它结束。
'
' 看门狗自己会保证调度器（scheduler-daemon.mjs）活着，所以这里只负责启动看门狗。
Option Explicit
Dim sh, fso, here, node, guard
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
node = "C:\Program Files\nodejs\node.exe"
guard = here & "\scheduler-guard.mjs"
If fso.FileExists(node) And fso.FileExists(guard) Then
  sh.CurrentDirectory = here
  sh.Run """" & node & """ """ & guard & """", 0, False
End If
