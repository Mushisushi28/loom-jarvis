$out1 = & pnputil /restart-device "ROOT\MTTVDD\0001" 2>&1
$out2 = & pnputil /add-driver "C:\Windows\INF\oem347.inf" /install 2>&1
($out1 + $out2) | Out-File "C:\Users\isaac\.loom\canvas\install\activate-0001-out.log" -Encoding utf8
