import { useState } from 'react'
import { ChatInput } from './components/input/ChatInput'
import { AgentTabBar } from './components/layout/AgentTabBar'
import { Header } from './components/layout/Header'
import { ChatMessages } from './components/messages/ChatMessages'
import { PermissionPrompt } from './components/permission/PermissionPrompt'
import { SettingsPanel } from './components/settings/SettingsPanel'
import { useApp } from './store'

// 화면 전체 배치입니다. (교재 6.3·6.4절 MainLayout, Chat 페이지에 해당)
//   Header
//   AgentTabBar
//   ChatMessages (가운데, 스크롤)
//   ChatInput    (아래, 입력과 설정 선택기)

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const lastError = useApp((s) => s.lastError)
  const clearError = useApp((s) => s.clearError)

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

      <ChatMessages />
      <PermissionPrompt />
      <ChatInput />

      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}
