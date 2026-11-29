namespace MyAgent.Backend.Conversation;

public sealed record UserInput(string Text)
{
	// 사용자 입력 메시지입니다.

	public static implicit operator UserInput(string Text) => new(Text);
}
