using System.Text;
using Anthropic.Models.Messages;
using MyAgent.Backend.Chat;
using MyAgent.Backend.Conversation;
using Block = MyAgent.Backend.Core.Block;

namespace MyAgent.Backend.Provider.Claude;

public sealed class ClaudeStreamReader
{
	// Claude 호출 1회의 Streaming 응답을 읽고 누적합니다.
	// Process()로 이벤트를 먹이고, Complete()로 결과를 확정합니다.

	private abstract record ActiveBlock
	{
		// 현재 진행 중인 블록의 종류와 상태입니다.

		public sealed record Text : ActiveBlock;
			// 텍스트 응답 블록입니다.

		public sealed record Thinking : ActiveBlock;
			// 생각(Thinking) 블록입니다.

		public sealed record ToolUse(string Id, string Name) : ActiveBlock;
			// Tool Call(Tool Use) 블록입니다.
	}

	private ActiveBlock? CurrentBlock;
		// ── Streaming 중 상태 ──

		// 현재 처리 중인 블록입니다. null이면 블록 사이 유휴 상태입니다.

	private readonly StringBuilder TextBuffer = new();
		// 텍스트 Delta를 누적하는 버퍼입니다.

	private readonly StringBuilder ThinkingBuffer = new();
		// 생각 Delta를 누적하는 버퍼입니다.

	private string? ThinkingSignature;
		// Thinking Block의 서명입니다. 생각 Delta 이후 별도 Delta로 도착합니다.

	private readonly StringBuilder ToolJsonBuffer = new();
		// Tool 입력 JSON Delta를 누적하는 버퍼입니다.

	public StopReason? FinalStopReason;
		// ── Turn 완료 후 결과 ──

		// 메시지 레벨 종료 사유입니다 (EndTurn, MaxTokens, ToolUse, PauseTurn 등).

	public IReadOnlyList<Block> Blocks => AssistantBlocks;
		// 완성된 Content Block 목록입니다 (텍스트, 생각, Tool Call(Tool Use)).
	private readonly List<Block> AssistantBlocks = [];

	public ChatEvent? Process(RawMessageStreamEvent Event)
	{
		// ── 일반 함수들 ──

		// Streaming 이벤트 하나를 처리합니다.
		// 클라이언트에 전달할 ChatEvent가 있으면 반환하고, 없으면 null을 반환합니다.

		if (Event.TryPickContentBlockStart(out RawContentBlockStartEvent? StartEvt))
			// 1) Content Block 시작 — text / thinking / tool_use 블록이 새로 열림
			return ProcessBlockStart(StartEvt);

		if (Event.TryPickContentBlockDelta(out RawContentBlockDeltaEvent? DeltaEvt))
			// 2) Content Block Delta — 텍스트·생각·Tool 입력 조각이 Streaming으로 도착
			return ProcessDelta(DeltaEvt);

		if (Event.TryPickContentBlockStop(out RawContentBlockStopEvent? BlockStopEvt))
			// 3) Content Block 종료 — 하나의 블록 Streaming 완료
			return ProcessBlockStop();

		if (Event.TryPickStart(out RawMessageStartEvent? StartMsgEvt))
			// 4) 메시지 시작 — 응답 전체의 시작, Token 사용량(Usage) 등 메타 정보 포함
			return ProcessMessageStart(StartMsgEvt);

		if (Event.TryPickDelta(out RawMessageDeltaEvent? MsgDelta))
			// 5) 메시지 Delta — 응답 종료 시점, stop_reason 등 최종 메타 정보 포함
			return ProcessMessageDelta(MsgDelta);

		return null;
	}

	private ChatEvent? ProcessMessageStart(RawMessageStartEvent StartMsgEvt)
	{
		// 메시지 시작 이벤트를 처리합니다.
		// 교재보다 앞서: 입력 Token 수(캐시 포함)를 기록해 둡니다(교재는 16장).

		Anthropic.Models.Messages.Usage StartUsage = StartMsgEvt.Message.Usage;
		InputTokens = StartUsage.InputTokens;
		CacheReadTokens = StartUsage.CacheReadInputTokens ?? 0;
		CacheWriteTokens = StartUsage.CacheCreationInputTokens ?? 0;

		return null;
	}

	private long InputTokens;
		// 캐시를 거치지 않은 입력 Token 수입니다.

	private long CacheReadTokens;
		// 캐시에서 읽은 입력 Token 수입니다(싸다).

	private long CacheWriteTokens;
		// 이번에 캐시에 새로 저장한 입력 Token 수입니다(조금 비싸다).

	private ChatEvent? ProcessMessageDelta(RawMessageDeltaEvent MsgDelta)
	{
		// 메시지 Delta 이벤트를 처리합니다.
		// 종료 사유를 캡처하고, 마지막 Token 사용량을 화면에 알립니다.

		if (MsgDelta.Delta.StopReason is { } Reason)
			FinalStopReason = Reason;

		return new ChatEvent.Usage(InputTokens, CacheReadTokens, CacheWriteTokens, MsgDelta.Usage.OutputTokens);
			// 출력 Token 수는 메시지 Delta에 최종값으로 옵니다(생각 Token 포함).
	}

	private ChatEvent? ProcessBlockStart(RawContentBlockStartEvent StartEvt)
	{
		// 블록 시작 이벤트를 처리합니다.
		// 블록 종류를 식별하여 CurrentBlock 상태를 설정합니다.

		if (StartEvt.ContentBlock.TryPickText(out _))
			CurrentBlock = new ActiveBlock.Text();

		else if (StartEvt.ContentBlock.TryPickThinking(out _))
			CurrentBlock = new ActiveBlock.Thinking();

		else if (StartEvt.ContentBlock.TryPickToolUse(out ToolUseBlock? ToolUse))
			CurrentBlock = new ActiveBlock.ToolUse(ToolUse.ID, ToolUse.Name);

		return null;
	}

	private ChatEvent? ProcessDelta(RawContentBlockDeltaEvent DeltaEvt)
	{
		// Content Block Delta를 처리합니다.
		// CurrentBlock 상태에 따라 적절한 버퍼에 누적하고, 텍스트와 생각 Delta는 ChatEvent로 즉시 반환합니다.

		switch (CurrentBlock)
		{
			case ActiveBlock.Text when DeltaEvt.Delta.TryPickText(out TextDelta? TextDelta):
				TextBuffer.Append(TextDelta.Text);
				return new ChatEvent.Assistant(TextDelta.Text);

			case ActiveBlock.Thinking when DeltaEvt.Delta.TryPickThinking(out ThinkingDelta? ThinkingDelta):
				ThinkingBuffer.Append(ThinkingDelta.Thinking);
				return new ChatEvent.Thinking(ThinkingDelta.Thinking);

			case ActiveBlock.Thinking when DeltaEvt.Delta.TryPickSignature(out SignatureDelta? SigDelta):
				// Signature Delta는 Thinking Block 내에서 생각 Delta 이후에 도착합니다.
				ThinkingSignature = SigDelta.Signature;
				return null;

			case ActiveBlock.ToolUse when DeltaEvt.Delta.TryPickInputJson(out InputJsonDelta? JsonDelta):
				ToolJsonBuffer.Append(JsonDelta.PartialJson);
				return null;

			default:
				return null;
		}
	}

	private ChatEvent? ProcessBlockStop()
	{
		// 블록 종료 이벤트를 처리합니다.
		// 누적된 버퍼를 확정하여 AssistantBlocks에 도메인 Block으로 추가합니다.

		switch (CurrentBlock)
		{
			case ActiveBlock.Text:
			{
				if (TextBuffer.Length > 0)
				{
					AssistantBlocks.Add(new Block.Text(TextBuffer.ToString()));
					TextBuffer.Clear();
				}
				break;
			}

			case ActiveBlock.Thinking:
			{
				if (ThinkingBuffer.Length > 0 || ThinkingSignature is not null)
				{
					ProviderPayload? Payload = ThinkingSignature is not null ? new ProviderPayload(ModelProvider.Claude, ThinkingSignature) : null;
						// 서명은 Claude만 읽으므로 회사 이름을 붙여 둡니다.
					AssistantBlocks.Add(new Block.Thinking(ThinkingBuffer.ToString(), Payload));
					ThinkingBuffer.Clear();
					ThinkingSignature = null;
				}
				break;
			}

			case ActiveBlock.ToolUse { Id: { } Id, Name: { } Name }:
			{

				string InputJson = ToolJsonBuffer.Length > 0 ? ToolJsonBuffer.ToString() : "{}";
					// 인자가 없는 Tool은 입력 조각이 빈 글로 온다. 빈 JSON 객체로 바꿔 둔다.
				AssistantBlocks.Add(new Block.ToolUse(Id, Name, InputJson));
				ToolJsonBuffer.Clear();
				break;
			}
		}

		CurrentBlock = null;
		return null;
	}

	public ModelTurnResult Complete()
	{
		// Streaming을 완료하고 AssistantSpan을 생성합니다.
		// 반환값으로 다음 행동(Tool 실행, 이어서 호출, 종료)을 결정합니다.

		AssistantSpan CompleteSpan = new()
		{
			AssistantBlocks = AssistantBlocks.ToList(),
		};

		List<Block.ToolUse> ToolCalls = AssistantBlocks.OfType<Block.ToolUse>().ToList();
			// Tool 실행 요청이 있는지 체크

		if (ToolCalls.Count > 0 && FinalStopReason is StopReason.ToolUse)
			// Tool Call(Tool Use)
			return new ModelTurnResult.ExecuteTools(CompleteSpan, ToolCalls);

		if (FinalStopReason is StopReason.PauseTurn)
			// 서버가 Turn을 일시 중지했으므로 이어서 실행
			return new ModelTurnResult.Continue(CompleteSpan);

		return new ModelTurnResult.EndSpan(CompleteSpan);
			// 정상 종료
	}
}
