import os from 'node:os';
import path from 'node:path';

// 작업 폴더(Workspace)와 설정 폴더의 경로입니다. (교재 6.6·8.2·8.4절 AgentPaths)
//
// 설정은 두 곳에 나뉩니다.
//   ~/.myagent              사람에게 속한 것: API Key, Model 선택
//   {작업 폴더}/.myagent     작업에 속한 것: 프로필(이름·역할), 포트, MCP Server, Skill (Git으로 함께 쓴다)

let rootPath = process.cwd();

export const AgentPaths = {
  userConfigDir: path.join(os.homedir(), '.myagent'),

  get rootPath(): string {
    // 작업 폴더. 파일 Tool은 이 폴더 안만 다룬다.
    return rootPath;
  },

  get configDir(): string {
    return path.join(rootPath, '.myagent');
  },

  initialize(workspace?: string): void {
    // 실행 인자 --workspace가 있으면 그 폴더, 없으면 지금 폴더입니다.
    // 다른 프로그램(2부의 Unreal Plugin 등)이 서버를 띄울 때 작업 폴더를 넘깁니다.
    if (workspace?.trim()) rootPath = path.resolve(workspace);
  },

  resolveInside(relativePath: string): string | null {
    // 작업 폴더 기준 상대 경로를 전체 경로로 바꿉니다.
    // "..\..\secret.txt"처럼 작업 폴더 밖을 가리키면(경로 탈출) null입니다.
    const root = trimSep(rootPath);
    const full = trimSep(path.resolve(root, relativePath));
    const a = full.toLowerCase();
    const r = root.toLowerCase();
    // 루트 자체이거나, 루트 뒤에 구분자를 붙인 것으로 시작해야 안이다(Workspace2 같은 이웃 폴더를 막는다).
    return a === r || a.startsWith(r + path.sep) ? full : null;
  },

  isInConfigDir(fullPath: string): boolean {
    // 파일 Tool이 MyAgent 자신의 설정(.myagent)을 고치지 못하게 막을 때 씁니다.
    const dir = trimSep(AgentPaths.configDir).toLowerCase();
    const p = trimSep(fullPath).toLowerCase();
    return p === dir || p.startsWith(dir + path.sep);
  },

  relative(fullPath: string): string {
    return path.relative(rootPath, fullPath).split(path.sep).join('/');
  },
};

function trimSep(p: string): string {
  return p.length > 3 && (p.endsWith('\\') || p.endsWith('/')) ? p.slice(0, -1) : p;
}
