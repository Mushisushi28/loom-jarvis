$out = & pnputil /remove-device "ROOT\MTTVDD\0001" 2>&1
$out | Out-File "C:\Users\isaac\.loom\canvas\install\remove-0001-out.log" -Encoding utf8
