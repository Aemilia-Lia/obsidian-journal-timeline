Function FormatWinArg(raw)
  Dim s, re
  s = Replace(CStr(raw), """", "")
  Set re = New RegExp
  re.Pattern = "^[A-Za-z]:\\+$"
  If re.Test(s) Then
    FormatWinArg = Left(s, 2) & "\\"
  Else
    Do While Len(s) > 0 And (Right(s, 1) = "\" Or Right(s, 1) = "/")
      s = Left(s, Len(s) - 1)
    Loop
    FormatWinArg = s
  End If
End Function

Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
psScript = FormatWinArg(fso.BuildPath(scriptDir, "journal-reminder.ps1"))
extraArgs = ""
If WScript.Arguments.Count > 0 Then
  arg0 = FormatWinArg(WScript.Arguments(0))
  If Len(arg0) > 0 Then
    extraArgs = extraArgs & " -VaultPath """ & arg0 & """"
  End If
End If
If WScript.Arguments.Count > 1 Then
  arg1 = FormatWinArg(WScript.Arguments(1))
  If Len(arg1) > 0 Then
    extraArgs = extraArgs & " -TodoTaskName """ & arg1 & """"
  End If
End If
If WScript.Arguments.Count > 2 Then
  arg2 = FormatWinArg(WScript.Arguments(2))
  If Len(arg2) > 0 Then
    extraArgs = extraArgs & " -TaskName """ & arg2 & """"
  End If
End If
cmd = "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & psScript & """" & extraArgs
CreateObject("WScript.Shell").Run cmd, 0, False
