import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { locationFirstUi } from "../lib/locationFirst";

export default function GoogleConnected() {
  const nav = useNavigate()
  useEffect(() => {
    const t = setTimeout(() => nav(locationFirstUi ? "/integrations" : "/"), 1500)
    return () => clearTimeout(t)
  }, [nav])
  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="p-6 bg-white shadow rounded">
        <div className="text-lg font-semibold">Google connected ✔️</div>
        <div className="text-sm text-gray-600">Taking you back…</div>
      </div>
    </div>
  )
}
