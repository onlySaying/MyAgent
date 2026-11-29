namespace MyAgent.Backend.Provider;

public sealed record ProviderPayload(ModelProvider Provider, string Data);
	// 한 회사의 Model만 다시 읽는 데이터입니다(예: Claude 생각 Block의 서명).
	// 다음 호출에서 같은 회사의 Model에게만 되돌려 보냅니다.
