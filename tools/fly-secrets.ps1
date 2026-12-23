# Asks for Heistmas's secret settings one at a time and saves them on Fly.io.
# Run it yourself in PowerShell:  powershell -ExecutionPolicy Bypass -File tools\fly-secrets.ps1
# Nothing you type is shown on screen or saved on this computer.
$ErrorActionPreference = 'Stop'
$fly = "$env:USERPROFILE\.fly\bin\flyctl.exe"
if (-not (Test-Path $fly)) { throw "flyctl not found at $fly" }

function Read-Secret([string]$prompt) {
  $s = Read-Host -AsSecureString $prompt
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

Write-Host ''
Write-Host 'Heistmas: secret settings for Fly.io' -ForegroundColor Cyan
Write-Host 'Paste each value and press Enter. Typing is hidden. Leave one blank to skip it.'
Write-Host ''

$vals = [ordered]@{}
$vals['DEV_WALLET_SECRET_KEY'] = Read-Secret '1/5  Dev wallet PRIVATE key (the wallet that collects fees and pays winners)'
$vals['TOKEN_MINT']            = (Read-Host  '2/5  Coin contract address (mint) from pump.fun').Trim()
$vals['SOLANA_RPC_URL']        = Read-Secret '3/5  Solana RPC URL (e.g. your Helius link; blank = public RPC)'
$vals['ADMIN_TOKEN']           = Read-Secret '4/5  Admin token for the winners page (make up a long password)'
$live = (Read-Host '5/5  Turn on REAL SOL payouts now? Type YES to go live').Trim()

$kv = @()
foreach ($k in $vals.Keys) { if ($vals[$k]) { $kv += "$k=$($vals[$k])" } }
if ($live -ceq 'YES') {
  if (-not $vals['DEV_WALLET_SECRET_KEY'] -or -not $vals['TOKEN_MINT']) { throw 'Live mode needs the dev wallet key and the coin address.' }
  $kv += 'CHAIN_MODE=live'
}
if (-not $kv.Count) { Write-Host 'Nothing to save.'; exit }

Write-Host ''
Write-Host "Saving: $(( $kv | ForEach-Object { ($_ -split '=', 2)[0] } ) -join ', ')"
& $fly secrets set --app heistmas @kv
$vals.Clear(); $kv = $null
Write-Host ''
Write-Host 'Done. The server restarts with the new settings in about a minute.' -ForegroundColor Green
