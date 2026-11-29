using System.Text.Json;
using Anthropic.Models.Messages;
using MyAgent.Backend.Conversation;
using MyAgent.Backend.Model;
using MyAgent.Backend.Tool;
using Block = MyAgent.Backend.Core.Block;
using ClaudeTool = Anthropic.Models.Messages.Tool;
using UserInput = MyAgent.Backend.Conversation.UserInput;

namespace MyAgent.Backend.Provider.Claude;

public static class ClaudeRequest
{
	// 우리 요청(ModelRequest)을 Claude의 요청(MessageCreateParams)으로 바꿉니다.

	public static MessageCreateParams Build(ModelRequest Request) => new()
	{
		Model = Request.Model.Id,
		MaxTokens = Request.MaxTokens,
		CacheControl = new CacheControlEphemeral(),
			// 요청의 앞부분(System Prompt, 앞선 대화)을 Claude 서버에 잠시 저장해 두고 다음 요청에서 다시 씁니다(4.3절).
		System = ToSystem(Request.SystemPrompt),
		Tools = Request.Tools.Count > 0 ? Request.Tools.Select(ToTool).ToList() : null,
			// 우리 Tool 정의를 Claude의 Tool 정의로 옮깁니다. Tool이 없으면 칸을 비웁니다.
		Messages = ToMessages(Request.Messages),
		Thinking = ToThinking(Request.Model.Thinking, Request.bThinking),
		OutputConfig = Request.Effort is { } Level ? new OutputConfig { Effort = ToEffort(Level) } : null
			// Effort Level이 비어 있으면 칸을 비워 Model의 기본값을 쓰게 합니다.
	};

	private static ThinkingConfigParam ToThinking(ThinkingSupport Support, bool bThinking) => (Support, bThinking) switch
	{
		// 생각 설정을 Claude의 thinking 칸으로 바꿉니다. 켜면 생각의 요약을 받습니다.
		// 끄는 값은 Model마다 다릅니다. Haiku 5.5는 disabled, Sonnet 5.5는 답하기 전의 생각만 끄는 between_tools를 받습니다.

		(ThinkingSupport.Optional, false) => new ThinkingConfigDisabled(),
		(ThinkingSupport.OptionalUpFront, false) => new ThinkingConfigBetweenTools(),
		_ => new ThinkingConfigAdaptive { Display = Display.Summarized }
	};

	private static Effort ToEffort(EffortLevel Level) => Level switch
	{
		// 우리 Effort Level을 Claude의 effort 값으로 바꿉니다.

		EffortLevel.Low => Effort.Low,
		EffortLevel.Medium => Effort.Medium,
		EffortLevel.High => Effort.High,
		EffortLevel.ExtraHigh => Effort.Xhigh,
		_ => Effort.Max
	};

	private static MessageCreateParamsSystem? ToSystem(string? SystemPrompt)
	{
		// System Prompt를 Claude의 system 칸으로 바꿉니다. 비어 있으면 칸을 비웁니다(빈 글은 API가 거절합니다).

		if (string.IsNullOrEmpty(SystemPrompt))
			return null;

		return new List<TextBlockParam> { new() { Text = SystemPrompt } };
	}

	private static ToolUnion ToTool(ToolDefinition Definition) => new ClaudeTool
	{
		// 우리 Tool 정의를 Claude의 Tool 정의로 바꿉니다. 입력 Schema의 properties와 required를 input_schema에 옮겨 담습니다.

		Name = Definition.Name,
		Description = Definition.Description,
		InputSchema = new InputSchema
		{
			Properties = Definition.InputSchema.TryGetProperty("properties", out JsonElement Properties)
				? Properties.EnumerateObject().ToDictionary(P => P.Name, P => P.Value)
				: new Dictionary<string, JsonElement>(),
			Required = Definition.InputSchema.TryGetProperty("required", out JsonElement Required)
				? Required.EnumerateArray().Select(E => E.GetString()!).ToList()
				: []
		}
	};

	public static List<MessageParam> ToMessages(IReadOnlyList<MessageSpan> Spans)
	{
		// 대화 기록을 Claude의 메시지 목록으로 바꿉니다.
		// Claude API는 user ↔ assistant 교대를 요구하며, tool_result는 user role로 보냅니다.
		// 예: [user] → [assistant: text+tool_use] → [user: tool_result] → [assistant: text] …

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

				if (Span.ToolExecutions.Count > 0)
					// Tool 실행 결과입니다. user 메시지로 보냅니다.
					Messages.Add(ConvertToolResults(Span.ToolExecutions));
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

				case Block.ToolUse { Id: { } Id, Name: { } Name, InputJson: { } InputJson }:
				{
					Dictionary<string, JsonElement> ParsedInput = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(InputJson) ?? new Dictionary<string, JsonElement>();
					ContentBlocks.Add(new ToolUseBlockParam { ID = Id, Name = Name, Input = ParsedInput });
					break;
				}
			}
		}

		return new AssistantMessageParam { Content = ContentBlocks };
			// SDK 13.x: Role 대신 역할별 타입을 쓴다
	}

	private static MessageParam ConvertToolResults(IReadOnlyList<AssistantSpan.ToolExecution> Executions)
	{
		// Tool 실행 결과를 Claude의 User Message(tool_result)로 바꿉니다.

		List<ContentBlockParam> ResultBlocks = Executions.Select(E => (ContentBlockParam)new ToolResultBlockParam
		{
			ToolUseID = E.ToolUseId,
			Content = E.Output,
			IsError = E.bIsError ? true : null
		}).ToList();

		return new UserMessageParam { Content = ResultBlocks };
			// SDK 13.x: tool_result도 user 메시지 타입으로 보낸다
	}
}
