// 이 서버 프로세스가 누구인지입니다. (교재 18장 AgentTeam의 bIsTeammate, JoinAsTeammate)
//
//   Team Lead : 사용자가 켠 서버. 노이·시안의 대화방. 팀을 만들고 Teammate를 띄운다
//   Teammate  : Team Lead가 같은 프로그램을 다른 포트로 한 번 더 실행한 것. 맡은 일을 하고 Team Lead에게 보고한다
//
// Team Lead는 Teammate를 띄울 때 환경 변수 MYAGENT_TEAMMATE에 JSON을 넣어 줍니다(main.ts가 읽음).
// 인증 토큰이 들어 있어서 명령줄 인자(다른 프로그램이 볼 수 있음)가 아니라 환경 변수로 넘깁니다.

export interface TeammateInfo {
  team: string; //      팀 이름
  name: string; //      이 Teammate의 이름 (alice)
  leaderUrl: string; // Team Lead의 WebSocket 주소 (ws://127.0.0.1:55558/ws)
  token: string; //     Team Lead가 발급한 일회용 토큰. 연결할 때 이걸로 "내가 그 팀원"임을 증명한다
  parentPid: number; // Team Lead의 프로세스 ID. 3초마다 살아 있는지 보고, 없으면 스스로 꺼진다(좀비 방지)
  model?: string; //    Teammate가 쓸 Model ID
}

let teammate: TeammateInfo | undefined;
let port = 55558;

export const Runtime = {
  get port(): number {
    // 이 서버가 실제로 듣고 있는 포트. Team Lead가 Teammate에게 "여기로 접속하라"고 알려 줄 때 쓴다.
    return port;
  },

  setPort(p: number): void {
    port = p;
  },

  get teammate(): TeammateInfo | undefined {
    return teammate;
  },

  get isTeammate(): boolean {
    return teammate !== undefined;
  },

  initialize(env: string | undefined): void {
    if (!env) return;
    const v = JSON.parse(env) as TeammateInfo;
    if (!v.team || !v.name || !v.leaderUrl || !v.token || !v.parentPid) throw new Error('MYAGENT_TEAMMATE 형식이 잘못되었습니다.');
    teammate = v;
  },
};
