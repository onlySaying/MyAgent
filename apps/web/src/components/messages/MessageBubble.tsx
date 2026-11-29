import type { UiMessage } from '../../store'
import { AssistantMessage } from './AssistantMessage'
import { SystemMessage } from './SystemMessage'
import { UserMessage } from './UserMessage'

// 메시지 종류에 따라 알맞은 부품으로 나눠 그립니다. (교재 7.5절 MessageBubble)

export function MessageBubble({ message }: { message: UiMessage }) {
  switch (message.role) {
    case 'user':
      return <UserMessage text={message.text} images={message.images} caller={message.caller} device={message.device} />
    case 'assistant':
      return <AssistantMessage message={message} />
    case 'system':
      return <SystemMessage level={message.level} text={message.text} />
  }
}
