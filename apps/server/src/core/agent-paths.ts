import os from 'node:os';
import path from 'node:path';

// 프로젝트 경로를 모아 둔 곳입니다. (교재 6.6절 AgentPaths)

export const AgentPaths = {
  userConfigDir: path.join(os.homedir(), '.myagent'),
  // ~/.myagent 사용자 설정 폴더. API Key, Model 설정처럼 "사람에게 속한 것"을 둔다.
} as const;
