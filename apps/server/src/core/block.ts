// Model 응답의 Content Block입니다. (교재 3장, 5장 Block)
// 회사 SDK의 타입 대신 서버 전체에서 이 타입을 씁니다. 그래서 다른 회사 Model을 붙여도 나머지 코드는 그대로입니다.

export interface ProviderPayload {
  provider: 'claude';
  data: string;
  // 그 회사의 Model만 다시 읽는 데이터입니다(예: Claude 생각 Block의 서명).
  // 다음 호출에서 같은 회사의 Model에게만 되돌려 보냅니다.
}

export type Block =
  | { type: 'text'; content: string }
  | { type: 'thinking'; content: string; payload?: ProviderPayload }
  | { type: 'toolUse'; id: string; name: string; inputJson: string };

// TypeScript에서는 C#의 abstract record + sealed record 대신
// type 칸으로 구별하는 유니온(discriminated union)을 씁니다.
// switch (block.type) { case 'text': ... } 안에서는 TypeScript가 그 모양으로 좁혀 줍니다.
