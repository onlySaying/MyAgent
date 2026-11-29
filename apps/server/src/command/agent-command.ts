import type { SystemLevel } from '@myagent/protocol';
import type { AgentHub } from '../agent/agent-hub.service.js';

// Command의 틀입니다. (교재 13.1절 IAgentCommand, [AgentCommand])
//
//            Tool(5장)                       Command(13장)
//   누가     Model이 필요할 때 부른다          사용자가 /이름을 칠 때
//   표시     name, description, kind         name, description, icon
//   등록     AGENT_TOOLS 목록                AGENT_COMMANDS 목록
//
// 교재는 Command가 ChatEvent를 흘려보내지만, 우리 Command는 대화방(CommandContext)에 직접 알립니다.
// 방이 하나이고 노이·시안 두 명이 있어서, Command가 할 일(둘의 기록 지우기·요약)이 에이전트 한 명의 이벤트 흐름에 담기지 않기 때문입니다.

export interface CommandContext {
  agents: AgentHub; //                                   노이·시안 (대화 기록, Model 설정)
  notify: (level: SystemLevel, text: string) => void; // 대화방에 안내를 남긴다(info는 알림, error는 오류)
  resetRoom: (reason: 'clear' | 'compact') => void; //                              화면 기록과 방의 대화를 비우고 모든 기기에 새 화면을 보낸다
  signal: AbortSignal; //                                중지 버튼
}

export interface AgentCommand {
  readonly name: string; //        "/clear"처럼 슬래시까지
  readonly description: string; // 팝업에 보여 줄 설명
  readonly icon: string; //        팝업 아이콘 (글자 하나)
  run(args: string[], ctx: CommandContext): Promise<void>;
  // args: Command 이름 뒤의 낱말들. "/compact 가격 위주로" → ["가격", "위주로"]
}

export const AGENT_COMMANDS = Symbol('AGENT_COMMANDS');
// Nest DI에서 "등록된 모든 Command"를 꺼낼 때 쓰는 이름표입니다(AGENT_TOOLS와 같은 방식).
