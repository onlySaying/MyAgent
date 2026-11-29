import { useApp } from '../../store'

// Model 선택기입니다. (교재 6.7절 ModelSelector)
// 고르면 서버에 요청만 보내고, 화면은 서버가 방송한 settings.state로 바뀝니다.
// 그래서 iPad에서 Model을 바꾸면 PC 화면의 선택기도 같이 바뀝니다.

export function ModelSelector() {
  const settings = useApp((s) => s.settings)
  const selectModel = useApp((s) => s.selectModel)
  if (!settings) return null

  const current = settings.models.find((m) => m.id === settings.modelId)

  return (
    <select
      className="rounded-md border border-white/15 bg-[#151820] px-2 py-1 text-xs"
      value={settings.modelId}
      title={current?.description}
      onChange={(e) => selectModel(e.target.value)}
    >
      {settings.models.map((m) => (
        <option key={m.id} value={m.id}>
          {m.displayName}
        </option>
      ))}
    </select>
  )
}
