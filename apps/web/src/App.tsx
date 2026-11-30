import { useEffect, useState } from 'react'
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
//   MascotStage  (노이·시안이 돌아다니는 띠. 대화 목록 맨 아래에 겹쳐 선다. 휴대폰에서 바탕화면 마스코트 대신)
//   ChatInput    (아래, 받는 사람 칩 + 한 줄 입력)
// AgentTabBar(모델·작업 폴더)는 팀이 있거나 개발자 보기일 때만. 평소 대화에는 필요 없다

export default function App() {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const lastError = useApp((s) => s.lastError)
  const clearError = useApp((s) => s.clearError)
  const view = useApp((s) => s.view)
  const teammate = useApp((s) => s.settings?.team?.members.find((m) => m.name === s.view))
  const showTabBar = useApp((s) => !!s.settings?.team || s.devView)
  useKeyboardAwareHeight()

  return (
    <div className="flex h-full flex-col">
      <Header onOpenSettings={() => setSettingsOpen(true)} />
      {showTabBar && <AgentTabBar />}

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
          <div className="relative flex min-h-0 flex-1 flex-col">
            <ChatMessages />
            <MascotStage />
          </div>
          <PermissionPrompt />
          <ChatInput />
        </>
      )}

      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
    </div>
  )
}

// 휴대폰 키보드: iOS Safari는 키보드가 올라와도 화면 높이를 줄이지 않고 위에 덮는다. 그러면 맨 아래 입력칸이 가려진다.
// 실제로 보이는 높이(visualViewport)를 #root 높이로 써서, 키보드가 올라오면 화면 전체가 그 위로 줄어들게 한다
function useKeyboardAwareHeight() {
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const fit = () => {
      document.documentElement.style.setProperty('--app-h', `${vv.height}px`)
      if (vv.offsetTop > 0) window.scrollTo(0, 0) // iOS가 입력칸을 보이려고 페이지를 밀어 올린 것을 되돌린다(이미 높이를 줄였으니)
    }
    fit()
    vv.addEventListener('resize', fit)
    vv.addEventListener('scroll', fit)
    return () => {
      vv.removeEventListener('resize', fit)
      vv.removeEventListener('scroll', fit)
    }
  }, [])
}
