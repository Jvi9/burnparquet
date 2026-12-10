// Puts BurnParquet on the desktop: copies the single-file app (dist/burnparquet.html) to a
// fixed folder and creates a shortcut that opens it in its own browser window (--app mode).
// No server runs: closing the window ends everything.
//
//   npm run desktop                     Windows / WSL: Edge (default); Linux: first Chromium-type browser found;
//                                       macOS: an app in ~/Applications that opens Chrome, Edge, Brave or Chromium
//   npm run desktop -- --browser=chrome use Chrome instead of Edge (Windows / WSL)
//   npm run desktop -- --remove         remove the shortcuts and the copied files
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
const HTML = join(ROOT, 'dist/burnparquet.html')
const remove = process.argv.includes('--remove')
const browserArg = process.argv.find(a => a.startsWith('--browser='))?.split('=')[1]

const isWsl = process.platform === 'linux' && /microsoft/i.test(readFileSync('/proc/version', 'utf8'))

if (!remove && !existsSync(HTML)) {
  console.error('dist/burnparquet.html is missing: run "npm run build" first.')
  process.exit(1)
}

// ---- Windows (native or from WSL) ----------------------------------------------

function powershell(script) {
  // -EncodedCommand avoids every quoting problem between Node, WSL and PowerShell.
  const encoded = Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n${script}`, 'utf16le').toString('base64')
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8' }).trim()
}

const toLocalPath = winPath => (isWsl ? execFileSync('wslpath', ['-u', winPath], { encoding: 'utf8' }).trim() : winPath)
const psQuote = s => `'${s.replace(/'/g, "''")}'`

function windows() {
  const info = JSON.parse(powershell(`
    $edge = @("\${env:ProgramFiles(x86)}\\Microsoft\\Edge\\Application\\msedge.exe", "$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    $chrome = @("$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe", "\${env:ProgramFiles(x86)}\\Google\\Chrome\\Application\\chrome.exe", "$env:LOCALAPPDATA\\Google\\Chrome\\Application\\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    @{ local = $env:LOCALAPPDATA; desktop = [Environment]::GetFolderPath('Desktop'); programs = [Environment]::GetFolderPath('Programs'); edge = $edge; chrome = $chrome } | ConvertTo-Json -Compress
  `))
  const appDir = `${info.local}\\BurnParquet`
  const links = [`${info.desktop}\\BurnParquet.lnk`, `${info.programs}\\BurnParquet.lnk`]

  if (remove) {
    powershell(links.map(l => `Remove-Item -LiteralPath ${psQuote(l)} -ErrorAction SilentlyContinue`).join('\n'))
    rmSync(toLocalPath(appDir), { recursive: true, force: true })
    console.log('Removed the BurnParquet shortcuts and', appDir)
    return
  }

  const browser = browserArg === 'chrome' ? info.chrome : (info.edge ?? info.chrome)
  if (!browser) {
    console.error('Neither Microsoft Edge nor Google Chrome was found.')
    process.exit(1)
  }

  // Copy the app to the Windows side, so it works even when WSL is not running.
  const localDir = toLocalPath(appDir)
  mkdirSync(localDir, { recursive: true })
  copyFileSync(HTML, join(localDir, 'burnparquet.html'))
  copyFileSync(join(ROOT, 'public/icon.ico'), join(localDir, 'burnparquet.ico'))

  const url = encodeURI(`file:///${appDir.replace(/\\/g, '/')}/burnparquet.html`)
  powershell(links.map(lnk => `
    $s = (New-Object -ComObject WScript.Shell).CreateShortcut(${psQuote(lnk)})
    $s.TargetPath = ${psQuote(browser)}
    $s.Arguments = ${psQuote(`--app="${url}"`)}
    $s.IconLocation = ${psQuote(`${appDir}\\burnparquet.ico,0`)}
    $s.WorkingDirectory = ${psQuote(appDir)}
    $s.Description = 'BurnParquet: Parquet, GeoParquet and JSON explorer'
    $s.Save()
  `).join('\n'))

  console.log(`BurnParquet installed for ${browser.includes('msedge') ? 'Microsoft Edge' : 'Google Chrome'}:`)
  console.log(`  app:       ${appDir}\\burnparquet.html`)
  for (const l of links) console.log(`  shortcut:  ${l}`)
  console.log('Run "npm run desktop" again after "npm run build" to update it.')
}

// ---- Linux ---------------------------------------------------------------------

function linux() {
  const appDir = join(homedir(), '.local/share/burnparquet')
  const desktopFiles = [join(homedir(), '.local/share/applications/burnparquet.desktop'), join(homedir(), 'Desktop/burnparquet.desktop')]
  if (remove) {
    for (const f of desktopFiles) rmSync(f, { force: true })
    rmSync(appDir, { recursive: true, force: true })
    console.log('Removed BurnParquet launchers and', appDir)
    return
  }
  const candidates = ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser']
  const browser = candidates.find(b => { try { execFileSync('which', [b], { stdio: 'ignore' }); return true } catch { return false } })
  mkdirSync(appDir, { recursive: true })
  copyFileSync(HTML, join(appDir, 'burnparquet.html'))
  copyFileSync(join(ROOT, 'public/icon-512.png'), join(appDir, 'burnparquet.png'))
  const url = encodeURI(`file://${appDir}/burnparquet.html`)
  const exec = browser ? `${browser} --app=${url}` : `xdg-open ${url}`
  const entry = `[Desktop Entry]\nType=Application\nName=BurnParquet\nComment=Parquet, GeoParquet and JSON explorer\nExec=${exec}\nIcon=${appDir}/burnparquet.png\nCategories=Utility;Science;\nTerminal=false\n`
  for (const f of desktopFiles) {
    if (f.includes('/Desktop/') && !existsSync(join(homedir(), 'Desktop'))) continue
    mkdirSync(join(f, '..'), { recursive: true })
    writeFileSync(f, entry)
    chmodSync(f, 0o755)
    console.log('  launcher:', f)
  }
  console.log(`BurnParquet installed in ${appDir}${browser ? ` (opens with ${browser})` : ' (no Chromium browser found: opens in the default browser)'}`)
}

// ---- macOS ---------------------------------------------------------------------------

function macos() {
  const appDir = join(homedir(), 'Library/Application Support/BurnParquet')
  const bundle = join(homedir(), 'Applications/BurnParquet.app')
  const alias = join(homedir(), 'Desktop/BurnParquet.app')
  if (remove) {
    for (const p of [alias, bundle, appDir]) rmSync(p, { recursive: true, force: true })
    console.log('Removed', bundle, 'and', appDir)
    return
  }
  mkdirSync(appDir, { recursive: true })
  copyFileSync(HTML, join(appDir, 'burnparquet.html'))
  const url = encodeURI(`file://${appDir}/burnparquet.html`)
  // A tiny .app bundle whose executable is a shell script: the first Chromium-type browser it finds opens
  // the file in its own window (--app); without one, the default browser opens it.
  const contents = join(bundle, 'Contents')
  rmSync(bundle, { recursive: true, force: true })
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  mkdirSync(join(contents, 'Resources'), { recursive: true })
  const browsers = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium']
  const script = `#!/bin/sh
# BurnParquet launcher, written by "npm run desktop". Opens the single-file app in its own window.
URL='${url.replace(/'/g, "'\\''")}'
for b in ${browsers.map(b => `"${b}"`).join(' ')}; do
  if open -Ra "$b" 2>/dev/null; then exec open -na "$b" --args --app="$URL"; fi
done
exec open "$URL"
`
  const exe = join(contents, 'MacOS/BurnParquet')
  writeFileSync(exe, script)
  chmodSync(exe, 0o755)
  let icon = ''
  try {
    // sips (part of macOS) turns the PNG into an .icns
    execFileSync('sips', ['-s', 'format', 'icns', join(ROOT, 'public/icon-512.png'), '--out', join(contents, 'Resources/BurnParquet.icns')], { stdio: 'ignore' })
    icon = '\n  <key>CFBundleIconFile</key><string>BurnParquet</string>'
  } catch { /* no icon: Finder shows the generic app icon */ }
  writeFileSync(join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>BurnParquet</string>
  <key>CFBundleDisplayName</key><string>BurnParquet</string>
  <key>CFBundleIdentifier</key><string>io.github.burnparquet.launcher</string>
  <key>CFBundleExecutable</key><string>BurnParquet</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>${icon}
  <key>LSUIElement</key><true/>
</dict></plist>
`)
  if (existsSync(join(homedir(), 'Desktop'))) {
    rmSync(alias, { recursive: true, force: true })
    symlinkSync(bundle, alias)
    console.log('  desktop:  ', alias)
  }
  console.log('BurnParquet installed:')
  console.log('  app:      ', bundle, '(also in Launchpad and Spotlight)')
  console.log('  file:     ', join(appDir, 'burnparquet.html'))
  console.log('Run "npm run desktop" again after "npm run build" to update it.')
}

// ---- run -------------------------------------------------------------------------

if (process.platform === 'win32' || isWsl) windows()
else if (process.platform === 'linux') linux()
else if (process.platform === 'darwin') macos()
else {
  console.log(`Automatic shortcuts are not set up for ${process.platform}.`)
  console.log(`Open ${HTML} in Chrome or Edge, or create a shortcut that runs:\n  <browser> --app="file://${HTML}"`)
}
