using MyAgent.Backend.Chat;

namespace MyAgent.Backend.Provider;

public interface IModelProvider
{
	// 한 회사의 Model API를 부르는 쪽입니다. 회사마다 하나씩 만듭니다.
	// 우리 요청(ModelRequest)을 그 회사의 요청으로 바꿔 보내고, 응답을 우리 타입(ChatEvent, Block)으로 되돌려 놓습니다.
	// 나머지 코드는 어느 회사인지 모른 채 이 인터페이스만 부릅니다.

	ModelProvider Kind { get; }
		// 이 Provider가 맡는 회사입니다.

	string KeyName { get; }
		// 키 파일(AuthConfig.json)에서 이 회사의 키가 든 칸의 이름입니다(예: "claude_api_key").

	string KeyLabel { get; }
		// 화면에 보일 키의 이름입니다(예: "Claude API Key").

	string? CheckReady();
		// 부를 준비가 되었는지 봅니다. 키가 없으면 사용자에게 보일 안내를, 준비되었으면 null을 돌려줍니다.

	IAsyncEnumerable<ChatEvent> StreamAsync(ModelRequest Request, ModelTurn Turn, CancellationToken Ct = default);
		// Model을 한 번 부릅니다. 글 조각은 ChatEvent로 바로 흘려보내고, 끝나면 결과를 Turn에 채웁니다.
}
