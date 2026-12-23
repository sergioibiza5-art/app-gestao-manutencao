Option Explicit
Dim shell, files, config, collector, powershell, command, result
If WScript.Arguments.Count <> 1 Then WScript.Quit 87
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
config = WScript.Arguments(0)
collector = files.BuildPath(files.GetParentFolderName(WScript.ScriptFullName), "efento-collector.ps1")
powershell = shell.ExpandEnvironmentStrings("%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe")
If Not files.FileExists(config) Or Not files.FileExists(collector) Or Not files.FileExists(powershell) Then WScript.Quit 2
command = Quote(powershell) & " -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -File " & Quote(collector) & " -ConfigPath " & Quote(config)
result = shell.Run(command, 0, True)
WScript.Quit result

Function Quote(value)
    Quote = Chr(34) & value & Chr(34)
End Function
