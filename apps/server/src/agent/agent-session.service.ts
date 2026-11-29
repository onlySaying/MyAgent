import { Injectable } from '@nestjs/common';
import { Conversation } from '../conversation/conversation.js';

@Injectable()
export class AgentSession {
  // 에이전트 한 명이 유지하는 상태입니다. 지금은 대화 기록뿐입니다. (교재 3.5절 AgentSession)
  // 서버에 하나만 있고, 연결된 모든 기기(PC, iPad, iPhone)가 같은 대화를 함께 봅니다.

  readonly conversation = new Conversation();
}
