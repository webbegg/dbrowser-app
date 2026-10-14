import { useEffect, useState } from 'react'
import type { AppInfo } from '@shared/contracts'

function Versions(): React.JSX.Element {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)

  useEffect(() => {
    let cancelled = false
    window.desktopBridge.getAppInfo().then((info) => {
      if (!cancelled) setAppInfo(info)
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (!appInfo) return <ul className="versions" />

  return (
    <ul className="versions">
      <li>
        {appInfo.name} v{appInfo.version}
      </li>
      <li className="electron-version">Electron v{appInfo.electronVersion}</li>
      <li>{appInfo.platform}</li>
    </ul>
  )
}

export default Versions
