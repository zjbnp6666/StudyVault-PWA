' Hidden launcher for StudyVault sync (scheduled task)
Set sh = CreateObject("WScript.Shell")
sh.Run """D:\python\pythonw.exe"" """D:\QTT\StudyVault-PWA\tools\sync-pwa.py""", 0, False
