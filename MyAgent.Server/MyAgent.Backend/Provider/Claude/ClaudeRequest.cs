using Anthropic.Models.Messages;
using MyAgent.Backend.Conversation;
using Block = MyAgent.Backend.Core.Block;
using UserInput = MyAgent.Backend.Conversation.UserInput;

namespace MyAgent.Backend.Provider.Claude;

public static class ClaudeRequest
{
	// 우리 요청(ModelRequest)을 Claude의 요청(MessageCreateParams)으로 바꿉니다.

	public static MessageCreateParams Build(ModelRequest Request) => new()
	{
		Model = Request.Model,
		MaxTokens = Request.MaxTokens,
		CacheControl = new CacheControlEphemeral(),
			// 요청의 앞부분(System Prompt, 앞선 대화)을 Claude 서버에 잠시 저장해 두고 다음 요청에서 다시 씁니다(4.3절).
		System = ToSystem(Request.SystemPrompt),
		Messages = ToMessages(Request.Messages),
		Thinking = new ThinkingConfigAdaptive { Display = Display.Summarized },
			// 생각을 켜고 요약을 받습니다. 6장에서 Model과 설정에 따라 정합니다.
		OutputConfig = new OutputConfig { Effort = Effort.High }
			// 생각과 답에 들이는 노력입니다. 6장에서 설정으로 바꿉니다.
	};

	private static MessageCreateParamsSystem? ToSystem(string? SystemPrompt)
	{
		// System Prompt를 Claude의 system 칸으로 바꿉니다. 비어 있으면 칸을 비웁니다(빈 글은 API가 거절합니다).

		if (string.IsNullOrEmpty(SystemPrompt))
			return null;

		return new List<TextBlockParam> { new() { Text = SystemPrompt } };
	}

	public static List<MessageParam> ToMessages(IReadOnlyList<MessageSpan> Spans)
	{
		// 대화 기록을 Claude의 메시지 목록으로 바꿉니다.
		// Claude API는 user ↔ assistant 교대를 요구합니다.
		// 예: [user] → [assistant: thinking+text] → [user] → [assistant: text] …

		List<MessageParam> Messages = [];

		foreach (MessageSpan MessageSpan in Spans)
		{
			if (MessageSpan.UserInput is not null)
				// user 메시지입니다.
				Messages.Add(ConvertUserInput(MessageSpan.UserInput));

			foreach (AssistantSpan Span in MessageSpan.AssistantSpans)
			{
				// assistant 메시지입니다.

				Messages.Add(ConvertAssistantBlocks(Span.AssistantBlocks));
			}
		}

		return Messages;
	}

	private static MessageParam ConvertUserInput(UserInput Input)
	{
		// UserInput을 Claude의 User Message로 바꿉니다.

		List<ContentBlockParam> Blocks = [];

		if (!string.IsNullOrWhiteSpace(Input.Text))
			Blocks.Add(new TextBlockParam { Text = Input.Text });

		return new UserMessageParam { Content = Blocks };
			// SDK 13.x: Role 대신 역할별 타입을 쓴다
	}

	private static MessageParam ConvertAssistantBlocks(IReadOnlyList<Block> Blocks)
	{
		// 도메인 Block 목록을 Claude의 Assistant Message로 바꿉니다.

		List<ContentBlockParam> ContentBlocks = [];

		foreach (Block Block in Blocks)
		{
			switch (Block)
			{
				case Block.Text { Content: { } Content }:
				{
					ContentBlocks.Add(new TextBlockParam { Text = Content });
					break;
				}

				case Block.Thinking { Content: { } Content, Payload: { Provider: ModelProvider.Claude, Data: { } Signature } }:
				{
					// Claude가 만든 생각만 서명과 함께 되돌려 보냅니다. 다른 회사의 생각은 보내지 않습니다.

					ContentBlocks.Add(new ThinkingBlockParam { Thinking = Content, Signature = Signature });
					break;
				}
			}
		}

		return new AssistantMessageParam { Content = ContentBlocks };
			// SDK 13.x: Role 대신 역할별 타입을 쓴다
	}
}
