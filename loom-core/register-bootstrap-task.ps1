$xmlPath = "C:\Users\isaac\.loom\loom-core\loom-bootstrap-task.xml"
$result = schtasks /Create /TN "Loom-Bootstrap" /XML $xmlPath /F 2>&1
$result | Out-File "C:\Users\isaac\.loom\loom-core\logs\bootstrap-register.log" -Encoding UTF8
