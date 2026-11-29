namespace MyAgent.Backend.Conversation;

public sealed class Conversation
{
	// 대화 기록을 관리합니다.
	// MessageSpan 기반으로 사용자 Turn과 Model 호출 결과를 구조화하여 저장합니다.
	// 어느 회사의 요청 모양으로 보낼지는 모릅니다(그 일은 Provider가 합니다).

	private readonly List<MessageSpan> MessageSpans = [];
		// 메시지 구간(사용자 1 Turn) 목록입니다.

	public IReadOnlyList<MessageSpan> Spans => MessageSpans;
		// 메시지 구간 목록을 읽기 전용으로 내놓습니다. Provider가 회사의 요청 모양으로 옮길 때 읽습니다.

	public MessageSpan AddMessageSpan(UserInput Input)
	{
		// MessageSpan을 추가하고 반환합니다.

		MessageSpan MessageSpan = new() { UserInput = Input };
		MessageSpans.Add(MessageSpan);

		return MessageSpan;
	}
}
