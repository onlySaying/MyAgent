using System.Collections.Concurrent;
using System.ComponentModel;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.DependencyInjection;
using MyAgent.Backend.Agent;
using MyAgent.Backend.Tool.Attributes;

namespace MyAgent.Backend.Tool;
using ClrType = System.Type;

public sealed class ToolRegistry(IServiceProvider ServiceProvider)
{
	// [AgentTool] 어트리뷰트를 스캔하여 Tool을 등록하고 실행합니다.
	// Tool 인스턴스는 Discovery 시 한 번 생성되어 재사용됩니다.

	private sealed record ToolEntry(IAgentTool Tool, ToolDefinition Definition);
		// Tool 인스턴스와 Tool 정의(Model에게 보낼 이름, 설명, 입력 Schema)를 묶어 보관합니다.

	private readonly ConcurrentDictionary<string, ToolEntry> Tools = new();
		// Tool 이름 → ToolEntry 매핑입니다.
		// MCP Tool은 백그라운드에서 등록되므로, Agentic Loop(Agentic Harness, Agentic Assistant)가 읽는 동안 추가돼도 안전한 ConcurrentDictionary를 씁니다.

	public IReadOnlyList<ToolDefinition> GetDefinitions() => Tools.Values.Select(E => E.Definition).ToList();
		// 등록된 모든 Tool의 정의를 반환합니다. 회사의 요청 모양으로 바꾸는 일은 Provider가 합니다.

	public async Task<ToolResult> ExecuteAsync(string Name, string InputJson, AgentSession Session, CancellationToken Ct = default)
	{
		// Tool을 이름으로 실행합니다.

		if (!Tools.TryGetValue(Name, out ToolEntry? Entry))
			return ToolResult.Error($"Unknown tool: {Name}");

		try
		{
			return await Entry.Tool.ExecuteAsync(InputJson, Session, Ct);
		}
		catch (Exception Ex)
		{
			return ToolResult.Error(Ex.Message);
		}
	}

	public void DiscoverTools(params Assembly[] Assemblies)
	{
		// 지정된 어셈블리에서 [AgentTool] + IAgentTool 클래스를 스캔하여 등록합니다.
		// 인스턴스는 DI로 한 번 생성되어 재사용됩니다.

		foreach (Assembly Asm in Assemblies)
		{
			foreach (ClrType Type in Asm.GetTypes())
			{
				AgentToolAttribute? Attr = Type.GetCustomAttribute<AgentToolAttribute>();
					// [AgentTool] 어트리뷰트가 있고 IAgentTool을 구현한 클래스만 처리합니다.

				if (Attr is null)
					continue;

				if (!typeof(IAgentTool).IsAssignableFrom(Type))
					// IAgentTool을 구현한 클래스인지 체크합니다.
					continue;

				if (ActivatorUtilities.CreateInstance(ServiceProvider, Type) is not IAgentTool Instance)
					// DI로 인스턴스를 한 번 생성합니다.
					continue;

				ToolDefinition Definition = new(Attr.Name, Attr.Description, GenerateSchemaFromType(Type));
					// AgentTool<TInput>에서 TInput 타입을 추출하여 입력 Schema를 만듭니다.

				Tools[Attr.Name] = new ToolEntry(Instance, Definition);
			}
		}
	}

	private static JsonElement GenerateSchemaFromType(ClrType ToolType)
	{
		// AgentTool의 TInput 레코드에서 입력 JSON Schema를 자동 생성합니다.
		// [Description] 어트리뷰트로 파라미터 설명을, [JsonPropertyName]으로 JSON 키를 지정합니다.

		ClrType? InputType = FindInputType(ToolType);
		if (InputType is null)
			return ToSchema(new Dictionary<string, JsonElement>(), []);

		Dictionary<string, JsonElement> Properties = new();
		List<string> Required = [];

		foreach (PropertyInfo Prop in InputType.GetProperties(BindingFlags.Public | BindingFlags.Instance))
		{
			string JsonName = Prop.GetCustomAttribute<JsonPropertyNameAttribute>()?.Name
				// JSON 키: [JsonPropertyName]이 있으면 사용, 없으면 camelCase
							  ?? char.ToLowerInvariant(Prop.Name[0]) + Prop.Name[1..];

			string Description = Prop.GetCustomAttribute<DescriptionAttribute>()?.Description ?? "";
			string TypeName = GetJsonSchemaType(Prop.PropertyType);

			Dictionary<string, string> Schema = new()
			{
				["type"] = TypeName,
				["description"] = Description
			};

			Properties[JsonName] = JsonSerializer.SerializeToElement(Schema);

			if (!IsNullable(Prop))
				// Nullable이 아닌 프로퍼티는 required로 등록합니다.
				Required.Add(JsonName);
		}

		return ToSchema(Properties, Required);
	}

	private static JsonElement ToSchema(Dictionary<string, JsonElement> Properties, List<string> Required) =>
		JsonSerializer.SerializeToElement(new Dictionary<string, object>
		{
			// 매개변수 목록을 JSON Schema의 object 하나로 묶습니다: {"type": "object", "properties": …, "required": […]}

			["type"] = "object",
			["properties"] = Properties,
			["required"] = Required
		});

	private static ClrType? FindInputType(ClrType ToolType)
	{
		// AgentTool 상속 체인에서 TInput 타입을 추출합니다.

		ClrType? Current = ToolType;
			// 예: MyTool → AgentTool<MyToolInput> → object 순서로 올라감

		while (Current is not null)
		{
			if (Current.IsGenericType && Current.GetGenericTypeDefinition() == typeof(AgentTool<>))
				// 현재 타입이 AgentTool<> 이면 TInput을 꺼내서 반환
				return Current.GetGenericArguments()[0];

			Current = Current.BaseType;
				// 아니면 부모 클래스로 한 칸 올라감
		}

		return null;
			// 상속 체인에 AgentTool<>이 없으면 null
	}

	private static string GetJsonSchemaType(ClrType ClrType)
	{
		// C# 타입을 JSON Schema 타입 문자열로 변환합니다.

		ClrType Underlying = Nullable.GetUnderlyingType(ClrType) ?? ClrType;

		if (Underlying == typeof(string)) return "string";
		if (Underlying == typeof(int) || Underlying == typeof(long)) return "integer";
		if (Underlying == typeof(double) || Underlying == typeof(float) || Underlying == typeof(decimal)) return "number";
		if (Underlying == typeof(bool)) return "boolean";
		if (Underlying.IsArray || typeof(System.Collections.IEnumerable).IsAssignableFrom(Underlying) && Underlying != typeof(string))
			return "array";

		return "object";
	}

	private static bool IsNullable(PropertyInfo Prop)
	{
		// 프로퍼티가 nullable인지 확인합니다. 참조 타입도 string vs string? 구분 가능.

		if (Prop.PropertyType.IsValueType)
			// 값 타입: int? 등은 Nullable<T>로 감싸져 있음
			return Nullable.GetUnderlyingType(Prop.PropertyType) is not null;

		NullabilityInfoContext Context = new();
			// 참조 타입: NullabilityInfoContext로 string vs string? 구분
		NullabilityInfo Info = Context.Create(Prop);
		return Info.WriteState == NullabilityState.Nullable;
	}
}
