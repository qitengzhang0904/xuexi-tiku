param(
  [Parameter(Mandatory = $true)][string]$Path
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.IO.Compression.FileSystem

$zip = [System.IO.Compression.ZipFile]::OpenRead($Path)
try {
  $entries = @{}
  foreach ($e in $zip.Entries) { $entries[$e.FullName] = $e }

  function Read-EntryText([string]$name) {
    if (-not $entries.ContainsKey($name)) { return $null }
    $sr = New-Object System.IO.StreamReader($entries[$name].Open(), [System.Text.Encoding]::UTF8)
    try { return $sr.ReadToEnd() } finally { $sr.Close() }
  }

  $strings = New-Object System.Collections.ArrayList
  $shared = Read-EntryText 'xl/sharedStrings.xml'
  if ($shared) {
    [xml]$sx = $shared
    foreach ($si in $sx.DocumentElement.ChildNodes) {
      $sb = New-Object System.Text.StringBuilder
      foreach ($t in $si.SelectNodes('.//*[local-name()="t"]')) { [void]$sb.Append($t.InnerText) }
      [void]$strings.Add($sb.ToString())
    }
  }

  $sheetXml = $null
  for ($i = 1; $i -le 20; $i++) {
    $n = "xl/worksheets/sheet$i.xml"
    if ($entries.ContainsKey($n)) { $sheetXml = Read-EntryText $n; break }
  }
  if (-not $sheetXml) { throw 'no worksheet found' }

  [xml]$wx = $sheetXml
  $rowsOut = New-Object System.Collections.ArrayList
  foreach ($row in $wx.DocumentElement.SelectNodes('.//*[local-name()="sheetData"]/*[local-name()="row"]')) {
    $cells = @('', '', '', '', '', '', '', '')
    $maxCol = 0
    foreach ($c in $row.SelectNodes('./*[local-name()="c"]')) {
      $ref = $c.GetAttribute('r')
      $col = 0
      foreach ($ch in $ref.ToCharArray()) {
        if ($ch -ge 'A' -and $ch -le 'Z') { $col = $col * 26 + ([int][char]$ch - 64) } else { break }
      }
      $type = $c.GetAttribute('t')
      $val = ''
      if ($type -eq 's') {
        $v = $c.SelectSingleNode('./*[local-name()="v"]')
        if ($v) {
          $idx = [int]$v.InnerText
          if ($idx -ge 0 -and $idx -lt $strings.Count) { $val = $strings[$idx] }
        }
      } elseif ($type -eq 'inlineStr') {
        $sb = New-Object System.Text.StringBuilder
        foreach ($t in $c.SelectNodes('.//*[local-name()="t"]')) { [void]$sb.Append($t.InnerText) }
        $val = $sb.ToString()
      } else {
        $v = $c.SelectSingleNode('./*[local-name()="v"]')
        if ($v) { $val = $v.InnerText }
      }
      if ($col -ge 1 -and $col -le 8) {
        $cells[$col - 1] = [string]$val
        if ($col -gt $maxCol) { $maxCol = $col }
      }
    }
    if ($maxCol -gt 0) {
      $out = @()
      for ($k = 0; $k -lt 5; $k++) { $out += [string]$cells[$k] }
      [void]$rowsOut.Add($out)
    }
  }
  $json = ConvertTo-Json -InputObject @($rowsOut) -Depth 5 -Compress
  [Console]::Out.Write($json)
}
finally {
  $zip.Dispose()
}
