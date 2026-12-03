' Arremate Auraxis: abre a disputa pelo link arremate://iniciar/<processo>/<pessoa>
' (botão "Iniciar a disputa" do app). Avisa a nuvem e liga o robô em segundo plano, sem janela.
Set fso = CreateObject("Scripting.FileSystemObject")
pasta = fso.GetParentFolderName(WScript.ScriptFullName)
url = ""
If WScript.Arguments.Count > 0 Then url = WScript.Arguments(0)
url = Replace(Replace(Replace(url, """", ""), "&", ""), "%", "")
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = pasta
If fso.FileExists(pasta & "\DESLIGADO.flag") Then fso.DeleteFile pasta & "\DESLIGADO.flag"
If fso.FileExists(pasta & "\PARAR.flag") Then fso.DeleteFile pasta & "\PARAR.flag"
sh.Run "cmd /c node main.js abrir """ & url & """", 0, True
sh.Run "wscript """ & pasta & "\ROBO-OCULTO.vbs""", 0, False
