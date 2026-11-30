import { useState } from 'react'
import { ChatInput } from './components/input/ChatInput'
import { AgentTabBar } from './components/layout/AgentTabBar'
import { Header } from './components/layout/Header'
import { ChatMessages } from './components/messages/ChatMessages'
import { MascotStage } from './components/mascot/MascotStage'
import { PermissionPrompt } from './components/permission/PermissionPrompt'
import { SettingsPanel } from './components/settings/SettingsPanel'
import { useApp } from './store'

// 화면 전체 배치입니다. (교재 6.3·6.4절 MainLayout, Chat 페이지에 해당)
//   Header
//   AgentTabBar
//   ChatMessages (가운데, 스크롤)
//   MascotStage  (노이·시안이 돌아다니는 띠. 휴대폰에서 바탕화면 마스코트 대신)
//   ChatInput    (아래, 입력과 설정 선택기)

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const lastError = useApp((s) => s.lastError)
  const clearError = useApp((s) => s.clearError)
  const view = useApp((s) => s.view)
  const teammate = useApp((s) => s.settings?.team?.members.find((m) => m.name === s.view))

  return (
    <div className="flex h-full flex-col">
      <Header onOpenSettings={() => setSettingsOpen(true)} />
      <AgentTabBar />

      {lastError && (
        <div className="mx-auto mt-2 flex w-full max-w-3xl items-center justify-between rounded-md bg-red-950/60 px-3 py-2 text-sm text-red-200">
          <span>{lastError}</span>
          <button className="text-red-300 hover:text-white" onClick={clearError}>닫기</button>
        </div>
      )}

      {view !== 'room' && teammate ? (
        // 교재 18.5절: Teammate도 웹 서버라서 그 화면을 그대로 띄운다. 무엇을 하는지 보고, 직접 말을 걸 수도 있다
        <iframe
          key={teammate.name}
          title={teammate.name}
          src={`${location.protocol}//${location.hostname}:${teammate.port}/`}
          className="w-full flex-1 border-0"
        />
      ) : (
        <>
          <ChatMessages />
          <PermissionPrompt />
          <MascotStage />
          <ChatInput />
        </>
      )}

      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}
