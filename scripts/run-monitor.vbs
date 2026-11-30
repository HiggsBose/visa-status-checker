' 后台启动监控（无控制台窗口）。
' 供 HKCU\...\Run 或手动调用：wscript.exe //nologo scripts\run-monitor.vbs
Dim fso, shell, dir
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.Run "cmd /c """ & dir & "\run-monitor.cmd""", 0, False
